import { Menu, Scope, setIcon, type App } from "obsidian";
import type { DirectActionPriority } from "./responsiveActions";

export type ActionMenuTrigger = "click" | "hover";

export interface ActionSpec {
	id: string;
	label: string;
	icon?: string;
	checked?: boolean;
	disabled?: boolean;
	danger?: boolean;
	separatorBefore?: boolean;
	/** Lower values remain direct longer as a responsive strip shrinks. */
	directPriority?: DirectActionPriority;
	/** Keep this action in the ellipsis even when space is available. */
	overflowOnly?: boolean;
	/** Never collapse this action into the ellipsis. */
	pinned?: boolean;
	/** Nested actions shown through a second native Menu; the supported API
	 * does not declare MenuItem.setSubmenu. */
	children?: readonly ActionSpec[];
	run: () => void;
}

let triggerMode: ActionMenuTrigger = "click";

export function setActionMenuTrigger(mode: ActionMenuTrigger): void {
	triggerMode = mode;
}

type OpenMenuChildren = (actions: readonly ActionSpec[], event: MouseEvent | KeyboardEvent) => void;

export function populateActionMenu(
	menu: Menu,
	actions: readonly ActionSpec[],
	openChildren: OpenMenuChildren = openChildMenu,
): void {
	let first = true;
	for (const action of actions) {
		if (!first && action.separatorBefore) menu.addSeparator();
		first = false;
		menu.addItem((item) => {
			item.setTitle(action.label);
			if (action.icon) item.setIcon(action.icon);
			if (action.checked !== undefined) item.setChecked(action.checked);
			if (action.disabled) item.setDisabled(true);
			if (action.danger) item.setWarning(true);
			const children = action.children;
			if (children?.length) item.onClick((event) => openChildren(children, event));
			else item.onClick(() => action.run());
		});
	}
}

/** Second-level menu, anchored at whatever opened it. The parent menu has
 * already dismissed itself by the time this runs, so the child owns the screen
 * and Obsidian's outside-click dismissal applies to it normally. */
function openChildMenu(children: readonly ActionSpec[], event: MouseEvent | KeyboardEvent): Menu {
	if (event instanceof MouseEvent && event.detail > 0) {
		const child = new Menu();
		populateActionMenu(child, children);
		child.showAtMouseEvent(event);
		return child;
	}
	return openActionMenuAt(children, event.target as HTMLElement | null);
}

/** Keyboard activations have no useful pointer coordinate. */
export function openActionMenuAt(actions: readonly ActionSpec[], anchor: HTMLElement | null): Menu {
	const menu = new Menu();
	populateActionMenu(menu, actions);
	const rect = anchor?.getBoundingClientRect();
	menu.showAtPosition(rect ? { x: rect.left, y: rect.bottom } : { x: 0, y: 0 });
	return menu;
}

/** Obsidian can load the native key scope after showing the menu.
 * A strip menu is never reopened once dismissed, even if load is still queued. */
class StripMenu extends Menu {
	private dismissed = false;

	override load(): void {
		if (!this.dismissed) return super.load();
	}

	override hide(): this {
		this.dismissed = true;
		return super.hide();
	}
}

/** One menu owner per strip. Direct groups and the ellipsis share dismissal
 * and teardown, but only the ellipsis supports optional hover-open. */
