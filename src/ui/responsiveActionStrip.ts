import { setIcon, type App } from "obsidian";
import { mountActionMenu, type ActionSpec } from "./actionMenu";
import { packResponsiveActions, type ResponsiveActionCandidate } from "./responsiveActions";

export interface ResponsiveActionStripOptions {
	app: App;
	source: HTMLElement;
	label: string;
	className?: string;
	buttonClass?: string;
	menuClass?: string;
	menuOnly?: boolean;
	preserveFocus?: boolean;
	reservedWidth?: () => number;
	/** The actual capped flex surface, when it is smaller than the source view. */
	surface?: { element: HTMLElement; owner: HTMLElement; limit?: HTMLElement };
}

export interface MountedResponsiveActionStrip {
	element: HTMLElement;
	refresh: () => void;
	openContext: (event: MouseEvent, tab: HTMLButtonElement) => void;
	isOpen: () => boolean;
	close: () => void;
	destroy: () => void;
}

type WidthSubscriber = () => void;

const widthSubscribers = new Map<Element, Set<WidthSubscriber>>();
const mountedLayouts = new Set<WidthSubscriber>();
let sharedObserver: ResizeObserver | null = null;
let sharedStyleObserver: MutationObserver | null = null;
let styleObserverRebuildQueued = false;

function observer(): ResizeObserver {
	sharedObserver ??= new ResizeObserver((entries) => {
		for (const entry of entries) for (const subscriber of widthSubscribers.get(entry.target) ?? []) subscriber();
	});
	return sharedObserver;
}

function styleObserver(): MutationObserver {
	sharedStyleObserver ??= new MutationObserver((entries) => {
		// Only Element keys from widthSubscribers are registered with this observer.
		for (const entry of entries)
			for (const subscriber of widthSubscribers.get(entry.target as Element) ?? []) subscriber();
	});
	return sharedStyleObserver;
}

function rebuildStyleObserver(): void {
	if (styleObserverRebuildQueued) return;
	styleObserverRebuildQueued = true;
	queueMicrotask(() => {
		styleObserverRebuildQueued = false;
		sharedStyleObserver?.disconnect();
		if (!widthSubscribers.size) {
			sharedStyleObserver = null;
			return;
		}
		const current = styleObserver();
		for (const target of widthSubscribers.keys())
			current.observe(target, { attributes: true, attributeFilter: ["style"] });
	});
}

export function observeWidth(target: Element, subscriber: WidthSubscriber): () => void {
	let subscribers = widthSubscribers.get(target);
	if (!subscribers) {
		subscribers = new Set();
		widthSubscribers.set(target, subscribers);
		observer().observe(target);
		styleObserver().observe(target, { attributes: true, attributeFilter: ["style"] });
	}
	subscribers.add(subscriber);
	return () => {
		const current = widthSubscribers.get(target);
		current?.delete(subscriber);
		if (current?.size) return;
		widthSubscribers.delete(target);
		sharedObserver?.unobserve(target);
		rebuildStyleObserver();
		if (!widthSubscribers.size) {
			sharedObserver?.disconnect();
			sharedObserver = null;
		}
	};
}

/** Re-measure every mounted strip after density/theme/tool configuration changes. */
export function invalidateResponsiveActionStrips(): void {
	for (const layout of mountedLayouts) layout();
}

/** Measure the real CSS cap without depending on either the current packed
 * strip width or a duplicated cap/inset. The sizing class never paints. */
function surfaceActionWidth(surface: NonNullable<ResponsiveActionStripOptions["surface"]>, host: HTMLElement): number {
	const { element, limit } = surface;
	const px = (value: string): number => Number.parseFloat(value) || 0;
	element.addClass("mica-measure-action-surface");
	try {
		const css = element.win.getComputedStyle(element);
		const chrome =
			px(css.paddingInlineStart) +
			px(css.paddingInlineEnd) +
			px(css.borderInlineStartWidth) +
			px(css.borderInlineEndWidth);
		const cap = Math.min(element.getBoundingClientRect().width, limit?.getBoundingClientRect().width ?? Infinity);
		const gap = px(css.columnGap);
		let reserved = 0;
		for (const sibling of element.children) {
			if (sibling === host || !sibling.getClientRects().length) continue;
			const style = element.win.getComputedStyle(sibling);
			reserved +=
				sibling.getBoundingClientRect().width + px(style.marginInlineStart) + px(style.marginInlineEnd) + gap;
		}
		return Math.max(0, cap - chrome - reserved);
	} finally {
		element.removeClass("mica-measure-action-surface");
	}
}

/** One width-aware action strip. Packing is O(local actions), and the shared
 * observer is the only resize observer allocated regardless of entity count. */
