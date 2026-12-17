import { SuggestModal, setIcon, type App, type Component } from "obsidian";
import { refreshTabDrag } from "./dnd";
import { observeWidth } from "./responsiveActionStrip";

type Choice = number | "next" | "previous";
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
		private readonly labels: readonly string[],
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
				if (index < this.labels.length) this.matches.push(index);
			} else {
				this.labels.forEach((title, index) => {
					if (!query || title.toLowerCase().includes(query)) this.matches.push(index);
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
		el.createSpan({ cls: "mica-tab-title", text: this.labels[choice], attr: { dir: "auto" } });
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

/** A mouse wheel pans in reading order. At either boundary the same gesture
 * belongs to the note. Leave horizontal trackpad gestures and shortcuts native. */
function panTabs(nav: HTMLElement, event: WheelEvent): void {
	if (
		nav.dataset.axis === "y" ||
		!event.cancelable ||
		event.defaultPrevented ||
		!event.deltaY ||
		event.deltaX ||
		event.ctrlKey ||
		event.metaKey ||
		event.altKey ||
		event.shiftKey ||
		nav.scrollWidth <= nav.clientWidth
	)
		return;
	const mode = event.deltaMode;
	const unit =
		mode === WheelEvent.DOM_DELTA_PAGE
			? nav.clientWidth
			: mode === WheelEvent.DOM_DELTA_LINE
				? nav.clientHeight
				: 1;
	const before = nav.scrollLeft;
	const sign = nav.win.getComputedStyle(nav).direction === "rtl" ? -1 : 1;
	nav.scrollLeft += sign * event.deltaY * unit;
	if (nav.scrollLeft !== before) event.preventDefault();
}

interface TabNavigation {
	group: HTMLElement;
	index?: { enabled: boolean; remember: (enabled: boolean) => void };
	nav: HTMLElement;
	sticky: HTMLElement;
	labels: readonly string[];
	active: () => number;
	buttons: readonly HTMLButtonElement[];
	choose: (index: number) => void;
}

export function mountTabNavigation(
	app: App,
	owner: Component,
	{ group, index, nav, sticky, labels, active, buttons, choose }: TabNavigation,
): void {
	if (buttons.length < 2) return;
	nav.addEventListener("wheel", (event) => panTabs(nav, event), { passive: false });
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
	trigger.createSpan({ cls: "mica-tab-caption", text: "All tabs" });
	trigger.createSpan({ cls: "mica-tab-count", text: String(labels.length) });
	setIcon(trigger.createSpan({ cls: "mica-tab-chevron" }), "chevron-down");
	if (index && buttons.length >= 5) {
		const toggle = sticky.createEl("button", {
			cls: "clickable-icon mica-tab-index",
			attr: {
				type: "button",
				"aria-label": "Side index",
				"aria-pressed": "false",
				"data-mica-action": "tab-index",
			},
		});
		toggle.hidden = true;
		setIcon(toggle, "panel-left");
		// One list, one active item. Rotate navigation, scrolling and drag axes
		// together, and keep the reader's choice when a narrow pane falls back.
		const layout = (): void => {
			const fits = group.clientWidth >= 38 * (parseFloat(group.win.getComputedStyle(group).fontSize) || 16);
			const side = fits && index.enabled;
			if (!fits && toggle === group.ownerDocument.activeElement) trigger.focus({ preventScroll: true });
			toggle.hidden = !fits;
			toggle.setAttribute("aria-pressed", String(side));
			group.toggleClass("mica-side-index", side);
			nav.dataset.axis = side ? "y" : "x";
			nav.setAttribute("aria-orientation", side ? "vertical" : "horizontal");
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
	}
	let picker: TabPicker | null = null;
	let disposed = false;
	const stop = observeWidth(nav, () => {
		// Auto-revealing the selected tab mid-drag would undo a deliberate pan.
		if (!refreshTabDrag(nav)) revealTabButton(nav, buttons[active()]);
	});
	owner.register(() => {
		disposed = true;
		stop();
		picker?.close();
	});
	trigger.addEventListener("pointerdown", (event) => {
		event.preventDefault();
		event.stopPropagation();
	});
	trigger.addEventListener("keydown", (event) => {
		if (event.key === "Enter" || event.key === " ") event.stopPropagation();
	});
	trigger.addEventListener("click", (event) => {
		event.stopPropagation();
		if (picker || disposed) return;
		trigger.setAttribute("aria-expanded", "true");
		picker = new TabPicker(app, labels, active(), trigger, (index) => {
			picker = null;
			trigger.setAttribute("aria-expanded", "false");
			if (disposed || !trigger.isConnected) return;
			if (index === undefined) trigger.focus({ preventScroll: true });
			else choose(index);
		});
		picker.open();
	});
}
