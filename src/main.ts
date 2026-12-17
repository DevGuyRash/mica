import { MarkdownView, Notice, Plugin, TFile } from "obsidian";
import { initCore, scanBlocksView } from "./wasm/bridge";
import { installStoreLifecycle, isLiveNote } from "./storage/store";
import { initializeStorageLocation, requestStorageFolder } from "./storage/location";
import { installQuickEditGlobalListeners, setEditorBehavior } from "./ui/quickEdit";
import { registerViewPrefsPersistence, setEditorViewPrefs, setSaveShortcut } from "./ui/mdEditor";
import { bumpConfigEpoch, micaRefreshEffect } from "./cm/micaLivePreview";
import { micaSourceHighlight } from "./cm/micaSourceHighlight";
import { micaLivePreview } from "./cm/micaLivePreview";
import { registerReadingRenderer } from "./render/readingRenderer";
import { VersionEngine } from "./version/engine";
import { ensureBlockIds, ensureNoteId } from "./identity/identity";
import { repair, type RepairReport } from "./identity/reconcile";
import { VersionsModal } from "./ui/versionsModal";
import { MicaApi } from "./api/mica";
import { createBlockSource } from "./api/blockSource";
import { migrateFile, migrateVault, type MigrateFileReport } from "./migrate/migrate";
import { applyPreference, DEFAULT_SETTINGS, MicaSettingTab, SETTING_LIFECYCLES, type MicaSettings } from "./settings";
import {
	awaitSettingsWrites,
	SettingsPersistence,
	type SettingsEdit,
	type SettingsWritePreflight,
	type ToolbarEdit,
} from "./settingsPersistence";
import { setToolbarConfig } from "./ui/toolSpec";
import { disposeToolbarUi } from "./ui/toolbarView";
import type { BlockUi } from "./ui/blockShell";
import { setActionMenuTrigger } from "./ui/actionMenu";
import { normalizeCustomToolConfig } from "./ui/customToolConfig";
import { invalidateResponsiveActionStrips } from "./ui/responsiveActionStrip";
import { normalizeHiddenSectionActions } from "./ui/sectionActionPrefs";
import { normalizeDockActionLayout } from "./ui/dockConfig";

type RepairTrigger = "startup" | "command";

function repairNotice(report: RepairReport, trigger: RepairTrigger): string | null {
	const counts: Record<RepairReport["actions"][number]["kind"], number> = {
		"orphan-block": 0,
		"orphan-sidecar": 0,
		"duplicate-block": 0,
	};
	for (const action of report.actions) counts[action.kind]++;

	const details: string[] = [];
	const add = (count: number, singular: string, plural: string): void => {
		if (count) details.push(`${count} ${count === 1 ? singular : plural}`);
	};
	add(report.conflicted.length, "history conflict", "history conflicts");
	add(counts["orphan-sidecar"], "missing block still has saved history", "missing blocks still have saved history");
	add(counts["duplicate-block"], "duplicate block ID detected", "duplicate block IDs detected");
	add(report.forked.length, "block forked", "blocks forked");
	add(report.rehomed.length, "history rehomed", "histories rehomed");
	add(report.buried.length, "history archived", "histories archived");

	// A block can be new, or the note may have arrived without its history.
	// The index cannot tell which. Report the fact on request, not a startup error.
	if (trigger === "startup") return details.length ? `Mica history: ${details.join("; ")}.` : null;
	add(counts["orphan-block"], "block without recorded history", "blocks without recorded history");
	return `Mica repair: ${details.join("; ") || "no changes needed"}.`;
}

/**
 * Mica plugin entry point. Wires the WASM core, the three-mode renderer, the
 * versioning engine, settings, and the scriptable API + agent bridge.
 */
