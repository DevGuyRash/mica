import { setIcon } from "obsidian";
import type { ActionLayoutEdit, ActionRow } from "./actionLayout";

type ActionOptions<T extends string> = readonly { id: T; icon: string; label: string }[];

interface ActionLayout<T extends string> {
	className: string;
	options: ActionOptions<T>;
	current: () => readonly ActionRow<T>[];
	active: () => boolean;
	defaults: readonly T[];
	available: string;
	chosen: string;
	empty?: readonly [string, string];
	add: string;
	remove: string;
	reset: string;
	bulk?: readonly [string, string];
	move?: readonly [string, string];
	repeat?: T;
	/** Admits a user action synchronously; current() is the shared projection. */
	save: (edit: ActionLayoutEdit<T>) => Promise<boolean>;
}

type Selection<T extends string> = { row: ActionRow<T>; chosen: boolean };

/** One keyboard-accessible mover for the three Settings lists. Only membership
 * changes repaint rows; selecting must retain the node, focus and scroll position
 * so Enter and the second click of a double click reach the same button. */
export function actionComposer<T extends string>(
	container: HTMLElement,
	config: ActionLayout<T>,
): (nextOptions?: ActionOptions<T>) => void {
	const root = container.createDiv({ cls: "mica-ribbon-editor " + config.className });
	let options = config.options;
	let catalog = new Map(options.map((item) => [item.id, item]));
	let chosen: readonly ActionRow<T>[] = [];
	let available: readonly ActionRow<T>[] = [];
	let selection: Selection<T> | null = null;
	let selected: HTMLButtonElement | null = null;

	function pane(label: string) {
		const pane = root.createDiv({ cls: "mica-ribbon-pane", attr: { role: "group", "aria-label": label } });
		pane.createDiv({ cls: "mica-ribbon-title", text: label });
		return { pane, list: pane.createDiv({ cls: "mica-ribbon-list" }) };
	}
	const left = pane(config.available);
	const middle = root.createDiv({ cls: "mica-ribbon-mid" });
	const right = pane(config.chosen);
	const active = () => config.active() && root.isConnected;

	function control(target: HTMLElement, icon: string, label: string, run: () => void) {
		const button = target.createEl("button", {
			cls: "clickable-icon mica-ribbon-btn",
			attr: { type: "button", "aria-label": label },
		});
		setIcon(button, icon);
		button.addEventListener("click", () => {
			if (active()) run();
		});
		return button;
	}
	const add = control(middle, "chevron-right", config.add, append);
	const remove = control(middle, "chevron-left", config.remove, discard);
	if (config.bulk) {
		control(middle, "chevrons-right", config.bulk[0], () => {
			const all = options.filter(({ id }) => id !== config.repeat).map(({ id }) => ({ id, key: id }));
			commit((rows) => {
				const present = new Set(rows.map(({ id }) => id));
				return [...rows, ...all.filter(({ id }) => !present.has(id))];
			});
		});
		control(middle, "chevrons-left", config.bulk[1], () => commit(() => []));
	}
	control(middle, "rotate-ccw", config.reset, () => {
		const defaults = config.defaults.map(makeRow);
		commit(() => defaults);
	});
	const order = config.move ? right.pane.createDiv({ cls: "mica-ribbon-order" }) : null;
	const up = order && config.move && control(order, "arrow-up", config.move[0], () => move(-1));
	const down = order && config.move && control(order, "arrow-down", config.move[1], () => move(1));

	function makeRow(id: T): ActionRow<T> {
		return { id, key: id === config.repeat ? Symbol() : id };
	}

	function select(button: HTMLButtonElement | null, value: Selection<T> | null) {
		selected?.setAttribute("aria-pressed", "false");
		selected?.removeClass("is-selected");
		selection = value;
		selected = button;
		selected?.setAttribute("aria-pressed", "true");
		selected?.addClass("is-selected");
		add.disabled = !value || value.chosen;
		const index = value?.chosen ? chosen.findIndex(({ key }) => key === value.row.key) : -1;
		remove.disabled = index < 0;
		if (up) up.disabled = index <= 0;
		if (down) down.disabled = index < 0 || index >= chosen.length - 1;
	}

	function append() {
		if (!selection || selection.chosen) return;
		const { id } = selection.row;
		const row = makeRow(id);
		commit(
			(rows) => (id !== config.repeat && rows.some((entry) => entry.id === id) ? [...rows] : [...rows, row]),
			id === config.repeat ? selection : { row, chosen: true },
		);
	}
	function discard() {
		if (!selection?.chosen) return;
		const { row } = selection;
		commit((rows) => rows.filter(({ key }) => key !== row.key), { row: { ...row, key: row.id }, chosen: false });
	}
	function move(delta: number) {
		if (!selection?.chosen) return;
		const { row } = selection;
		commit((rows) => {
			const next = [...rows];
			const from = next.findIndex(({ key }) => key === row.key);
			const to = from + delta;
			if (from >= 0 && to >= 0 && to < next.length) [next[from], next[to]] = [next[to], next[from]];
			return next;
		}, selection);
	}

	function rows(list: HTMLElement, entries: readonly ActionRow<T>[], inLayout: boolean) {
		const previousScroll = list.scrollTop;
		list.empty();
		if (entries.length === 0)
			list.createDiv({
				cls: "mica-section-action-empty",
				text: config.empty?.[inLayout ? 1 : 0] ?? (inLayout ? "No controls selected" : "All controls added"),
			});
		for (const entry of entries) {
			const item = catalog.get(entry.id);
			const label = item?.label ?? entry.id;
			const row = list.createEl("button", {
				cls: "clickable-icon mica-ribbon-item",
				attr: { type: "button", "aria-pressed": "false" },
			});
			setIcon(row.createSpan({ cls: "mica-ribbon-ico" }), item?.icon ?? "help-circle");
			row.createSpan({ text: entry.id === config.repeat && !inLayout ? label + " (repeatable)" : label });
			const value = { row: entry, chosen: inLayout };
			row.addEventListener("click", () => {
				if (active()) select(row, value);
			});
			row.addEventListener("dblclick", () => {
				if (!active()) return;
				select(row, value);
				if (inLayout) discard();
				else append();
			});
		}
		list.scrollTop = previousScroll;
	}

	function paint(): void {
		const current = config.current();
		const ids = new Set(current.map(({ id }) => id));
		chosen = config.move ? current : options.filter(({ id }) => ids.has(id)).map(({ id }) => ({ id, key: id }));
		available = options.filter(({ id }) => id === config.repeat || !ids.has(id)).map(({ id }) => ({ id, key: id }));
		rows(left.list, available, false);
		rows(right.list, chosen, true);
		select(null, null);
	}

	function restoreSelection(target: Selection<T>, focus: boolean, fallback = false): void {
		const list = target.chosen ? right.list : left.list;
		const entries = target.chosen ? chosen : available;
		let index = entries.findIndex(({ key }) => key === target.row.key);
		if (index < 0 && (!target.chosen || target.row.id !== config.repeat))
			index = entries.findIndex(({ id }) => id === target.row.id);
		const button = list.children.item(index);
		if (button?.instanceOf(HTMLButtonElement)) {
			select(button, { row: entries[index], chosen: target.chosen });
			if (focus) button.focus({ preventScroll: true });
			if (!fallback && focus) button.scrollIntoView({ block: "nearest" });
		} else if (fallback && focus) {
			(right.list.querySelector("button") ?? left.list.querySelector("button"))?.focus({ preventScroll: true });
		}
	}

	function refresh(nextOptions = options): void {
		if (!active()) return;
		// Rollback can also restore definitions absent when this composer mounted.
		const optionsChanged =
			nextOptions !== options &&
			(nextOptions.length !== options.length ||
				nextOptions.some(
					({ id, label, icon }, index) =>
						id !== options[index].id || label !== options[index].label || icon !== options[index].icon,
				));
		const latest = config.current();
		if (
			!optionsChanged &&
			latest.length === chosen.length &&
			latest.every(({ key }, index) => key === chosen[index].key)
		)
			return;
		if (optionsChanged) {
			options = nextOptions;
			catalog = new Map(options.map((item) => [item.id, item]));
		}
		const previous = selection;
		const hadFocus = selected === root.ownerDocument.activeElement;
		paint();
		if (previous) restoreSelection(previous, hadFocus, true);
	}

	function commit(edit: ActionLayoutEdit<T>, target?: Selection<T>): void {
		const result = config.save(edit);
		paint();
		if (target) restoreSelection(target, true);
		void result.then(() => refresh());
	}
	paint();
	return refresh;
}
