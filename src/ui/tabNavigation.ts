import { SuggestModal, setIcon, type App, type Component } from "obsidian";
import { refreshTabDrag } from "./dnd";
import { usableScrollerHeight } from "./longBlockControls";
import { observeWidth } from "./responsiveActionStrip";

type Choice = number | "next" | "previous";

export interface TabChoice {
	title: string;
	context?: string;
}
export interface NestedTabChoice extends TabChoice {
	path: number[];
	ancestors: readonly { path: readonly number[]; title: string; kind: "group" | "tab" }[];
}

interface TabIndexBranch {
	title: string;
	groupPath?: readonly number[];
	children: Map<string, TabIndexBranch>;
	choice?: NestedTabChoice;
}

/** Keep the real tab buttons and their drag identities; insert related
 * branches immediately after each owning tab in the same scrollport. */
export function mountNestedTabIndex(
	nav: HTMLElement,
	groupPath: readonly number[],
	choices: readonly NestedTabChoice[],
	buttons: readonly HTMLButtonElement[],
	block: HTMLElement,
	overrides: Map<string, boolean>,
	choose: (path: number[], kind: "tab" | "tabs") => void,
): { branches: HTMLElement[]; refresh: () => void } {
	const root = new Map<string, TabIndexBranch>();
	for (const choice of choices) {
		let branches = root;
		for (const part of [...choice.ancestors.filter((part) => part.path.length > groupPath.length), choice]) {
			const key = part.path.join(",");
			let element = branches.get(key);
			if (!element) {
				element = { title: part.title, children: new Map() };
				branches.set(key, element);
			}
			if (part === choice) element.choice = choice;
			else if ("kind" in part && part.kind === "group") element.groupPath = part.path;
			branches = element.children;
		}
	}

	const refreshers: (() => void)[] = [];
	const ownership = (path: readonly number[]) => path.slice(0, groupPath.length).join(",") + ":" + path.join(",");
	const selectedKeys = new Set<string>();
	const selected = (path: readonly number[]): boolean => selectedKeys.has(path.join(","));
	const read = (path: readonly number[], fallback: () => boolean) => overrides.get(ownership(path)) ?? fallback();
	const renderChoice = (parent: HTMLElement, choice: NestedTabChoice, text: string): void => {
		const button = parent.createEl("button", {
			cls: "clickable-icon mica-side-nested-tab",
			text,
			attr: {
				type: "button",
				"aria-label": choice.context ? `${choice.title}, ${choice.context}` : choice.title,
			},
		});
		refreshers.push(() => {
			if (selected(choice.path)) button.setAttribute("aria-current", "true");
			else button.removeAttribute("aria-current");
		});
		button.addEventListener("click", () => choose(choice.path, "tab"));
	};
	const renderLevel = (list: HTMLElement, branches: ReadonlyMap<string, TabIndexBranch>): void => {
		for (const [key, branch] of branches) {
			const row = list.createEl("li");
			if (!branch.children.size) {
				if (branch.choice) renderChoice(row, branch.choice, branch.title);
				continue;
			}
			const path = key.split(",").map(Number);
			const details = row.createEl("details");
			const summary = details.createEl("summary", { text: branch.title, attr: { dir: "auto" } });
			const fallback = () => (branch.groupPath ? selected(path.slice(0, -1)) : selected(path));
			refreshers.push(() => {
				details.open = read(path, fallback);
			});
			summary.addEventListener("click", (event) => {
				event.preventDefault();
				overrides.set(ownership(path), !details.open);
				details.open = !details.open;
			});
			if (branch.choice) renderChoice(details, branch.choice, "Open " + branch.title);
			if (branch.groupPath) {
				const groupPath = [...branch.groupPath];
				const jump = details.createEl("button", {
					cls: "clickable-icon mica-side-nested-tab",
					text: "Go to group",
					attr: { type: "button", "aria-label": "Go to " + branch.title },
				});
				jump.addEventListener("click", () => choose(groupPath, "tabs"));
			}
			renderLevel(details.createEl("ul"), branch.children);
		}
	};
	const mounts: HTMLElement[] = [];
	for (const button of buttons) {
		const key = button.dataset.micaTab ?? "";
		const branch = root.get(key);
		const chip = button.parentElement;
		if (!branch?.children.size || !chip) continue;
		const path = key.split(",").map(Number);
		const list = nav.createEl("ul", { cls: "mica-side-nested", attr: { id: button.id + "-branch" } });
		nav.insertBefore(list, chip.nextSibling);
		chip.addClass("has-mica-side-disclosure");
		const toggle = chip.createEl("button", {
			cls: "clickable-icon mica-side-disclosure",
			attr: { type: "button", "aria-controls": list.id, "aria-label": "Show children of " + branch.title },
		});
		setIcon(toggle, "chevron-right");
		const update = () => {
			const open = read(path, () => selected(path));
			list.hidden = !open;
			toggle.setAttribute("aria-expanded", String(open));
			toggle.setAttribute("aria-label", (open ? "Hide" : "Show") + " children of " + branch.title);
		};
		toggle.addEventListener("pointerdown", (event) => event.stopPropagation());
		toggle.addEventListener("click", (event) => {
			event.stopPropagation();
			overrides.set(ownership(path), list.hidden);
			update();
		});
		renderLevel(list, branch.children);
		refreshers.push(update);
		mounts.push(list);
	}
	const refresh = () => {
		selectedKeys.clear();
		for (const row of block.querySelectorAll<HTMLElement>(".is-active[data-mica-tab]")) {
			if (!row.closest(".mica-tab-panel:not(.is-active)") && row.dataset.micaTab)
				selectedKeys.add(row.dataset.micaTab);
		}
		for (const update of refreshers) update();
	};
	refresh();
	return { branches: mounts, refresh };
}