export default class MicaPlugin extends Plugin {
	engine!: VersionEngine;
	api!: MicaApi;
	settings!: MicaSettings;
	settingTab!: MicaSettingTab;
	/** Per-block UI state (active tab per group + a pending focus target), keyed
	 * by block id/position so it survives the widget rebuild after each edit. */
	readonly micaUi = new Map<string, BlockUi>();

	private startup: AbortController | null = null;
	private preferences?: SettingsPersistence;
	private storageRequests = Promise.resolve();

	onload(): void {
		this.startup?.abort();
		this.preferences?.close();
		const startup = new AbortController();
		this.startup = startup;
		// Vault discovery is incomplete during onload. Do not pin absent routing
		// files or admit history work until the host has finished loading them.
		this.app.workspace.onLayoutReady(() => {
			if (startup.signal.aborted) return;
			void this.initialize(() => startup.signal.throwIfAborted()).catch((error: unknown) => {
				if (startup.signal.aborted) return;
				new Notice(error instanceof Error ? error.message : "Mica: startup failed");
				console.error("Mica: startup failed", error);
				this.unload();
			});
		});
	}

	private async initialize(guard: () => void): Promise<void> {
		await initCore();
		await awaitSettingsWrites(this.app.vault);
		guard();
		const settings = (await this.loadData()) as Partial<MicaSettings> | null;
		guard();
		this.settings = structuredClone(Object.assign({}, DEFAULT_SETTINGS, settings));
		// A null legacy catalog is an empty one for both the writer and native Settings indexing.
		this.settings.customTools ??= [];
		const dockActionLayout = normalizeDockActionLayout(
			this.settings.dockActionLayout,
			settings?.dockActionLayoutDefaultEpoch === undefined,
		);
		const dockConfigChanged = JSON.stringify(dockActionLayout) !== JSON.stringify(this.settings.dockActionLayout);
		// Storage initialization can save preferences. Its first write must
		// already pair the normalized layout with the new default epoch.
		this.settings.dockActionLayout = dockActionLayout;
		let preferencesLive = false;
		this.preferences = new SettingsPersistence(
			this.app.vault,
			this.settings,
			(next) => this.saveData(next),
			(restored) => {
				if (!preferencesLive) return;
				const lifecycle = new Map(restored.map((key) => [SETTING_LIFECYCLES[key], key]));
				try {
					for (const key of lifecycle.values()) applyPreference(this, key);
				} finally {
					this.settingTab.restoreControls(restored);
				}
			},
		);
		await initializeStorageLocation(this, guard);
		guard();
		const customConfig = normalizeCustomToolConfig(this.settings.customTools, this.settings.toolbarLayout);
		const sectionActionConfig = normalizeHiddenSectionActions(this.settings.hiddenSectionActions);
		this.settings.customTools = customConfig.customTools;
		// An unchanged layout already shares separator identities with the writer.
		if (customConfig.changed) this.settings.toolbarLayout = customConfig.toolbarLayout;
		this.settings.hiddenSectionActions = sectionActionConfig.hidden;
		if (customConfig.changed || sectionActionConfig.changed || dockConfigChanged) await this.saveSettings();
		guard();
		// No runtime resources are installed until every asynchronous startup step
		// has completed for this load. Runtime writes retain their existing drain.
		this.register(
			installStoreLifecycle(this.app.vault, async () => {
				await Promise.all([this.engine?.settled(), this.api?.settled()]);
			}),
		);
		this.applyStyleVars();
		this.applyToolbarConfig();
		this.engine = new VersionEngine(this);
		this.settingTab = new MicaSettingTab(this);
		preferencesLive = true;
		this.register(installQuickEditGlobalListeners());
		this.register(disposeToolbarUi);
		this.api = new MicaApi(this);
		this.api.registerBridge();
		(window as unknown as { mica?: MicaApi }).mica = this.api;

		registerReadingRenderer(this);
		this.registerEditorExtension(micaLivePreview(this));
		this.registerEditorExtension(micaSourceHighlight());
		this.addSettingTab(this.settingTab);

		this.registerEvent(
			this.app.vault.on("modify", (file) => {
				if (file instanceof TFile) this.engine.handleModify(file);
			}),
		);
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				if (file instanceof TFile && file.extension === "md") {
					void this.engine
						.handleRename(file, oldPath)
						.catch((error: unknown) => {
							const detail = error instanceof Error ? error.message : String(error);
							console.error("Mica: note rename follow-up failed", { oldPath, newPath: file.path, error });
							new Notice(
								`Mica: note renamed, but its history needs attention — ${detail}. Run “Repair history”.`,
							);
						})
						.finally(() => this.refreshViews());
				} else {
					this.engine.forgetFile(oldPath);
				}
			}),
		);
		this.registerEvent(this.app.vault.on("delete", (file) => this.engine.forgetFile(file.path)));

		this.app.workspace.onLayoutReady(() => {
			if (this.settings.reconcileOnLoad) void this.runRepair("startup");
		});

		this.addCommand({
			id: "prepare-note",
			name: "Prepare note (add ids)",
			callback: () => void this.prepareActiveNote(),
		});
		this.addCommand({
			id: "snapshot-now",
			name: "Save versions now",
			callback: () => void this.snapshotActiveNote(),
		});
		this.addCommand({
			id: "diff-versions",
			name: "Compare block versions",
			callback: () => void this.diffActiveBlock(),
		});
		this.addCommand({
			id: "insert-block",
			name: "Insert block (tabs) here",
			editorCallback: (editor, context) => {
				if (context.file && !isLiveNote(context.file)) {
					new Notice("Mica: choose a live note outside history storage");
					return;
				}
				const cur = editor.getCursor();
				editor.replaceRange(`\n${createBlockSource({ body: "tab: New tab\n\n" })}`, cur);
				editor.setCursor({ line: cur.line + 3, ch: 0 });
			},
		});
		this.addCommand({
			id: "wrap-selection",
			name: "Wrap selection in a block",
			editorCallback: (editor, context) => {
				if (context.file && !isLiveNote(context.file)) {
					new Notice("Mica: choose a live note outside history storage");
					return;
				}
				const sel = editor.getSelection();
				if (!sel.trim()) {
					new Notice("Select the Markdown to wrap first.");
					return;
				}
				editor.replaceSelection(createBlockSource({ body: `tab: New tab\n${sel}` }));
			},
		});
		this.addCommand({
			id: "toggle-collapse",
			name: "Collapse / expand all blocks in this note",
			callback: () => {
				const anyOpen = Array.from(this.micaUi.values()).some((u) => !u.collapsed);
				for (const u of this.micaUi.values()) u.collapsed = anyOpen;
				// Nudge the active editor so widgets rebuild with the new state —
				// re-dispatching the CURRENT selection rebuilds without moving it.
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				view?.previewMode?.rerender(true);
				const cm = (
					view?.editor as unknown as {
						cm?: { dispatch: (tr: object) => void; state: { selection: { main: unknown } } };
					}
				)?.cm;
				if (cm) cm.dispatch({ selection: cm.state.selection.main });
			},
		});
		this.addCommand({
			id: "repair",
			name: "Repair history (reconcile)",
			callback: () => void this.runRepair("command"),
		});
		this.addCommand({
			id: "run-instruction",
			name: "Run instruction (JSON from clipboard)",
			callback: () => void this.runInstructionFromClipboard(),
		});
		this.addCommand({
			id: "migrate-tabs-dry-run",
			name: "Migrate legacy tabs (dry run, active note)",
			callback: () => void this.migrateActive(true),
		});
		this.addCommand({
			id: "migrate-tabs",
			name: "Migrate legacy tabs (active note)",
			callback: () => void this.migrateActive(false),
		});
		this.addCommand({
			id: "migrate-vault-dry-run",
			name: "Migrate legacy tabs (dry run, whole vault)",
			callback: () => void this.migrateWholeVault(true),
		});
		this.addCommand({
			id: "migrate-vault",
			name: "Migrate legacy tabs (whole vault)",
			callback: () => void this.migrateWholeVault(false),
		});
		// Existing leaves rendered before deferred registration must get the same
		// Reading/Live Preview controls as leaves opened after startup.
		this.refreshViews();
	}

	onunload(): void {
		this.startup?.abort();
		this.startup = null;
		this.storageRequests = Promise.resolve();
		this.preferences?.close();
		this.api?.dispose();
		this.engine?.dispose();
		delete (window as unknown as { mica?: MicaApi }).mica;
		const b = document.body;
		for (const c of Array.from(b.classList)) if (c.startsWith("mica-theme-")) b.removeClass(c);
		b.removeClass("mica-animate");
		b.removeAttribute("data-mica-density");
		b.removeAttribute("data-mica-tabstyle");
		b.removeAttribute("data-mica-grip");
		b.removeAttribute("data-mica-dock-surface");
		for (const k of [
			"--mica-accent",
			"--mica-radius",
			"--mica-tab-gap",
			"--mica-content-max-height",
			"--mica-editor-max-height",
			"--mica-long-dock-custom-background",
			"--mica-long-dock-custom-foreground",
		]) {
			b.style.removeProperty(k);
		}
	}

	changeStorageFolder(draft: string): Promise<void> {
		// Apply can be pressed again in a replacement Settings view. Order the
		// locator checks too, not just the writes that follow those checks.
		const lifetime = this.settingsLifetime;
		const request = this.storageRequests.then(() => {
			if (lifetime !== this.settingsLifetime) throw new Error("Mica: settings are no longer active");
			return requestStorageFolder(this, draft);
		});
		this.storageRequests = request.catch(() => undefined);
		return request;
	}

	get settingsLifetime(): AbortSignal | null {
		return this.preferences?.active ? (this.startup?.signal ?? null) : null;
	}

	saveSettings(update?: SettingsEdit, preflight?: SettingsWritePreflight): Promise<void> {
		return (
			this.preferences?.submit(update, preflight) ?? Promise.reject(new Error("Mica: settings are not active"))
		);
	}

	readAcceptedSetting<K extends keyof MicaSettings>(key: K): MicaSettings[K] {
		return this.preferences ? this.preferences.readAccepted(key) : structuredClone(this.settings[key]);
	}

	get toolbarSettingsRows() {
		return this.preferences?.toolbar ?? [];
	}

	get acceptedToolbarSettingsRows() {
		return this.preferences?.acceptedToolbar ?? [];
	}

	saveToolbarSettings(edit: ToolbarEdit): Promise<void> {
		return this.preferences?.submitToolbar(edit) ?? Promise.reject(new Error("Mica: settings are not active"));
	}

	/** Push the editor-toolbar configuration (layout, defaults, custom buttons). */
	applyToolbarConfig(): void {
		const lifetime = this.settingsLifetime;
		setToolbarConfig({
			layout: this.settings.toolbarLayout,
			defaults: this.settings.toolbarDefaults,
			customs: this.settings.customTools,
			onDefaultChange: (groupId, variantId) => {
				if (!lifetime || lifetime.aborted) return;
				void this.saveSettings((draft) => {
					draft.toolbarDefaults[groupId] = variantId;
				});
				// Repaint the same default in every mounted toolbar without replacing
				// any editor document or undo history.
				this.applyToolbarConfig();
			},
		});
		invalidateResponsiveActionStrips();
	}

	/** Preferences whose observable contract begins with the next editor/modal. */
	applyNextOpenSettings(): void {
		setSaveShortcut(this.settings.saveShortcut);
	}

	/**
	 * Push appearance settings onto `body`: the theme as a class, density + tab
	 * style as data-attributes, motion as a class, and per-item overrides as
	 * inline CSS variables (which win over the theme preset). One accent drives
	 * the whole palette (chrome + borders retint from it in CSS).
	 */
	/**
	 * Rebuild every open mica widget. Needed for settings that are read at
	 * RENDER time (header mode, version chip) — CSS-variable settings apply
	 * instantly without this, and calling it is safe (drafts reopen).
	 */
	refreshViews(): void {
		bumpConfigEpoch();
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			const view = leaf.view;
			if (!(view instanceof MarkdownView)) continue;
			const cm = (view.editor as unknown as { cm?: { dispatch(spec: unknown): void } }).cm;
			cm?.dispatch({ effects: micaRefreshEffect.of(null) });
			view.previewMode?.rerender(true);
		}
	}

	applyStyleVars(): void {
		const s = this.settings;
		const b = document.body;
		for (const c of Array.from(b.classList)) if (c.startsWith("mica-theme-")) b.removeClass(c);
		b.addClass(`mica-theme-${s.theme}`);
		b.setAttribute("data-mica-density", s.density);
		b.setAttribute("data-mica-tabstyle", s.tabStyle);
		b.setAttribute("data-mica-grip", s.dragHandlePosition);
		b.setAttribute("data-mica-dock-surface", s.dockSurface);
		setEditorBehavior(s.editorClickOutside);
		setActionMenuTrigger(s.actionMenuTrigger);
		setEditorViewPrefs({
			lineNumbers: s.editorLineNumbers,
			whitespace: s.editorWhitespace,
			liveSyntax: s.editorLiveSyntaxStyling,
		});
		this.applyNextOpenSettings();
		const lifetime = this.settingsLifetime;
		registerViewPrefsPersistence((p) => {
			if (!lifetime || lifetime.aborted) return;
			const lines = this.settings.editorLineNumbers !== p.lineNumbers;
			const whitespace = this.settings.editorWhitespace !== p.whitespace;
			const syntax = this.settings.editorLiveSyntaxStyling !== p.liveSyntax;
			void this.saveSettings((draft) => {
				if (lines) draft.editorLineNumbers = p.lineNumbers;
				if (whitespace) draft.editorWhitespace = p.whitespace;
				if (syntax) draft.editorLiveSyntaxStyling = p.liveSyntax;
			});
		});
		document.dispatchEvent(new CustomEvent("mica-settings-change"));
		invalidateResponsiveActionStrips();
		b.toggleClass("mica-animate", s.animations);
		b.toggleClass("mica-outlines", s.showOutlines);
		const set = (k: string, v: string | null): void => {
			if (v === null) b.style.removeProperty(k);
			else b.style.setProperty(k, v);
		};
		set("--mica-accent", s.accentColor || null); // empty = theme/Obsidian accent
		set("--mica-radius", `${s.cardRadiusPx}px`);
		set("--mica-tab-gap", `${s.tabGapPx}px`);
		set("--mica-content-max-height", s.limitContentHeight ? `${s.contentMaxHeightPx}px` : "none");
		set("--mica-editor-max-height", `${s.editorMaxHeightPx}px`);
		set("--mica-long-dock-custom-background", s.dockCustomBackground);
		set("--mica-long-dock-custom-foreground", s.dockCustomForeground);
	}

	private async prepareActiveNote(): Promise<void> {
		const file = this.app.workspace.getActiveFile();
		if (!file || !isLiveNote(file)) return;
		try {
			await ensureNoteId(this, file);
			await ensureBlockIds(this, file);
			new Notice("Mica: note prepared.");
		} catch (error) {
			this.noticeFailure("prepare note", error);
		}
	}

	private async snapshotActiveNote(): Promise<void> {
		const file = this.app.workspace.getActiveFile();
		if (!file || !isLiveNote(file)) return;
		try {
			const result = await this.engine.snapshot(file, true);
			new Notice(
				result.versionsCreated
					? `Mica: saved ${result.versionsCreated} version${result.versionsCreated === 1 ? "" : "s"}.`
					: "Mica: no versions saved — there were no changes.",
			);
		} catch (error) {
			new Notice(`Mica: could not save versions — ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	private async diffActiveBlock(): Promise<void> {
		const file = this.app.workspace.getActiveFile();
		if (!file || !isLiveNote(file)) return;
		const blocks = scanBlocksView(await this.app.vault.read(file));
		const counts = new Map<string, number>();
		for (const candidate of blocks) {
			if (candidate.id) counts.set(candidate.id, (counts.get(candidate.id) ?? 0) + 1);
		}
		if ([...counts.values()].some((count) => count > 1)) {
			new Notice("Mica: block IDs are duplicated in this note. Repair history before comparing versions.");
			return;
		}
		const block = blocks.find((candidate) => candidate.id);
		if (!block?.id) {
			new Notice("Mica: this note has no block with an ID. Prepare the note first.");
			return;
		}
		new VersionsModal(this, file, block.id).open();
	}

	private async runRepair(trigger: RepairTrigger): Promise<void> {
		try {
			const message = repairNotice(await repair(this), trigger);
			if (message) new Notice(message);
		} catch (error) {
			this.noticeFailure(trigger === "startup" ? "reconcile history on startup" : "repair history", error);
		}
	}

	private async runInstructionFromClipboard(): Promise<void> {
		try {
			const value: unknown = JSON.parse(await navigator.clipboard.readText());
			if (typeof value !== "object" || value === null || Array.isArray(value)) {
				throw new Error("Instruction must be an object with a verb and optional string arguments.");
			}
			const instruction = value as Record<string, unknown>;
			const { verb, args } = instruction;
			if (
				typeof verb !== "string" ||
				(args !== undefined &&
					(!Array.isArray(args) || !args.every((argument: unknown) => typeof argument === "string")))
			) {
				throw new Error("Instruction must have a string verb and optional string arguments.");
			}
			await this.api.runInstruction({ verb, args });
			new Notice("Mica: instruction ran.");
		} catch (e) {
			new Notice(`Mica instruction failed: ${e instanceof Error ? e.message : String(e)}`);
		}
	}

	private async migrateActive(dryRun: boolean): Promise<void> {
		const file = this.app.workspace.getActiveFile();
		if (!file || !isLiveNote(file)) return;
		try {
			const report = await migrateFile(this, file, dryRun);
			if (!report) {
				new Notice("Mica: no convertible blocks from obsidian-tabs were found. Templater notes are skipped.");
				return;
			}
			this.noticeMigration([report], dryRun);
		} catch (error) {
			this.noticeFailure("migrate note", error);
		}
	}

	private async migrateWholeVault(dryRun: boolean): Promise<void> {
		try {
			const reports = await migrateVault(this, dryRun);
			if (!reports.length) {
				new Notice("Mica: no convertible blocks from obsidian-tabs were found in the vault.");
				return;
			}
			this.noticeMigration(reports, dryRun);
		} catch (error) {
			this.noticeFailure("migrate vault", error);
		}
	}

	private noticeFailure(action: string, error: unknown): void {
		const message = error instanceof Error ? error.message : String(error);
		new Notice(`Mica: could not ${action} — ${message}`);
		console.error(`Mica: could not ${action}`, error);
	}

	private noticeMigration(reports: MigrateFileReport[], dryRun: boolean): void {
		const blocks = reports.reduce((n, r) => n + r.blocks, 0);
		const versions = reports.reduce((n, r) => n + r.versionsImported, 0);
		const verb = dryRun ? "would convert" : "converted";
		const backup = reports.length === 1 ? reports[0].backup : undefined;
		new Notice(
			`Mica: ${reports.length} note(s), ${blocks} block(s) ${verb}, ${versions} archived version(s) imported.${backup ? ` Backup: ${backup}.` : ""}`,
		);
	}
}