export function mountActionMenu(
	parent: HTMLElement,
	getActions: () => readonly ActionSpec[],
	className = "mica-action-trigger",
	label = "More actions",
	app?: App,
): {
	button: HTMLButtonElement;
	openGroup: (anchor: HTMLButtonElement, actions: readonly ActionSpec[]) => void;
	openContext: (event: MouseEvent, tab: HTMLButtonElement, actions: readonly ActionSpec[]) => void;
	isOpen: () => boolean;
	close: (fallback?: HTMLElement) => void;
	destroy: () => void;
} {
	const button = parent.createEl("button", {
		cls: `clickable-icon ${className}`,
		attr: {
			type: "button",
			"aria-label": label,
			"aria-haspopup": "menu",
			"aria-expanded": "false",
		},
	});
	setIcon(button, "ellipsis-vertical");
	let openTimer = 0;
	let leaveTimer = 0;
	let menu: Menu | null = null;
	let destroyed = false;
	let trigger = button;
	let focusTarget = button;
	let keyWindow: Window | null = null;
	let releaseKeyTimer = 0;
	const menuScope = app ? new Scope() : null;
	const onMenuKeydown = (event: KeyboardEvent): false | void => {
		if (event.key !== "Escape" || !keyWindow) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		close();
		return false;
	};
	menuScope?.register([], "Escape", onMenuKeydown);
	const releaseMenuKeys = (): void => {
		if (!keyWindow) return;
		window.clearTimeout(releaseKeyTimer);
		if (app && menuScope) app.keymap.popScope(menuScope);
		keyWindow.removeEventListener("keydown", onMenuKeydown, true);
		keyWindow = null;
		trigger = button;
		focusTarget = button;
	};

	const closeState = (expected: Menu): void => {
		// A native mobile menu can finish its asynchronous onHide after a new
		// menu has already opened from the same trigger. That stale callback must
		// never clear or release the newer menu's state.
		if (menu !== expected) return;
		menu = null;
		trigger.setAttribute("aria-expanded", "false");
		trigger.removeClass("is-active");
		// Obsidian's native menu removes its own keymap scope during the Escape
		// event. Keep Mica's owner scope through the rest of that dispatch so the
		// same key cannot fall through and close the parent editor/modal.
		releaseKeyTimer = window.setTimeout(releaseMenuKeys, 0);
	};
	const hide = (): void => {
		const current = menu;
		if (!current) return;
		current.hide();
		closeState(current);
	};
	const close = (fallback?: HTMLElement): void => {
		const anchor = focusTarget;
		hide();
		// A resize can pack a direct group away without detaching its button.
		const target = [anchor, fallback, button].find(
			(element) => element?.isConnected && element.getClientRects().length,
		);
		target?.focus({ preventScroll: true });
	};
	const open = (
		anchor: HTMLButtonElement,
		actions: readonly ActionSpec[],
		event?: MouseEvent,
		restoreTo = anchor,
	): void => {
		window.clearTimeout(openTimer);
		window.clearTimeout(leaveTimer);
		if (
			destroyed ||
			!anchor.isConnected ||
			(anchor === button && !restoreTo.getClientRects().length) ||
			!actions.length ||
			(menu && trigger === anchor)
		)
			return;
		hide();
		releaseMenuKeys();
		const current = new StripMenu();
		populateActionMenu(current, actions, (children, selection) => {
			if (menu && menu !== current) return;
			// Native selection can already have hidden the parent. In either case,
			// keep the child on this strip so teardown and Escape own its lifetime.
			hide();
			open(
				anchor,
				children,
				selection.instanceOf(MouseEvent) && selection.detail > 0 ? selection : undefined,
				restoreTo,
			);
		});
		menu = current;
		trigger = anchor;
		focusTarget = restoreTo;
		current.onHide(() => closeState(current));
		keyWindow = anchor.win;
		if (app && menuScope) app.keymap.pushScope(menuScope);
		// The menu can be visible before Obsidian handles its first Escape.
		// Own just dismissal from open; navigation stays with the native menu.
		keyWindow.addEventListener("keydown", onMenuKeydown, true);
		anchor.setAttribute("aria-expanded", "true");
		anchor.addClass("is-active");
		if (event) current.showAtMouseEvent(event);
		else {
			const rect = anchor.getBoundingClientRect();
			current.showAtPosition({ x: anchor === button ? rect.right : rect.left, y: rect.bottom }, anchor.doc);
		}
	};
	const onClick = (event: MouseEvent): void => {
		event.preventDefault();
		event.stopPropagation();
		// Keyboard-generated button clicks have no useful pointer coordinate.
		// Anchor those beside the trigger instead of at the viewport origin.
		open(button, getActions(), event.detail > 0 ? event : undefined);
	};
	const onPointerEnter = (): void => {
		if (menu || triggerMode !== "hover" || !button.win.matchMedia("(hover: hover) and (pointer: fine)").matches)
			return;
		window.clearTimeout(openTimer);
		window.clearTimeout(leaveTimer);
		openTimer = window.setTimeout(() => open(button, getActions()), 260);
	};
	const onPointerLeave = (): void => {
		// Forgive a brief imprecise pointer path without making hover-open sticky.
		// Once the native menu is visible, it owns dismissal and focus behavior.
		leaveTimer = window.setTimeout(() => window.clearTimeout(openTimer), 120);
	};
	button.addEventListener("click", onClick);
	button.addEventListener("pointerenter", onPointerEnter);
	button.addEventListener("pointerleave", onPointerLeave);

	return {
		button,
		openGroup: open,
		openContext: (event, tab, actions) => {
			// The floating dots own the menu lifecycle and visual state, but
			// right-click Escape returns focus to the invoking tab itself.
			hide();
			open(button, actions, event, tab);
		},
		isOpen: () => menu !== null,
		close,
		destroy: () => {
			destroyed = true;
			window.clearTimeout(openTimer);
			window.clearTimeout(leaveTimer);
			hide();
			releaseMenuKeys();
			button.removeEventListener("click", onClick);
			button.removeEventListener("pointerenter", onPointerEnter);
			button.removeEventListener("pointerleave", onPointerLeave);
		},
	};
}
