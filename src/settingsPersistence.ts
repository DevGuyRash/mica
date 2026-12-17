import type { MicaSettings } from "./settings";
import type { ActionRow } from "./ui/actionLayout";

export const MAX_FOLD_STATES = 256;

type SettingKey = keyof MicaSettings;
/** A deterministic change to preferences, evaluated against the last accepted state. */
export type SettingsEdit = (draft: MicaSettings) => void;
/** Revalidate an external authority at the queue head; the returned guard runs without a suspension before writing. */
export type SettingsWritePreflight = () => Promise<() => void>;
export type ToolbarEdit = (rows: readonly ActionRow<string>[], settings: Readonly<MicaSettings>) => ActionRow<string>[];

// Keep occurrence identities alongside each in-memory list, never in its saved
// format. Clones keep those identities; catalog changes preserve surviving
// rows, since a create/delete edits tools and does not edit separator order.
const keyedToolbar = new WeakMap<string[], readonly ActionRow<string>[]>();

function identifyToolbar(layout: string[], previous: readonly ActionRow<string>[] = []): readonly ActionRow<string>[] {
	const current = knownToolbar(layout);
	if (current) return current;
	const pool = new Map<string, ActionRow<string>[]>();
	for (const row of previous) {
		const matches = pool.get(row.id);
		if (matches) matches.push(row);
		else pool.set(row.id, [row]);
	}
	const used = new Map<string, number>();
	const rows = layout.map((id) => {
		const index = used.get(id) ?? 0;
		used.set(id, index + 1);
		return pool.get(id)?.[index] ?? { id, key: id === "|" || index > 0 ? Symbol() : id };
	});
	keyedToolbar.set(layout, rows);
	return rows;
}

function knownToolbar(layout: string[]): readonly ActionRow<string>[] | undefined {
	const rows = keyedToolbar.get(layout);
	if (rows?.length === layout.length && rows.every((row, index) => row.id === layout[index])) return rows;
}

function cloneSettings(settings: MicaSettings): MicaSettings {
	const next = structuredClone(settings);
	keyedToolbar.set(next.toolbarLayout, identifyToolbar(settings.toolbarLayout));
	return next;
}

function applyEdit(draft: MicaSettings, edit: SettingsEdit): void {
	const previous = identifyToolbar(draft.toolbarLayout);
	edit(draft);
	identifyToolbar(draft.toolbarLayout, previous);
}

function sameSetting(key: SettingKey, left: MicaSettings, right: MicaSettings): boolean {
	if (key !== "toolbarLayout") return same(left[key], right[key]);
	const a = identifyToolbar(left.toolbarLayout);
	const b = identifyToolbar(right.toolbarLayout);
	return a.length === b.length && a.every((row, index) => row.key === b[index].key);
}

// An Obsidian reload can evaluate a new bundle before the previous instance's
// admitted writes finish. The vault shares only the drain, never runtime state.
const DRAIN_KEY = Symbol.for("mica.settings.writeDrain");
function settingsDrains(): WeakMap<object, Promise<void>> {
	// Anchor writes to the plugin's host, not whichever popout has focus.
	const host = window as Window & { [DRAIN_KEY]?: WeakMap<object, Promise<void>> };
	return (host[DRAIN_KEY] ??= new WeakMap<object, Promise<void>>());
}

export async function awaitSettingsWrites(vault: object): Promise<void> {
	const drains = settingsDrains();
	for (let tail = drains.get(vault); tail; tail = drains.get(vault)) await tail;
}

function same(a: unknown, b: unknown): boolean {
	return (
		Object.is(a, b) || (typeof a === "object" && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b))
	);
}

function setKey<K extends SettingKey>(settings: MicaSettings, key: K, value: MicaSettings[K]): void {
	settings[key] = value;
}

function membership(before: readonly string[], after: readonly string[]): (base: readonly string[]) => string[] {
	const beforeSet = new Set(before);
	const afterSet = new Set(after);
	const removed = new Set(before.filter((id) => !afterSet.has(id)));
	const added = after.filter((id) => !beforeSet.has(id));
	return (base) => [...new Set([...base.filter((id) => !removed.has(id)), ...added])];
}

function foldEdit(before: MicaSettings["foldState"], after: MicaSettings["foldState"]): SettingsEdit {
	const updates = Object.entries(after).filter(([id, folds]) => !same(before[id], folds));
	const absent = Object.keys(before).filter((id) => !Object.hasOwn(after, id));
	// One fold action touches one block. Disappearance alongside a surviving
	// changed block is recency eviction, not an intent to unfold another block.
	const evicted = updates.length > 0 && Object.keys(after).length === MAX_FOLD_STATES;
	const changes = [
		...updates.map(([id, folds]) => ({ id, apply: membership(before[id] ?? [], folds) })),
		...(!evicted ? absent.map((id) => ({ id, apply: membership(before[id], []) })) : []),
	];
	return (draft) => {
		const entries = new Map(Object.entries(draft.foldState));
		for (const { id, apply } of changes) {
			const folds = apply(entries.get(id) ?? []);
			entries.delete(id);
			if (folds.length) entries.set(id, folds);
		}
		draft.foldState = Object.fromEntries([...entries].slice(-MAX_FOLD_STATES));
	};
}

/** Translate existing synchronous mutate-then-save callers into durable edits.
 * Scalar/linked fields form one write; collection edits address the member. */