export function mountResponsiveActionStrip(
	parent: HTMLElement,
	getActions: () => readonly ActionSpec[],
	options: ResponsiveActionStripOptions,
): MountedResponsiveActionStrip {
	const root = parent.createDiv({ cls: `mica-responsive-actions ${options.className ?? ""}`.trim() });
	const directButtons = new Map<string, HTMLButtonElement>();
	let overflowIds = new Set<string>();
	let frame: number | null = null;
	let destroyed = false;
	const measuredWidths = new Map<string, number>();
	let measuredMenuWidth = 0;
	let forceMeasure = true;
	let attachmentRetries = 0;
	let settlePasses = 2;
	const initialActions = [...getActions()];
	const canBeDirect = (action: ActionSpec): boolean =>
		Boolean(action.pinned || (!options.menuOnly && !action.overflowOnly && action.directPriority !== undefined));

	const menu = mountActionMenu(
		root,
		() => getActions().filter((action) => overflowIds.has(action.id)),
		`${options.menuClass ?? options.buttonClass ?? "mica-responsive-action"} mica-responsive-more`,
		options.label,
		options.app,
	);
	menu.button.dataset.micaResponsiveRole = "overflow";
	menu.button.setCssStyles({ display: "none" });
	const initialActionIds = initialActions.map((action) => action.id).join(" ");
	root.dataset.micaActionStrip = initialActionIds;
	menu.button.dataset.micaActions = initialActionIds;
	menu.button.dataset.micaOverflowActions = initialActionIds;

	const ensureButton = (action: ActionSpec): HTMLButtonElement => {
		let button = directButtons.get(action.id);
		if (button) return button;
		button = root.createEl("button", {
			cls: `clickable-icon mica-responsive-action ${options.buttonClass ?? ""}`.trim(),
			attr: { type: "button", "aria-label": action.label, "data-mica-action": action.id },
		});
		root.insertBefore(button, menu.button);
		if (action.icon) setIcon(button, action.icon);
		button.addEventListener("pointerdown", (event) => event.stopPropagation());
		if (options.preserveFocus) button.addEventListener("mousedown", (event) => event.preventDefault());
		button.addEventListener("click", (event) => {
			event.preventDefault();
			event.stopPropagation();
			const current = getActions().find((candidate) => candidate.id === action.id && !candidate.disabled);
			if (!current) return;
			// A grouped action's button opens its options rather than silently
			// performing one of them — the label names the group, not a choice.
			if (current.children?.length) menu.openGroup(button, current.children);
			else current.run();
		});
		if (action.children?.length) {
			button.setAttribute("aria-haspopup", "menu");
			button.setAttribute("aria-expanded", "false");
		}
		directButtons.set(action.id, button);
		return button;
	};

	const paintState = (button: HTMLButtonElement, action: ActionSpec): void => {
		button.setAttribute("aria-label", action.label);
		button.disabled = Boolean(action.disabled);
		button.toggleClass("is-disabled", Boolean(action.disabled));
		button.toggleClass("is-danger", Boolean(action.danger));
		button.toggleClass("is-on", action.checked === true);
		if (action.checked === undefined) button.removeAttribute("aria-pressed");
		else button.setAttribute("aria-pressed", String(action.checked));
	};

	// Establish an immediately usable optimistic layout before the widget is
	// attached. Wide strips start with their direct actions and no ellipsis;
	// menu-only strips start with only their menu. The measured pass can then
	// move actions without a transient missing-controls state.
	overflowIds = new Set(initialActions.filter((action) => !canBeDirect(action)).map((action) => action.id));
	for (const action of initialActions) {
		if (!canBeDirect(action)) continue;
		const button = ensureButton(action);
		paintState(button, action);
		button.setCssStyles({ display: "inline-flex" });
	}
	menu.button.style.display = overflowIds.size ? "inline-flex" : "none";
	menu.button.dataset.micaOverflowActions = [...overflowIds].join(" ");

	const performLayout = (): void => {
		frame = null;
		if (destroyed) return;
		// Widgets are commonly assembled in a detached CodeMirror tree. A first
		// measurement there is zero and used to remain stale until an unrelated
		// resize woke the observer. Retry only across the short attachment window;
		// the observer owns later hidden/visible transitions without a polling loop.
		if ((!root.isConnected || options.source.clientWidth <= 0) && attachmentRetries < 12) {
			attachmentRetries++;
			forceMeasure = true;
			frame = window.requestAnimationFrame(performLayout);
			return;
		}
		attachmentRetries = 0;
		const focused = root.doc.activeElement;
		const focusedButton = focused?.parentElement === root ? focused : null;
		const groupedTrigger = menu.isOpen() ? root.querySelector('button[aria-expanded="true"]') : null;
		const actions = [...getActions()];
		const liveIds = new Set(actions.map((action) => action.id));
		for (const [id, button] of directButtons) {
			if (liveIds.has(id)) continue;
			button.remove();
			directButtons.delete(id);
			measuredWidths.delete(id);
		}
		// New availability can insert an action ahead of existing controls.
		let anchor = menu.button;
		for (let index = actions.length - 1; index >= 0; index--) {
			const action = actions[index];
			if (!canBeDirect(action)) continue;
			if (!directButtons.has(action.id)) forceMeasure = true;
			const button = ensureButton(action);
			paintState(button, action);
			if (button.nextElementSibling !== anchor) root.insertBefore(button, anchor);
			anchor = button;
		}

		const gap = Number.parseFloat(getComputedStyle(root).gap) || 0;
		// A bounded surface can change by one pixel while a previously
		// overflowing candidate is hidden. Never substitute More's width
		// for a hidden button when deciding whether that same button fits.
		if (forceMeasure || options.surface || !measuredMenuWidth) {
			root.addClass("is-measuring");
			for (const button of directButtons.values()) button.setCssStyles({ display: "inline-flex" });
			menu.button.setCssStyles({ display: "inline-flex" });
			measuredMenuWidth = menu.button.getBoundingClientRect().width;
			for (const [id, button] of directButtons) measuredWidths.set(id, button.getBoundingClientRect().width);
		}
		const menuWidth = measuredMenuWidth || 30;
		const candidates: ResponsiveActionCandidate[] = [];
		for (const action of actions) {
			candidates.push({
				id: action.id,
				width: measuredWidths.get(action.id) || menuWidth,
				directPriority: action.directPriority,
				overflowOnly: action.overflowOnly,
				pinned: action.pinned,
			});
		}
		const available = options.surface
			? surfaceActionWidth(options.surface, parent)
			: Math.max(0, options.source.clientWidth - (options.reservedWidth?.() ?? 0));
		const packing = packResponsiveActions(candidates, available, gap, menuWidth, options.menuOnly);
		const directIds = new Set(packing.direct);
		const previousOverflow = overflowIds;
		const previousOrder = [...previousOverflow];
		overflowIds = new Set(packing.overflow);
		for (const [id, button] of directButtons) button.style.display = directIds.has(id) ? "inline-flex" : "none";
		menu.button.style.display = overflowIds.size ? "inline-flex" : "none";
		root.dataset.micaActionStrip = actions.map((action) => action.id).join(" ");
		// Keep the semantic action inventory discoverable for integrations and
		// tests; mountActionMenu still receives overflowIds only, so advertised
		// capability never duplicates a direct command in the opened menu.
		menu.button.dataset.micaActions = root.dataset.micaActionStrip;
		menu.button.dataset.micaOverflowActions = packing.overflow.join(" ");
		root.toggleClass("has-overflow", overflowIds.size > 0);
		root.removeClass("is-measuring");
		// The pinned controls and More themselves may exceed an unusually
		// narrow dock. Keep them reachable on another line rather than clipping.
		options.surface?.element.toggleClass(
			"mica-action-surface-stacked",
			overflowIds.size > 0 && available < menuWidth,
		);
		const overflowChanged =
			previousOverflow.size !== overflowIds.size ||
			packing.overflow.some((id, index) => previousOrder[index] !== id);
		const visibleButton = (element: Element | null | undefined): boolean =>
			Boolean(element?.isConnected && element.getClientRects().length && !element.hasAttribute("disabled"));
		const focusFallback = (): HTMLElement | undefined => {
			if (visibleButton(menu.button)) return menu.button;
			let first: HTMLButtonElement | undefined;
			for (const id of packing.direct) {
				const button = directButtons.get(id);
				if (!button || !visibleButton(button)) continue;
				if (previousOverflow.has(id)) return button;
				first ??= button;
			}
			return (
				first ??
				[...(options.surface?.element.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(visibleButton)
			);
		};
		if (groupedTrigger === menu.button && overflowChanged) menu.close(focusFallback());
		// A direct group's choices are independent of its launcher moving to
		// More. Keep its menu open; Escape still returns to the visible launcher.
		else if (!groupedTrigger && focusedButton && !visibleButton(focusedButton))
			focusFallback()?.focus({ preventScroll: true });
		else if (!groupedTrigger && focusedButton?.instanceOf(HTMLElement) && root.doc.activeElement !== focusedButton)
			focusedButton.focus({ preventScroll: true });
		forceMeasure = false;
		// A second connected pass catches fonts/theme rules that settle after the
		// widget was mounted without waiting for user interaction.
		if (settlePasses > 0) {
			settlePasses--;
			forceMeasure = true;
			frame = window.requestAnimationFrame(performLayout);
		}
	};

	const scheduleLayout = (): void => {
		if (destroyed || frame !== null) return;
		frame = window.requestAnimationFrame(performLayout);
	};
	const refresh = (): void => {
		forceMeasure = true;
		scheduleLayout();
	};
	const stopObserving = observeWidth(options.source, scheduleLayout);
	const surfaceOwner = options.surface?.owner;
	const stopObservingSurface =
		surfaceOwner && surfaceOwner !== options.source ? observeWidth(surfaceOwner, scheduleLayout) : undefined;
	mountedLayouts.add(refresh);
	refresh();

	return {
		element: root,
		refresh,
		openContext: (event, tab) => menu.openContext(event, tab, getActions()),
		isOpen: menu.isOpen,
		close: menu.close,
		destroy: () => {
			if (destroyed) return;
			destroyed = true;
			if (frame !== null) window.cancelAnimationFrame(frame);
			mountedLayouts.delete(refresh);
			stopObserving();
			stopObservingSurface?.();
			options.surface?.element.removeClass("mica-action-surface-stacked");
			menu.destroy();
			root.remove();
		},
	};
}