const PAGE_SIZE = 60;

/** Keep Obsidian's search, keyboard and dismissal semantics. The ordinal is a
 * jump address within this mounted group, never a persisted node identity. */
class TabPicker extends SuggestModal<Choice> {
	private page = 0;
	private query: string | undefined;
	private matches: number[] = [];
	private choice: number | undefined;

	constructor(
		app: App,
		private readonly tabs: readonly TabChoice[],
		private readonly current: number,
		trigger: HTMLElement,
		private readonly done: (index: number | undefined) => void,
	) {
		super(app);
		this.limit = PAGE_SIZE + 2;
		this.modalEl.addClass("mica-tab-picker");
		this.modalEl.setAttribute("aria-label", "All tabs");
		this.inputEl.setAttribute("aria-label", "Find a tab by title or position");
		const anchor = trigger.getBoundingClientRect();
		this.modalEl.setCssProps({
			"--mica-picker-edge": anchor.right + "px",
			"--mica-picker-top": anchor.bottom + 6 + "px",
		});
		this.setPlaceholder("Find a tab by title or #number");
		this.emptyStateText = "No matching tabs";
		this.setInstructions([
			{ command: "↑↓", purpose: "navigate" },
			{ command: "↵", purpose: "open tab" },
			{ command: "esc", purpose: "cancel" },
		]);
	}

	getSuggestions(input: string): Choice[] {
		const query = input.trim().toLowerCase();
		if (query !== this.query) {
			this.query = query;
			this.page = 0;
			this.matches = [];
			const position = /^#([1-9][0-9]*)$/.exec(query);
			if (position) {
				const index = Number(position[1]) - 1;
				if (index < this.tabs.length) this.matches.push(index);
			} else {
				this.tabs.forEach(({ title, context }, index) => {
					if (!query || title.toLowerCase().includes(query) || context?.toLowerCase().includes(query))
						this.matches.push(index);
				});
			}
		}
		const start = this.page * PAGE_SIZE;
		const items: Choice[] = this.matches.slice(start, start + PAGE_SIZE);
		if (start + PAGE_SIZE < this.matches.length) items.push("next");
		if (start > 0) items.push("previous");
		return items;
	}

