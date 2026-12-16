import { setIcon } from "obsidian";

interface ActionLayout<T extends string> {
	className: string;
	options: readonly { id: T; icon: string; label: string }[];
	current: readonly T[];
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
	/** Resolves in submission order. False means the previous layout is still authoritative. */
	save: (layout: T[]) => Promise<boolean>;
}

/** One keyboard-accessible mover for the three Settings lists. Only membership
 * changes repaint rows; selecting must retain the node, focus and scroll position
 * so Enter and the second click of a double click reach the same button. */
export function actionComposer<T extends string>(container: HTMLElement, config: ActionLayout<T>): void {
	const root = container.createDiv({ cls: "mica-ribbon-editor " + config.className });
	const catalog = new Map(config.options.map((item) => [item.id, item]));
	let layout = [...config.current];
	let saved = [...layout];
	let latest: T[] | undefined;
	let available: T[] = [];
	let selected: HTMLButtonElement | null = null;
	let from = -1;
	let to = -1;

	function pane(label: string) {
		const pane = root.createDiv({ cls: "mica-ribbon-pane", attr: { role: "group", "aria-label": label } });
		pane.createDiv({ cls: "mica-ribbon-title", text: label });
		return { pane, list: pane.createDiv({ cls: "mica-ribbon-list" }) };
	}
	const left = pane(config.available);
	const middle = root.createDiv({ cls: "mica-ribbon-mid" });
	const right = pane(config.chosen);

	function control(target: HTMLElement, icon: string, label: string, run: () => void) {
		const button = target.createEl("button", {
			cls: "clickable-icon mica-ribbon-btn",
			attr: { type: "button", "aria-label": label },
		});
		setIcon(button, icon);
		button.addEventListener("click", run);
		return button;
	}
	const add = control(middle, "chevron-right", config.add, append);
	const remove = control(middle, "chevron-left", config.remove, discard);
	if (config.bulk) {
		control(middle, "chevrons-right", config.bulk[0], () => {
			for (const id of available) if (id !== config.repeat) layout.push(id);
			commit();
		});
		control(middle, "chevrons-left", config.bulk[1], () => {
			layout = [];
			commit();
		});
	}
	control(middle, "rotate-ccw", config.reset, () => {
		layout = [...config.defaults];
		commit();
	});
	const order = config.move ? right.pane.createDiv({ cls: "mica-ribbon-order" }) : null;
	const up = order && config.move && control(order, "arrow-up", config.move[0], () => move(-1));
	const down = order && config.move && control(order, "arrow-down", config.move[1], () => move(1));

	function select(row: HTMLButtonElement | null, index: number, inLayout: boolean) {
		selected?.setAttribute("aria-pressed", "false");
		selected?.removeClass("is-selected");
		selected = row;
		selected?.setAttribute("aria-pressed", "true");
		selected?.addClass("is-selected");
		from = inLayout ? -1 : index;
		to = inLayout ? index : -1;
		add.disabled = from < 0;
		remove.disabled = to < 0;
		if (up) up.disabled = to <= 0;
		if (down) down.disabled = to < 0 || to >= layout.length - 1;
	}

	function append() {
		if (from < 0) return;
		const id = available[from];
		layout.push(id);
		if (id === config.repeat) commit(false, from);
		else commit(true, layout.length - 1);
	}
	function discard() {
		if (to < 0) return;
		const [id] = layout.splice(to, 1);
		commit(false, undefined, id);
	}
	function move(delta: number) {
		const next = to + delta;
		if (to < 0 || next < 0 || next >= layout.length) return;
		[layout[next], layout[to]] = [layout[to], layout[next]];
		commit(true, next);
	}

	function rows(list: HTMLElement, ids: T[], inLayout: boolean) {
		const previousScroll = list.scrollTop;
		list.empty();
		if (ids.length === 0)
			list.createDiv({
				cls: "mica-section-action-empty",
				text: config.empty?.[inLayout ? 1 : 0] ?? (inLayout ? "No controls selected" : "All controls added"),
			});
		ids.forEach((id, index) => {
			const item = catalog.get(id);
			const label = item?.label ?? id;
			const row = list.createEl("button", {
				cls: "clickable-icon mica-ribbon-item",
				attr: { type: "button", "aria-pressed": "false" },
			});
			setIcon(row.createSpan({ cls: "mica-ribbon-ico" }), item?.icon ?? "help-circle");
			row.createSpan({ text: id === config.repeat && !inLayout ? label + " (repeatable)" : label });
			row.addEventListener("click", () => select(row, index, inLayout));
			row.addEventListener("dblclick", () => {
				select(row, index, inLayout);
				if (inLayout) discard();
				else append();
			});
		});
		list.scrollTop = previousScroll;
	}

	function paint() {
		const active = new Set(layout);
		available = [];
		if (!config.move) layout = [];
		for (const { id } of config.options) {
			if (!active.has(id) || id === config.repeat) available.push(id);
			if (!config.move && active.has(id)) layout.push(id);
		}
		rows(left.list, available, false);
		rows(right.list, layout, true);
		select(null, -1, false);
	}
	function commit(inLayout = false, index = -1, removed?: T) {
		const item = inLayout ? layout[index] : removed;
		paint();
		const list = inLayout ? right.list : left.list;
		if (removed !== undefined) index = available.indexOf(removed);
		else if (item !== undefined && !config.move) index = layout.indexOf(item);
		const row = index < 0 ? null : list.children.item(index);
		if (row && row.instanceOf(HTMLButtonElement)) {
			select(row, index, inLayout);
			row.focus({ preventScroll: true });
			row.scrollIntoView({ block: "nearest" });
		}
		const next = (latest = [...layout]);
		void config.save(next).then((ok) => {
			if (ok) saved = next;
			else if (latest === next) {
				const restoreFocus = root.contains(root.ownerDocument.activeElement);
				layout = [...saved];
				paint();
				if (restoreFocus)
					(right.list.querySelector("button") ?? left.list.querySelector("button"))?.focus({
						preventScroll: true,
					});
			}
		});
	}
	paint();
}