function capture(before: MicaSettings, live: MicaSettings): SettingsEdit {
	const patch: Partial<MicaSettings> = {};
	const edits: SettingsEdit[] = [];
	for (const key of Object.keys(live) as SettingKey[]) {
		if (same(before[key], live[key])) continue;
		if (key === "enabledIconPacks") {
			const packs = membership(before.enabledIconPacks, live.enabledIconPacks);
			edits.push((draft) => {
				draft.enabledIconPacks = packs(draft.enabledIconPacks);
			});
		} else if (key === "toolbarDefaults") {
			const previous = before.toolbarDefaults;
			const current = live.toolbarDefaults;
			const removed = Object.keys(previous).filter((id) => !Object.hasOwn(current, id));
			const changed = Object.entries(current).filter(([id, variant]) => previous[id] !== variant);
			edits.push((draft) => {
				const next = { ...draft.toolbarDefaults, ...Object.fromEntries(changed) };
				for (const id of removed) delete next[id];
				draft.toolbarDefaults = next;
			});
		} else if (key === "foldState") edits.push(foldEdit(before.foldState, live.foldState));
		else Object.assign(patch, { [key]: structuredClone(live[key]) });
	}
	return (draft) => {
		Object.assign(draft, structuredClone(patch));
		for (const edit of edits) edit(draft);
	};
}

/** Owned by one load. Closing it rejects new edits and stops effect callbacks;
 * already admitted edits are allowed to reach their terminal durable result. */
export class SettingsPersistence {
	private accepted: MicaSettings;
	private observed: MicaSettings;
	private readonly pending = new Set<{ apply: SettingsEdit }>();
	private closed = false;

	constructor(
		private readonly vault: object,
		private readonly live: MicaSettings,
		private readonly write: (settings: MicaSettings) => Promise<void>,
		private readonly restored: (keys: readonly SettingKey[]) => void,
	) {
		this.accepted = cloneSettings(live);
		this.observed = cloneSettings(live);
	}

	get active(): boolean {
		return !this.closed;
	}

	close(): void {
		this.closed = true;
	}

	get toolbar(): readonly ActionRow<string>[] {
		return identifyToolbar(this.live.toolbarLayout);
	}

	readAccepted<K extends SettingKey>(key: K): MicaSettings[K] {
		return structuredClone(this.accepted[key]);
	}

	get acceptedToolbar(): readonly ActionRow<string>[] {
		return identifyToolbar(this.accepted.toolbarLayout);
	}

	submitToolbar(edit: ToolbarEdit): Promise<void> {
		return this.submit((draft) => {
			const rows = edit(identifyToolbar(draft.toolbarLayout), draft);
			draft.toolbarLayout = rows.map((row) => row.id);
			keyedToolbar.set(draft.toolbarLayout, rows);
		});
	}

	submit(update?: SettingsEdit, preflight?: SettingsWritePreflight): Promise<void> {
		if (this.closed) {
			const fault = Promise.reject(new Error("Mica: settings are no longer active"));
			void fault.catch(() => undefined); // fire-and-forget callers still have an error handler
			return fault;
		}
		const edit = update ?? capture(this.observed, this.live);
		const intent = { apply: (draft: MicaSettings) => applyEdit(draft, edit) };
		if (update) {
			const submitted = cloneSettings(this.observed);
			try {
				intent.apply(submitted);
			} catch (error) {
				return Promise.reject(
					error instanceof Error ? error : new Error("Mica: invalid settings edit", { cause: error }),
				);
			}
			for (const key of Object.keys(submitted) as SettingKey[]) {
				if (!sameSetting(key, this.observed, submitted)) setKey(this.live, key, submitted[key]);
			}
			this.observed = cloneSettings(submitted);
		} else {
			identifyToolbar(this.live.toolbarLayout, identifyToolbar(this.observed.toolbarLayout));
			this.observed = cloneSettings(this.live);
		}
		this.pending.add(intent);
		const drains = settingsDrains();
		const result = (drains.get(this.vault) ?? Promise.resolve()).then(async () => {
			try {
				const next = cloneSettings(this.accepted);
				intent.apply(next);
				if (preflight) (await preflight())();
				await this.write(next);
				this.accepted = next;
			} catch (error) {
				this.pending.delete(intent);
				if (!this.closed) {
					try {
						this.restore();
					} catch (restoreError) {
						console.error("Mica: settings rollback effects failed", restoreError);
					}
				}
				throw error;
			}
			this.pending.delete(intent);
		});
		const tail = result
			.catch((error: unknown) => console.error("Mica: settings write failed", error))
			.finally(() => {
				if (drains.get(this.vault) === tail) drains.delete(this.vault);
			});
		drains.set(this.vault, tail);
		return result;
	}

	private restore(): void {
		let projected = cloneSettings(this.accepted);
		for (const intent of this.pending) {
			// A preceding rejection can invalidate a dependent edit. Leave that
			// edit out of the projection; its own completion reports the failure.
			const next = cloneSettings(projected);
			try {
				intent.apply(next);
				projected = next;
			} catch {
				// The writer will report this edit when it reaches the queue head.
			}
		}
		const changed: SettingKey[] = [];
		for (const key of Object.keys(projected) as SettingKey[]) {
			if (key === "foldState") {
				// Keep the current session's fold view, just as the mounted UI does.
				// An independent later fold must not resubmit this failed member.
				projected.foldState = this.observed.foldState;
				continue;
			}
			if (!sameSetting(key, this.live, this.observed) || sameSetting(key, this.live, projected)) continue;
			setKey(this.live, key, projected[key]);
			changed.push(key);
		}
		this.observed = cloneSettings(projected);
		if (changed.length) this.restored(changed);
	}
}