	renderSuggestion(choice: Choice, el: HTMLElement): void {
		if (typeof choice !== "number") {
			el.setText(choice === "next" ? "Next tabs →" : "← Previous tabs");
			el.dataset.micaPage = choice;
			return;
		}
		el.addClass("mica-tab-choice");
		el.dataset.position = String(choice + 1);
		el.createSpan({ cls: "mica-tab-number", text: String(choice + 1) });
		const { title, context } = this.tabs[choice];
		const text = el.createDiv({ cls: "mica-tab-choice-text" });
		text.createSpan({ cls: "mica-tab-title", text: title, attr: { dir: "auto" } });
		if (context) text.createDiv({ cls: "mica-tab-choice-context", text: context, attr: { dir: "auto" } });
		if (choice === this.current) {
			el.setAttribute("aria-current", "true");
			el.createSpan({ cls: "mica-tab-current", text: "Current" });
		}
	}

	selectSuggestion(choice: Choice): void {
		if (typeof choice === "number") {
			this.onChooseSuggestion(choice);
			return;
		}
		this.page += choice === "next" ? 1 : -1;
		this.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
		this.resultContainerEl.scrollTop = 0;
		this.inputEl.focus();
	}

	onChooseSuggestion(choice: Choice): void {
		if (typeof choice !== "number") return;
		this.choice = choice;
		this.close();
	}

	onClose(): void {
		super.onClose();
		// Obsidian restores the originating Markdown view when its modal closes.
		// Finish outside that close cycle, before handing focus back to this group.
		queueMicrotask(() => this.done(this.choice));
	}
}

/** The group and dock use the same modal lifecycle. Closing a torn-down
 * view may restore Obsidian focus, but must not select a stale source path. */
export function mountTabPicker(app: App, owner: Component) {
	let picker: TabPicker | null = null;
	let disposed = false;
	owner.register(() => {
		disposed = true;
		picker?.close();
	});
	return (
		trigger: HTMLElement,
		tabs: readonly TabChoice[],
		current: number,
		choose: (index: number) => void,
		restoreFocus: () => HTMLElement = () => trigger,
	) => {
		if (picker || disposed || !tabs.length) return;
		const announcesDialog = trigger.getAttribute("aria-haspopup") === "dialog";
		if (announcesDialog) trigger.setAttribute("aria-expanded", "true");
		picker = new TabPicker(app, tabs, current, trigger, (index) => {
			picker = null;
			if (announcesDialog) trigger.setAttribute("aria-expanded", "false");
			if (disposed || !trigger.isConnected) return;
			if (index === undefined) restoreFocus().focus({ preventScroll: true });
			else choose(index);
		});
		picker.open();
	};
}

/** Scope incidental scrolling to the tab list: scrollIntoView can also
 * jump the note, a surrounding grid, or the history inspector. */
export function revealTabButton(nav: HTMLElement, button: HTMLButtonElement): void {
	if (!nav.isConnected || !button.isConnected) return;
	const bounds = nav.getBoundingClientRect();
	if (!bounds.width) return;
	const chip = button.getBoundingClientRect();
	if (nav.dataset.axis === "y") {
		const vertical = chip.top < bounds.top ? chip.top - bounds.top : Math.max(0, chip.bottom - bounds.bottom);
		if (vertical) nav.scrollTop += vertical;
		return;
	}
	const offset = chip.left < bounds.left ? chip.left - bounds.left : Math.max(0, chip.right - bounds.right);
	if (offset) nav.scrollLeft += offset;
}

// Native wheel events don't expose gesture boundaries. Treat closely spaced
// events in the same direction as a tail, but never capture one indefinitely.
const WHEEL_TAIL_IDLE_MS = 160;
const WHEEL_TAIL_LIMIT_MS = 360;

interface TabWheelTail {
	direction: number;
	lastEvent: number;
	until: number;
}

/** Pan overflowing horizontal tabs in reading order. An arriving gesture may
 * settle at the edge before a fresh vertical gesture scrolls the note. */
function panTabs(nav: HTMLElement, event: WheelEvent, tail: TabWheelTail): void {
	if (
		nav.dataset.axis === "y" ||
		!event.cancelable ||
		event.defaultPrevented ||
		!event.deltaY ||
		event.deltaX ||
		event.ctrlKey ||
		event.metaKey ||
		event.altKey ||
		event.shiftKey
	) {
		tail.direction = 0;
		return;
	}
	const max = nav.scrollWidth - nav.clientWidth;
	if (max <= 0) {
		tail.direction = 0;
		return;
	}
	const mode = event.deltaMode;
	const unit =
		mode === WheelEvent.DOM_DELTA_PAGE
			? nav.clientWidth
			: mode === WheelEvent.DOM_DELTA_LINE
				? nav.clientHeight
				: 1;
	const before = nav.scrollLeft;
	const sign = nav.win.getComputedStyle(nav).direction === "rtl" ? -1 : 1;
	const direction = Math.sign(event.deltaY);
	const time = event.timeStamp;
	nav.scrollLeft += sign * event.deltaY * unit;
	if (nav.scrollLeft !== before) {
		event.preventDefault();
		const offset = sign * nav.scrollLeft;
		const atEnd = direction > 0 ? offset >= max - 1 : offset <= 1;
		tail.direction = atEnd ? direction : 0;
		tail.lastEvent = time;
		tail.until = time + WHEEL_TAIL_LIMIT_MS;
	} else if (tail.direction === direction && time - tail.lastEvent <= WHEEL_TAIL_IDLE_MS && time <= tail.until) {
		tail.lastEvent = time;
		event.preventDefault();
	} else {
		tail.direction = 0;
	}
}

interface TabNavigation {
	group: HTMLElement;
	index?: {
		enabled: boolean;
		remember: (enabled: boolean) => void;
		nested?: () => ReturnType<typeof mountNestedTabIndex>;
	};
	nav: HTMLElement;
	sticky: HTMLElement;
	labels: readonly TabChoice[];
	active: () => number;
	buttons: readonly HTMLButtonElement[];
	panels: readonly HTMLElement[];
	choose: (index: number) => void;
}

export function mountTabNavigation(
	app: App,
	owner: Component,
	{ group, index, nav, sticky, labels, active, buttons, panels, choose }: TabNavigation,
): void {
	if (buttons.length < 2 && !index?.nested) return;
	const wheelTail: TabWheelTail = { direction: 0, lastEvent: 0, until: 0 };
	nav.addEventListener("wheel", (event) => panTabs(nav, event, wheelTail), { passive: false });
	const trigger = sticky.createEl("button", {
		cls: "clickable-icon mica-tab-switcher",
		attr: {
			type: "button",
			"aria-label": "All tabs (" + labels.length + ")",
			"aria-haspopup": "dialog",
			"aria-expanded": "false",
			"data-mica-action": "choose-tab",
		},
	});
	trigger.hidden = buttons.length < 2;
	trigger.createSpan({ cls: "mica-tab-caption", text: "All tabs" });
	trigger.createSpan({ cls: "mica-tab-count", text: String(labels.length) });
	setIcon(trigger.createSpan({ cls: "mica-tab-chevron" }), "chevron-down");
	if (index) {
		const toggle = sticky.createEl("button", {
			cls: "clickable-icon mica-tab-index",
			attr: {
				type: "button",
				"aria-label": "Side index",
				title: "Side index",
				"aria-pressed": "false",
				"data-mica-action": "tab-index",
			},
		});
		toggle.hidden = true;
		setIcon(toggle, "panel-left");
		// One list, one active item. Rotate navigation, scrolling and drag axes
		// together, and keep the reader's choice when a narrow pane falls back.
		const innerPort = group.closest<HTMLElement>(".mica-tab-body, .mica-cell");
		let nested: ReturnType<typeof mountNestedTabIndex> | undefined;
		const layout = (): void => {
			const fits = group.clientWidth >= 35 * (parseFloat(group.win.getComputedStyle(group).fontSize) || 16);
			const side = fits && index.enabled;
			const focused = group.ownerDocument.activeElement;
			if (
				!side &&
				((toggle === focused && !fits) ||
					nested?.branches.some((branch) => branch.contains(focused)) ||
					(focused?.classList.contains("mica-side-disclosure") && nav.contains(focused)))
			) {
				(trigger.hidden ? buttons[active()] : trigger).focus({ preventScroll: true });
			}
			if (side && !nested && index.nested && nav.parentElement) {
				nested = index.nested();
				const onSelect = () => nested?.refresh();
				const block = group.closest(".mica");
				block?.addEventListener("mica-dock-selection", onSelect);
				owner.register(() => block?.removeEventListener("mica-dock-selection", onSelect));
			}
			if (side) nested?.refresh();
			toggle.hidden = !fits;
			toggle.setAttribute("aria-pressed", String(side));
			group.toggleClass("mica-side-index", side);
			const style = side && innerPort ? innerPort.win.getComputedStyle(innerPort) : null;
			const localHeight =
				innerPort && style && /^(auto|scroll|overlay)$/.test(style.overflowY)
					? usableScrollerHeight(innerPort, style) + "px"
					: "";
			const property = "--mica-side-inner-height";
			if (group.style.getPropertyValue(property) !== localHeight) {
				if (localHeight) group.style.setProperty(property, localHeight);
				else group.style.removeProperty(property);
			}
			nav.dataset.axis = side ? "y" : "x";
			// An interleaved hierarchy is a named group, not a tablist with
			// actionable tree links smuggled in as apparent tab children.
			const tree = side && Boolean(nested?.branches.length);
			nav.setAttribute("role", tree ? "group" : "tablist");
			nav.setAttribute("aria-label", tree ? "Side index" : "Tabs");
			if (tree) nav.removeAttribute("aria-orientation");
			else nav.setAttribute("aria-orientation", side ? "vertical" : "horizontal");
			for (const [k, button] of buttons.entries()) {
				if (tree) {
					button.removeAttribute("role");
					button.removeAttribute("aria-selected");
					if (k === active()) button.setAttribute("aria-current", "true");
					else button.removeAttribute("aria-current");
				} else {
					button.setAttribute("role", "tab");
					button.setAttribute("aria-selected", String(k === active()));
					button.removeAttribute("aria-current");
				}
				panels[k].setAttribute("role", tree ? "region" : "tabpanel");
			}
		};
		toggle.addEventListener("pointerdown", (event) => event.stopPropagation());
		toggle.addEventListener("click", (event) => {
			event.stopPropagation();
			index.enabled = !index.enabled;
			index.remember(index.enabled);
			layout();
			revealTabButton(nav, buttons[active()]);
		});
		owner.register(observeWidth(group, layout));
		if (innerPort) owner.register(observeWidth(innerPort, layout));
	}
	const openPicker = mountTabPicker(app, owner);
	owner.register(
		observeWidth(nav, () => {
			// Auto-revealing the selected tab mid-drag would undo a deliberate pan.
			if (!refreshTabDrag(nav)) revealTabButton(nav, buttons[active()]);
		}),
	);
	trigger.addEventListener("pointerdown", (event) => {
		event.preventDefault();
		event.stopPropagation();
	});
	trigger.addEventListener("keydown", (event) => {
		if (event.key === "Enter" || event.key === " ") event.stopPropagation();
	});
	trigger.addEventListener("click", (event) => {
		event.stopPropagation();
		openPicker(trigger, labels, active(), choose);
	});
}
