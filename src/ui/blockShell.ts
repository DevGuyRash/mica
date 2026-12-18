import { App, Component, Menu, MarkdownRenderer, Notice, setIcon, TFile } from "obsidian";
import { protectLiteralAnglePlaceholders } from "./markdownLiteral";
import type MicaPlugin from "../main";
import { parseBlock, scanBlocksView, serializeCst, type Cst, type MicaNode } from "../wasm/bridge";
import { readObject } from "../storage/sidecar";
import type { Reveal, StructOp } from "../cst/ops";
import {
	combineKindOf,
	combineNeedsMixed,
	makeDraggable,
	regionKind,
	type CombineKind,
	type CombineSpec,
	type CombineTargetElement,
} from "./dnd";
import { draftKey, openLightboxFor, openQuickEdit, type RegionTarget } from "./quickEdit";
import { setMicaIcon } from "../icons/setMicaIcon";
import { openCalloutEditor, openCalloutEditorFor, parseCallout } from "./calloutEditor";
import { openCodeBlockEditor, openCodeBlockEditorFor } from "./codeBlockEditor";
import { parseCodeFence } from "./codeFence";
import { classifySection, convertSection, type SectionKind } from "./sectionFormat";
import {
	dedentNested,
	findNestedSections,
	materializeQuotedSection,
	requoteOnce,
	spliceLines,
	spliceQuotedSection,
	type NestedCallout,
	type NestedCodeBlock,
} from "./nestedCallouts";
import { EditorLightbox } from "./lightbox";
import { VersionsModal } from "./versionsModal";
import { DEFAULT_COPY_OPTIONS, type CopyOptions, type CopyTarget } from "./copyPayload";
import { writeClipboardProjection } from "./clipboard";
import { resolveExactCopySelection, type CopySelectionRef } from "./copySelection";
import { blockNameValidationError, displayBlockName, type BlockNamePresentation } from "../identity/blockLabel";
import { mountActionMenu, populateActionMenu, type ActionSpec } from "./actionMenu";
import { filterSectionActions, type SectionActionPreferenceId } from "./sectionActionPrefs";
import { mountResponsiveActionStrip } from "./responsiveActionStrip";
import { openIconPicker } from "./iconPicker";
import { mountLongBlockObserver, scrollLongBlock, type LongBlockPlacement } from "./longBlockControls";
import type { WorkingCopyProvider } from "./versionsModal";
import { revertBlockToHead, saveBlockVersion } from "./versionActions";
import {
	DEFAULT_DOCK_ACTION_LAYOUT,
	DOCK_ACTION_OPTIONS,
	type DockActionId,
	type DockCopyTargetMode,
} from "./dockConfig";
import type { ScopeLocator } from "./versionScopeCore";
import {
	compactDockTargetLabel,
	copyTargetForScope,
	dockCopyTargetDescription,
	isDockDraftAncestor,
	DockTargetController,
	type DockDraftOverlay,
} from "./dockScope";
import { buildDockRuntimeSource, sourceWithDraft } from "./dockScopeRuntime";
import { DockScopePicker } from "./dockScopePicker";
import {
	mountNestedTabIndex,
	mountTabNavigation,
	mountTabPicker,
	revealTabButton,
	type NestedTabChoice,
	type TabChoice,
} from "./tabNavigation";
import { pinPanel } from "./popoverPosition";

/** The hooks a rendered block uses to mutate itself (Live Preview only). */
export interface EditHooks {
	/** Original document position used only to order ID-less block batches from
	 * bottom to top; every individual batch still re-scans before dispatch. */
	order: number;
	/** True only when the live document accepted and dispatched the op. */
	apply: (op: StructOp) => boolean;
	/** Apply a batch against one fresh CST and dispatch once. A rejected member
	 * rejects the whole batch, which keeps multi-editor Save all-or-nothing. */
	applyMany: (ops: readonly StructOp[]) => boolean;
	/** Replace the whole block content (undo toasts, whole-block edits). */
	replaceAll: (expected: string, content: string) => boolean;
	/** Write / remove a fence-header attribute (name, accent, density, …). */
	setAttr: (key: string, value: string | null) => void;
}

/** Everything the footer needs to show version state and open history. */
export interface ChipInfo {
	plugin: MicaPlugin;
	file: TFile;
	blockId: string;
	content: string;
	workingCopy?: WorkingCopyProvider;
	recordDocuments?: (before: string, after: string, blockIds: readonly string[]) => void;
	acknowledgeExactState?: (document: string, blockIds: readonly string[], state: "done" | "undone") => boolean;
}

/**
 * UI state that survives the widget being rebuilt after every edit: active tab
 * per group, a one-shot focus target, the in-progress editor draft, and the
 * collapsed flag. Keyed by block id on the plugin, so it also survives
 * reading ⇄ editing mode flips.
 */
export interface BlockUi {
	active: Map<string, number>;
	/** View-only layout preference, keyed like active tabs; never serialized to the note. */
	sideIndexes?: Set<string>;
	sideIndexDisclosure?: { source: string; overrides: Map<string, boolean> };
	reveal: Reveal | null;
	draft: {
		key: string;
		text: string;
		expected: string;
		path?: number[];
		start?: number;
		end?: number;
	} | null;
	/** Session-only exact locator selected from the traveling dock. */
	dockPinnedScope?: ScopeLocator;
	/** Provisional tab-title edit; survives a CodeMirror widget replacement
	 * without touching source or dirty state. */
	tabRename?: {
		path: string;
		index: number;
		display: string;
		value: string;
	};
	collapsed: boolean;
	/** Keep the appearance popover open across attribute-driven widget rebuilds. */
	appearanceOpen: boolean;
	/** Current popover cleanup, including document listeners, across widget replacement. */
	appearanceCleanup?: (endSession?: boolean) => void;
	appearanceFocus?: string;
	/** Folded sections/groups (keys: `r:<path>:<start>` and `n:<path>`). */
	folded: Set<string>;
	/** Persist the fold set (folds survive restarts). Set by the host. */
	persistFolds?: () => void;
}

export interface RenderCtx {
	renderedSource?: string;
	navigationTabs?: readonly DockTabChoice[];
	nestedTabsByGroup?: ReadonlyMap<string, readonly DockTabChoice[]>;
	app: App;
	sourcePath: string;
	component: Component;
	editable?: EditHooks;
	chip?: ChipInfo;
	/** Live Preview only: grow the inline editor with content (default true). */
	editorAutosize?: boolean;
	ui?: BlockUi;
	/** Fence-header attrs (name, accent, density, tabstyle, radius, …). */
	blockAttrs?: Record<string, string>;
	/** Presentation-only fallback for a missing `name=` fence attribute. */
	blockNamePresentation?: BlockNamePresentation;
	/** Header visibility: hover (default) / always / never. */
	headerMode?: "hover" | "always" | "never";
	/** Read the current clipboard preferences when a copy button is pressed. */
	copyOptions?: () => CopyOptions;
	/** Secondary rendered-entity actions either promote when they fit or remain menu-only. */
	entityActionLayout?: "responsive" | "menu-only";
	/** Tabs stay menu-only; this controls whether their visual trigger appears on hover/focus. */
	showTabActionMenuOnHover?: boolean;
	/** Reachability treatment for exceptionally tall rendered blocks. */
	longBlockControls?: "contextual" | "jumps-only" | "off";
	dockCopyTargetMode?: DockCopyTargetMode;
	dockActionLayout?: readonly DockActionId[];
	/** Hidden only from semantic section chrome; block, tab, grid, cell, and editor actions are unaffected. */
	hiddenSectionActions?: ReadonlySet<SectionActionPreferenceId>;
	/** The block's current content — captured before destructive ops for Undo. */
	preImage?: () => string;
	/** Session-only, stable-id edit history owned by the containing editor. */
	editHistory?: {
		canUndo: () => boolean;
		canRedo: () => boolean;
		undo: () => boolean;
		redo: () => boolean;
	};
	/** Mark widget-chrome pointer focus as ineligible to reveal raw source. */
	suppressSourceReveal?: () => void;
	/** Internal: repaint one region back to view mode after a cancel. */
	repaintRegion?: (region: HTMLElement, target: RegionTarget) => void;
	/** Internal: refresh cell chrome after an inline editor enters or leaves. */
	syncCellEditorState?: (region: HTMLElement) => void;
	/** Internal: repaint the whole block without a doc change (folds). */
	rerenderBlock?: () => void;
	/** Internal: the block's root children — ancestry checks for unified
	 * gap menus ("Below the tabs group…"). Set by renderCst. */
	rootNodes?: MicaNode[];
	/** Internal owner/pass split: repainting unloads every observer/listener
	 * registered by the previous render before installing the next pass. */
	renderPassOwner?: Component;
	renderPass?: { current: Component };
	/** Read-only history inspection: structural scopes remain navigable while
	 * edit/copy/fold/drag chrome and external navigation stay suppressed. */
	inspection?: {
		selectedKey?: string;
		selectedKeys?: readonly string[];
		onSelect: (key: string, modifiers: { toggle: boolean; range: boolean; additive: boolean }) => void;
	};
	/** Internal per-render indexes. */
	combineTargets?: CombineTargetElement[];
	combineNeighbors?: WeakMap<CombineTargetElement, { previous?: CombineSpec; next?: CombineSpec; index: number }>;
	/** Visible combinable regions in document order, rebuilt with the index.
	 * Menu construction reads this instead of rescanning the document. */
	combineOrder?: CombineSpec[];
	rebuildCombineIndex?: () => void;
	buildingCombineIndex?: boolean;
	inspectionFocusableKeys?: Set<string>;
	openMenus?: Set<Menu>;
}

type Container = Extract<MicaNode, { kind: "container" }>;
type Leaf = Extract<MicaNode, { kind: "leaf" }>;

let closeActiveNavigator: (() => void) | null = null;

/**
 * A square icon button (Lucide via setIcon) with an accessible label.
 * Carries Obsidian's `clickable-icon` class so themes apply their icon-button
 * treatment (and skip their heavy text-button skin) — never fight the theme.
 */
function iconButton(parent: HTMLElement, cls: string, icon: string, label: string): HTMLButtonElement {
	const b = parent.createEl("button", {
		cls: `clickable-icon ${cls}`,
		attr: { type: "button", "aria-label": label },
	});
	setIcon(b, icon);
	return b;
}

interface CopyControl {
	kind: "block" | "tabs" | "tab" | "grid" | "cell" | "text" | "callout" | "code" | "nested-callout" | "nested-code";
	label: string;
	notice: string;
	path?: readonly number[];
	target: CopyTarget | (() => CopyTarget | null);
	selection?: CopySelectionRef;
}

function copyTarget(ctx: RenderCtx, control: CopyControl): void {
	const target = typeof control.target === "function" ? control.target() : control.target;
	if (!target) {
		new Notice("Mica: this item changed before it could be copied. Open its menu and try again.");
		return;
	}
	writeClipboardProjection(target, ctx.copyOptions?.() ?? DEFAULT_COPY_OPTIONS, control.notice);
}

function copyAction(ctx: RenderCtx, control: CopyControl, separatorBefore = false): ActionSpec {
	return {
		id: `copy-${control.kind}`,
		label: control.label,
		icon: "copy",
		separatorBefore,
		directPriority: 0,
		run: () => copyTarget(ctx, control),
	};
}

/** One whole-block selection contract shared by the header action and the
 * traveling dock. Live Preview reparses the current in-memory body at click
 * time; Reading View uses the immutable CST it rendered. */
function blockCopyControl(cst: Cst, ctx: RenderCtx): CopyControl {
	return {
		kind: "block",
		label: "Copy block contents",
		notice: "Block copied.",
		target: () => {
			const current = ctx.preImage?.();
			if (current === undefined) return { nodes: cst.children };
			try {
				return { nodes: parseBlock(current).children };
			} catch {
				return null;
			}
		},
	};
}

function presentEntityActions(actions: readonly ActionSpec[]): ActionSpec[] {
	return actions.map((action) => {
		if (action.directPriority !== undefined || action.overflowOnly || action.pinned) return action;
		const id = action.id;
		if (!action.icon) return { ...action, overflowOnly: true };
		if (["edit", "edit-source", "lightbox", "fields", "rename"].includes(id))
			return { ...action, directPriority: 1 };
		if (["collapse", "fold", "icon", "duplicate"].includes(id)) return { ...action, directPriority: 2 };
		if (id === "delete" || id === "clear") return { ...action, directPriority: 4 };
		return { ...action, directPriority: 3 };
	});
}

function entityWidthSource(parent: HTMLElement): HTMLElement {
	if (parent.hasClass("mica-tab-chip") || parent.hasClass("mica-fold-bar")) return parent;
	return parent.parentElement ?? parent;
}

function entityMenu(
	parent: HTMLElement,
	ctx: RenderCtx,
	actions: () => readonly ActionSpec[],
	label: string,
	cls = "mica-minitool",
	options?: { menuOnly?: boolean; className?: string },
) {
	if (ctx.inspection) return undefined;
	const presented = () => presentEntityActions(actions());
	const source = entityWidthSource(parent);
	const pinnedSiblings = Array.from(parent.children).filter(
		(child): child is HTMLElement =>
			child.instanceOf(HTMLElement) &&
			!child.hasClass("mica-footer-spacer") &&
			!child.hasClass("mica-nav-spacer"),
	);
	// Reserve both strips’ paddings and the gap before the fixed group tools.
	const gutter = parent.hasClass("mica-tab-nav-sticky") || parent.hasClass("mica-region-tools") ? 24 : 8;
	const tabBudget = parent.hasClass("mica-tab-chip") ? Math.max(0, parent.clientWidth - 48) : null;
	const mounted = mountResponsiveActionStrip(parent, presented, {
		app: ctx.app,
		source,
		label,
		className: `mica-entity-strip ${options?.className ?? ""}`.trim(),
		buttonClass: cls,
		menuClass: `${cls} mica-entity-menu`,
		menuOnly: options?.menuOnly ?? ctx.entityActionLayout === "menu-only",
		reservedWidth: () =>
			tabBudget === null
				? pinnedSiblings.reduce((width, element) => width + element.offsetWidth, gutter)
				: Math.max(0, source.clientWidth - tabBudget),
	});
	ctx.component.register(mounted.destroy);
	return mounted;
}

function ownMenu(ctx: RenderCtx, menu: Menu): Menu {
	ctx.openMenus?.add(menu);
	menu.onHide(() => ctx.openMenus?.delete(menu));
	return menu;
}

const pathKey = (path: readonly number[]): string => path.join(",");
const samePath = (a: number[], b: number[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
const prefixOf = (parent: number[], child: number[]): boolean =>
	child.length === parent.length + 1 && parent.every((x, i) => x === child[i]);

/** A tab occupies two elements — its chip and its panel — under one scope key.
 * Both take the selected outline, but only one may carry the ordinal badge, or
 * a single selection appears to be two. */
function markInspectable(el: HTMLElement, ctx: RenderCtx, key: string, ordinalBadge = true): void {
	el.dataset.micaDockScope = key;
	if (!ctx.inspection) return;
	el.dataset.micaInspectKey = key;
	const selectedKeys = ctx.inspection.selectedKeys ?? [ctx.inspection.selectedKey ?? "block:"];
	const selectedIndex = selectedKeys.indexOf(key);
	const selected = selectedIndex >= 0;
	el.toggleClass("is-inspect-selected", selected);
	if (selected) {
		el.setAttribute("aria-selected", "true");
		if (ordinalBadge) el.dataset.micaInspectOrder = String(selectedIndex + 1);
		else delete el.dataset.micaInspectOrder;
	} else {
		el.setAttribute("aria-selected", "false");
		delete el.dataset.micaInspectOrder;
	}
	if (!el.hasClass("mica-tab-chip") && !ctx.inspectionFocusableKeys?.has(key)) {
		ctx.inspectionFocusableKeys?.add(key);
		el.tabIndex = 0;
		el.setAttribute("role", "treeitem");
		el.setAttribute("aria-label", `Selectable ${key.split(":", 1)[0] || "block"} scope`);
	}
}

/**
 * A tab chip is the only way to reach the elements inside its panel, so an
 * unmodified activation navigates and leaves the selection alone.
 *
 * Selecting through it would make cross-tab selection impossible: reaching the
 * second tab would discard whatever was picked in the first. The tab itself
 * stays selectable by modifier-activation, by clicking its panel, and from its
 * actions menu.
 */
function navigatesOnly(
	scope: HTMLElement,
	event: Pick<MouseEvent | KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey">,
): boolean {
	return scope.hasClass("mica-tab-chip") && !(event.ctrlKey || event.metaKey || event.shiftKey);
}

function selectInspectionScope(
	scope: HTMLElement,
	ctx: RenderCtx,
	event: Pick<MouseEvent | KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey">,
): void {
	ctx.inspection?.onSelect(scope.dataset.micaInspectKey ?? "block:", {
		toggle: event.ctrlKey || event.metaKey,
		range: event.shiftKey,
		additive: event.shiftKey && (event.ctrlKey || event.metaKey),
	});
}

/** `"A {icon=rocket}"` → `["A", "icon=rocket"]`. */
export function splitTitleAttrs(title: string): [string, string] {
	const t = title.trimEnd();
	if (t.endsWith("}")) {
		const open = t.lastIndexOf("{");
		if (open >= 0) return [t.slice(0, open).trim(), t.slice(open + 1, -1).trim()];
	}
	return [t.trim(), ""];
}

function titleAttr(title: string, key: string): string | null {
	const [, attrs] = splitTitleAttrs(title);
	for (const tok of attrs.split(/\s+/)) {
		const eq = tok.indexOf("=");
		if (eq > 0 && tok.slice(0, eq) === key) return tok.slice(eq + 1);
	}
	return null;
}

/** Consume a one-shot region-edit reveal if it targets `path`. */
function takeRegionReveal(ctx: RenderCtx, path: number[]): boolean {
	const r = ctx.ui?.reveal;
	if (r && r.kind === "region-edit" && samePath(r.path, path)) {
		ctx.ui!.reveal = null;
		return true;
	}
	return false;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/** Mirror descendant hover state on pointer boundaries, never per pointermove. */
function mountNestedHoverState(root: HTMLElement, component: Component): () => void {
	const classNames = [
		"has-nested-hover",
		"has-nested-callout-hover",
		"has-nested-layout-hover",
		"has-deep-grid-hover",
		"has-nested-grid-pointer",
	] as const;
	const active = new Map<string, Set<HTMLElement>>();
	const update = (target: Node | null): void => {
		const next = new Map<string, Set<HTMLElement>>();
		for (const name of classNames) next.set(name, new Set());
		let element = target?.instanceOf(HTMLElement) ? target : (target?.parentElement ?? null);
		if (element && !root.contains(element)) element = null;
		let nested = false;
		let callout = false;
		let layout = false;
		let grids = 0;
		while (element) {
			if (nested && element.hasClass("mica-region")) next.get("has-nested-hover")?.add(element);
			if (callout && element.hasClass("mica-nested-callout")) next.get("has-nested-callout-hover")?.add(element);
			if (layout && element.hasClass("mica-cell")) next.get("has-nested-layout-hover")?.add(element);
			if (element.hasClass("mica-grid-wrap")) {
				if (grids >= 2) next.get("has-deep-grid-hover")?.add(element);
				if (grids >= 1) next.get("has-nested-grid-pointer")?.add(element);
				grids++;
				layout = true;
			}
			if (element.hasClass("mica-tabs")) layout = true;
			if (element.hasClass("mica-nested-callout")) {
				nested = true;
				callout = true;
			}
			if (element.hasClass("mica-nested-code")) nested = true;
			if (element === root) break;
			element = element.parentElement;
		}
		for (const name of classNames) {
			const previous = active.get(name);
			const current = next.get(name);
			if (!current) continue;
			for (const element of previous ?? []) if (!current.has(element)) element.removeClass(name);
			for (const element of current) if (!previous?.has(element)) element.addClass(name);
			active.set(name, current);
		}
	};
	const refresh = (): void => {
		const hovered = root.querySelectorAll<HTMLElement>(":hover");
		update(hovered.item(hovered.length - 1) ?? (root.matches(":hover") ? root : null));
	};
	component.registerDomEvent(root, "pointerover", (event) => update(event.targetNode), true);
	component.registerDomEvent(
		root,
		"pointerout",
		(event) => {
			const related = event.relatedTarget;
			update(related && "nodeType" in related ? (related as Node) : null);
		},
		true,
	);
	component.registerDomEvent(root, "pointerleave", () => update(null));
	const ownerWindow = root.win;
	let frame: number | null = ownerWindow.requestAnimationFrame(() => {
		frame = null;
		refresh();
	});
	component.register(() => {
		if (frame !== null) ownerWindow.cancelAnimationFrame(frame);
		update(null);
	});
	return refresh;
}

/** Editor transitions are rare; refresh every containing cell, including nested cells. */
function syncCellEditorState(region: HTMLElement): void {
	for (let ancestor = region.parentElement; ancestor; ancestor = ancestor.parentElement) {
		if (ancestor.hasClass("mica-cell"))
			ancestor.toggleClass("has-region-editor", Boolean(ancestor.querySelector(".mica-region.is-editing")));
	}
}

/** Render a parsed block into `el`. Shared by reading view and Live Preview. */
export function renderCst(cst: Cst, el: HTMLElement, ctx: RenderCtx): void {
	if (!ctx.renderPassOwner) {
		const pass = new Component();
		ctx.component.addChild(pass);
		// The navigator can retain an earlier context between reveals. Every
		// pass uses the same slot so that context still unloads the active pass.
		const renderPass = ctx.renderPass ?? { current: pass };
		renderPass.current = pass;
		renderCst(cst, el, { ...ctx, component: pass, renderPassOwner: ctx.component, renderPass });
		return;
	}
	el.addClass("mica");
	const refreshNestedHover = mountNestedHoverState(el, ctx.component);
	ctx.syncCellEditorState = syncCellEditorState;
	ctx.openMenus = new Set();
	ctx.component.register(() => {
		for (const menu of ctx.openMenus ?? []) menu.hide();
		ctx.openMenus?.clear();
	});
	el.setAttribute("data-mica-mode", ctx.editable ? "edit" : "read");
	if (ctx.inspection) {
		ctx.inspectionFocusableKeys = new Set();
		el.addClass("mica-inspection-render");
		el.setAttribute("role", "tree");
		el.setAttribute("aria-multiselectable", "true");
		markInspectable(el, ctx, "block:");
		let hovered: HTMLElement | null = null;
		el.addEventListener("pointerover", (event) => {
			const next = (event.target as HTMLElement).closest<HTMLElement>("[data-mica-inspect-key]");
			if (!next || !el.contains(next) || next === hovered) return;
			hovered?.removeClass("is-inspect-hover");
			hovered = next;
			hovered.addClass("is-inspect-hover");
		});
		el.addEventListener("pointerleave", () => {
			hovered?.removeClass("is-inspect-hover");
			hovered = null;
		});
		el.addEventListener("click", (event) => {
			const target = event.target as HTMLElement;
			if (target.closest("a, .internal-link")) {
				event.preventDefault();
				event.stopPropagation();
				return;
			}
			const scope = target.closest<HTMLElement>("[data-mica-inspect-key]");
			if (!scope || !el.contains(scope)) return;
			if (navigatesOnly(scope, event)) return;
			selectInspectionScope(scope, ctx, event);
		});
		el.addEventListener("keydown", (event) => {
			const target = event.target as HTMLElement;
			const scope = target.closest<HTMLElement>("[data-mica-inspect-key]");
			if (!scope || !el.contains(scope)) return;
			if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
				const items = Array.from(el.querySelectorAll<HTMLElement>('[data-mica-inspect-key][tabindex="0"]'));
				const current = items.indexOf(scope);
				const next =
					event.key === "Home"
						? items[0]
						: event.key === "End"
							? items.at(-1)
							: items[
									Math.max(
										0,
										Math.min(items.length - 1, current + (event.key === "ArrowUp" ? -1 : 1)),
									)
								];
				if (!next) return;
				event.preventDefault();
				next.focus();
				if (event.shiftKey) selectInspectionScope(next, ctx, event);
				return;
			}
			if (event.key !== "Enter" && event.key !== " ") return;
			if (navigatesOnly(scope, event)) return;
			event.preventDefault();
			selectInspectionScope(scope, ctx, event);
		});
		const suppressLinks = (): void => {
			for (const link of el.querySelectorAll<HTMLElement>("a, .internal-link")) {
				link.tabIndex = -1;
				link.setAttribute("aria-disabled", "true");
			}
		};
		const observer = new MutationObserver(suppressLinks);
		observer.observe(el, { childList: true, subtree: true });
		ctx.component.register(() => observer.disconnect());
		suppressLinks();
	}
	applyBlockAttrs(el, ctx.blockAttrs ?? {});

	// A repaint closure so collapse and cancels can redraw without a doc change.
	ctx.repaintRegion = (region, target) => {
		paintRegionView(region, ctx, target);
		refreshNestedHover();
	};
	ctx.rerenderBlock = () => rerender(cst, el, ctx);
	ctx.rootNodes = cst.children;

	// Keep widget-internal pointer events away from CodeMirror: a click inside
	// the block must never move the note's caret (that is what caused the
	// "everything flips to raw source" surprise). BUBBLE phase, so the block's
	// own controls (drag grips, chips, editors) still receive their events —
	// stopping here only prevents the event from reaching CodeMirror above.
	// Attached once — collapse/appearance repaints reuse the same root element.
	if (ctx.editable && !el.hasAttribute("data-mica-guarded")) {
		el.setAttribute("data-mica-guarded", "1");
		for (const type of ["pointerdown", "mousedown", "click"] as const) {
			el.addEventListener(type, (e) => {
				const t = e.target as HTMLElement;
				if (t.closest("a, .internal-link")) return;
				// Our stopPropagation starves Obsidian's document-level
				// menu-close listener: menus opened from the widget would
				// linger (and stack) until Esc. Close them ourselves. The
				// synthetic events skip "pointerdown" so the click-outside
				// editor handler (pointerdown-only) never miscounts a
				// widget-internal click as outside.
				if (type === "pointerdown" && document.querySelector("body > .menu")) {
					for (const evt of ["mousedown", "click"] as const) {
						document.body.dispatchEvent(new MouseEvent(evt, { bubbles: true }));
					}
				}
				e.stopPropagation();
				// A TRUSTED mousedown on text-less chrome (empty regions, cell
				// padding, bars, strips) lets the browser place the native
				// caret at the nearest EDITABLE position — which is outside
				// this contenteditable=false widget, i.e. in the outer
				// document INSIDE the block's range: the block then flips to
				// raw source. stopPropagation cannot stop a native default
				// action — only preventDefault can. Allow the default only
				// where it means something: rendered prose (text selection)
				// and real inputs/editors (focus).
				const markdownSurface = t.closest<HTMLElement>(".mica-md");
				const renderedProse = Boolean(
					markdownSurface?.textContent?.trim() && !markdownSurface.querySelector(".mica-ghost"),
				);
				const focusableEditor = Boolean(t.closest('input, textarea, [contenteditable="true"], .mica-mdeditor'));
				if ((type === "mousedown" || type === "pointerdown") && !renderedProse && !focusableEditor) {
					ctx.suppressSourceReveal?.();
					e.preventDefault();
					// Belt AND suspenders: some trusted-input paths (WebDriver
					// focus steps, browser quirks) plant the caret in chrome
					// regardless. A later DOM mutation would relocate it and
					// CodeMirror would sync it as an in-block cursor. Evict it.
					queueMicrotask(() => {
						const s = window.getSelection();
						if (s?.anchorNode && el.contains(s.anchorNode)) s.removeAllRanges();
					});
				}
			});
		}
	}

	const header = renderHeader(cst, el, ctx);
	if (ctx.ui?.collapsed) {
		el.addClass("is-collapsed");
		if (ctx.chip) renderFooter(el, ctx, ctx.chip);
		return;
	}

	ctx.navigationTabs = ctx.ui && !ctx.inspection ? [...dockTabChoices(cst)] : undefined;
	ctx.nestedTabsByGroup = indexNestedDockTabs(ctx.navigationTabs ?? []);
	const body = el.createDiv({ cls: "mica-block-body" });
	ctx.combineTargets = [];
	ctx.combineNeighbors = new WeakMap();
	ctx.rebuildCombineIndex = () => {
		const visible = (ctx.combineTargets ?? []).filter(
			(target) => !target.closest(".mica-tab-panel:not(.is-active), .mica.is-collapsed"),
		);
		const neighbors = new WeakMap<
			CombineTargetElement,
			{ previous?: CombineSpec; next?: CombineSpec; index: number }
		>();
		const order: CombineSpec[] = [];
		for (let index = 0; index < visible.length; index++) {
			neighbors.set(visible[index], {
				previous: visible[index - 1]?.micaCombine,
				next: visible[index + 1]?.micaCombine,
				index,
			});
			const spec = visible[index].micaCombine;
			if (spec) order.push(spec);
		}
		ctx.combineNeighbors = neighbors;
		ctx.combineOrder = order;
	};
	markGroupContainer(body, [], cst.children.length);
	const rootInsert = !cst.children.some((c) => c.kind === "container");
	const autoOpen = takeRegionReveal(ctx, []);
	ctx.buildingCombineIndex = true;
	renderNodes(cst.children, body, ctx, [], { insert: rootInsert, autoOpen });
	ctx.buildingCombineIndex = false;
	ctx.rebuildCombineIndex();
	if (ctx.chip || (!ctx.inspection && ctx.ui)) {
		const footer = renderFooter(el, ctx, ctx.chip);
		if (!ctx.inspection) mountLongBlockStatus(cst, el, header, footer, ctx);
	}
}

/** Per-block appearance: fence attrs → local CSS vars / data attributes. */
function applyBlockAttrs(el: HTMLElement, attrs: Record<string, string>): void {
	el.style.removeProperty("--mica-accent");
	el.style.removeProperty("--mica-radius");
	el.removeAttribute("data-mica-density");
	el.removeAttribute("data-mica-tabstyle");
	el.removeAttribute("data-mica-outline");
	if (attrs["accent"]) el.style.setProperty("--mica-accent", attrs["accent"]);
	if (attrs["radius"]) el.style.setProperty("--mica-radius", `${Number(attrs["radius"]) || 0}px`);
	if (attrs["density"]) el.setAttribute("data-mica-density", attrs["density"]);
	if (attrs["tabstyle"]) el.setAttribute("data-mica-tabstyle", attrs["tabstyle"]);
	// Structural outlines: absent attr = follow the global setting (body class).
	if (attrs["outline"]) el.setAttribute("data-mica-outline", attrs["outline"]);
	el.setAttribute("data-mica-wrap", attrs["wrap"] === "off" ? "off" : "on");
}

function markGroupContainer(el: HTMLElement, path: number[], len: number): void {
	el.setAttribute("data-mica-container", "group");
	el.setAttribute("data-path", path.join("."));
	el.setAttribute("data-len", String(len));
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

function renderHeader(cst: Cst, el: HTMLElement, ctx: RenderCtx): HTMLElement | null {
	const mode = ctx.headerMode ?? "hover";
	if (mode === "never" && !ctx.ui?.collapsed) return null;
	const head = el.createDiv({ cls: `mica-head ${mode === "always" || ctx.ui?.collapsed ? "is-pinned" : ""}` });

	// Name (click to rename in LP).
	const name = ctx.blockAttrs?.["name"] ?? "";
	const presentation = ctx.blockNamePresentation ?? { noteBasename: "", unnamedOrdinal: 1 };
	const fallbackName = displayBlockName(null, presentation);
	const displayName = displayBlockName(name, presentation);
	const nameBtn = head.createEl("button", {
		cls: `clickable-icon mica-head-name ${name.trim() ? "" : "is-unnamed"}`,
		attr: { type: "button", "aria-label": ctx.editable ? "Rename block" : "Block name", title: displayName },
	});
	nameBtn.createSpan({ cls: "mica-head-caption", text: displayName });
	nameBtn.disabled = !ctx.editable;
	if (ctx.editable) {
		nameBtn.addEventListener("click", () => {
			const input = head.createEl("input", {
				cls: "mica-rename",
				attr: { type: "text", placeholder: fallbackName },
			});
			head.insertBefore(input, nameBtn);
			nameBtn.setCssStyles({ display: "none" });
			input.value = name;
			input.focus();
			input.select();
			let done = false;
			const commit = (): void => {
				if (done) return;
				const error = blockNameValidationError(input.value);
				if (error) {
					input.setCustomValidity(error);
					input.reportValidity();
					new Notice(`Mica: ${error}`);
					return;
				}
				input.setCustomValidity("");
				done = true;
				const v = input.value.trim();
				if (v !== name) ctx.editable?.setAttr("name", v || null);
				else {
					input.remove();
					nameBtn.setCssStyles({ display: "" });
				}
			};
			input.addEventListener("input", () => input.setCustomValidity(""));
			input.addEventListener("keydown", (e) => {
				if (e.key === "Enter") commit();
				else if (e.key === "Escape") {
					done = true;
					input.remove();
					nameBtn.setCssStyles({ display: "" });
				}
			});
			input.addEventListener("blur", commit);
		});
	}
	// The fold control is anchored immediately after the stable block name.
	// Content height, scrollbars, summaries, and responsive actions can change
	// across the fold, but none of them can move this slot under the pointer.
	if (ctx.ui) {
		const collapse = iconButton(
			head,
			"mica-head-btn mica-collapse-anchor",
			ctx.ui.collapsed ? "chevron-right" : "chevron-down",
			ctx.ui.collapsed ? "Expand block" : "Collapse block",
		);
		collapse.addEventListener("click", () => {
			ctx.ui!.collapsed = !ctx.ui!.collapsed;
			rerender(cst, el, ctx);
		});
	}

	if (ctx.ui?.collapsed) {
		const tabs = countTabs(cst.children);
		head.createSpan({ cls: "mica-head-summary", text: tabs ? `${tabs} tab${tabs === 1 ? "" : "s"}` : "collapsed" });
	}

	head.createDiv({ cls: "mica-footer-spacer" });
	head.createDiv({ cls: "mica-long-head-slot" });
	// Mode glyph: can this block be edited right here?
	const modeIco = head.createSpan({
		cls: "mica-head-mode",
		attr: { "aria-label": ctx.editable ? "Editable (Live Preview)" : "Read-only view" },
	});
	setIcon(modeIco, ctx.editable ? "pencil" : "book-open");
	modeIco.createSpan({ cls: "mica-head-mode-label", text: ctx.editable ? "Live Preview" : "Reading" });

	entityMenu(
		head,
		ctx,
		() => {
			const actions: ActionSpec[] = [];
			if (ctx.editable) {
				const wrapped = (ctx.blockAttrs?.["wrap"] ?? "on") !== "off";
				actions.push(
					{
						id: "wrap",
						label: wrapped ? "Wrap long lines" : "Scroll long lines",
						icon: wrapped ? "wrap-text" : "arrow-right-from-line",
						checked: wrapped,
						run: () => ctx.editable?.setAttr("wrap", wrapped ? "off" : null),
					},
					{
						id: "edit-source",
						label: "Edit block source",
						icon: "file-code",
						run: () => {
							new EditorLightbox({
								app: ctx.app,
								title: ctx.blockAttrs?.["name"]
									? `Edit “${ctx.blockAttrs["name"]}”`
									: "Edit block source",
								initial: serializeCst(cst),
								sourcePath: ctx.sourcePath,
								onSave: (value) => {
									if (!ctx.editable?.replaceAll(serializeCst(cst), value)) {
										new Notice(
											"Mica: the block changed while the editor was open. Your edit was not applied.",
										);
										return false;
									}
									return true;
								},
							}).open();
						},
					},
					{
						id: "appearance",
						label: "Block appearance…",
						icon: "palette",
						run: () => openAppearance(el, ctx),
					},
				);
			}
			actions.push(copyAction(ctx, blockCopyControl(cst, ctx), Boolean(actions.length)), {
				id: "navigator",
				label: "Block navigator",
				icon: "list-tree",
				run: () => openNavigator(cst, el, ctx),
			});
			if (ctx.chip) {
				const chip = ctx.chip;
				if (!chip.plugin.settings.showVersionChip)
					actions.push({
						id: "history",
						label: "Version history…",
						icon: "history",
						run: () => new VersionsModal(chip.plugin, chip.file, chip.blockId).open(),
					});
			}
			return actions;
		},
		"Block actions",
		"mica-head-btn",
	);
	if (ctx.ui?.appearanceOpen) {
		const ownerWindow = el.win;
		let frame: number | null = null;
		let attempts = 0;
		const resume = (): void => {
			frame = null;
			if (!ctx.ui?.appearanceOpen) return;
			// Obsidian may hold a freshly rebuilt CodeMirror widget off-DOM for
			// several frames while it reconciles decorations. Keep the session
			// alive for a bounded two-second window instead of briefly flashing
			// the controls back much later—or losing them under load.
			if (!el.isConnected && attempts < 120) {
				attempts++;
				frame = ownerWindow.requestAnimationFrame(resume);
				return;
			}
			if (el.isConnected && !el.querySelector(".mica-appearance")) openAppearance(el, ctx, true);
		};
		frame = ownerWindow.requestAnimationFrame(resume);
		ctx.component.register(() => {
			if (frame !== null) ownerWindow.cancelAnimationFrame(frame);
		});
	}
	return head;
}

function countTabs(nodes: MicaNode[]): number {
	let n = 0;
	for (const c of nodes) {
		if (c.kind === "container") {
			if (c.name === "tab") n++;
			n += countTabs(c.children);
		}
	}
	return n;
}

/** Full re-render of the block into the same element (collapse, appearance). */
const regionFoldKey = (path: number[], start: number): string => `r:${path.join(",")}:${start}`;
const nodeFoldKey = (path: number[]): string => `n:${path.join(",")}`;
const foldKeyForRegion = (target: RegionTarget): string =>
	target.logical ? nodeFoldKey(target.logical.path) : regionFoldKey(target.path, target.start);

function toggleFold(ctx: RenderCtx, key: string): void {
	if (!ctx.ui) return;
	if (ctx.ui.folded.has(key)) ctx.ui.folded.delete(key);
	else ctx.ui.folded.add(key);
	ctx.ui.persistFolds?.();
	ctx.rerenderBlock?.();
}

/** A folded group/section renders as one slim, expandable bar. */
function renderFoldBar(
	host: HTMLElement,
	ctx: RenderCtx,
	key: string,
	icon: string,
	summary: string,
	drag?: {
		path: number[];
		region?: { start: number; end: number };
		combine?: CombineSpec;
		itemEl: HTMLElement;
		text?: string;
		copy?: CopyControl;
		unfoldLabel?: string;
	},
): void {
	host.addClass("is-folded");
	const bar = host.createDiv({ cls: "mica-fold-bar" });
	const kindIco = bar.createSpan({ cls: "mica-fold-kind" });
	setIcon(kindIco, icon);
	bar.createSpan({ cls: "mica-fold-text", text: summary });
	bar.setAttribute("aria-label", "Unfold");
	bar.setAttribute("role", "button");
	bar.setAttribute("aria-expanded", "false");
	bar.tabIndex = 0;
	// Mobile emulation and hybrid devices can report a coarse pointer while
	// still delivering real mouse/trackpad hover. Track pointer presence
	// explicitly so the drag affordance neither stays permanently visible nor
	// becomes unreachable when the `(hover: hover)` media query is unavailable.
	const revealPointerActions = (): void => bar.addClass("is-pointer-over");
	const hidePointerActions = (): void => bar.removeClass("is-pointer-over");
	bar.addEventListener("pointerenter", revealPointerActions);
	bar.addEventListener("pointerleave", hidePointerActions);
	// WebDriver's mobile emulation dispatches mouse hover without matching the
	// CSS hover capability; hybrid laptops can behave the same way.
	bar.addEventListener("mouseenter", revealPointerActions);
	bar.addEventListener("mouseleave", hidePointerActions);
	bar.addEventListener("click", (e) => {
		e.stopPropagation();
		toggleFold(ctx, key);
	});
	bar.addEventListener("keydown", (event) => {
		if (event.key !== "Enter" && event.key !== " ") return;
		if ((event.target as HTMLElement).closest("button") && event.target !== bar) return;
		event.preventDefault();
		toggleFold(ctx, key);
	});
	if (drag?.copy || drag) {
		bar.createDiv({ cls: "mica-footer-spacer" });
	}
	if (ctx.editable && drag) {
		const grip = iconButton(bar, "mica-region-grip mica-fold-grip", "grip-vertical", "Drag to move");
		grip.addEventListener("click", (e) => e.stopPropagation());
		makeDraggable(
			grip,
			drag.region
				? { kind: "region", fromPath: drag.path, region: drag.region, combine: drag.combine, text: drag.text }
				: { kind: "group", fromPath: drag.path, combine: drag.combine, text: drag.text },
			drag.path,
			(op) => applyDragOp(ctx, op),
			drag.itemEl,
		);
	}
	if (drag) {
		entityMenu(
			bar,
			ctx,
			() => {
				const actions: ActionSpec[] = [];
				if (drag.copy) actions.push(copyAction(ctx, drag.copy));
				actions.push({
					id: "unfold",
					label: drag.unfoldLabel ?? "Unfold this item",
					icon: "chevrons-up-down",
					pinned: true,
					run: () => toggleFold(ctx, key),
				});
				if (ctx.editable) {
					actions.push({
						id: "delete",
						label: "Delete folded item",
						icon: "trash-2",
						danger: true,
						separatorBefore: true,
						run: () =>
							deleteWithUndo(
								ctx,
								drag.region
									? {
											op: "saveRegion",
											path: drag.path,
											start: drag.region.start,
											end: drag.region.end,
											expected: drag.text ?? "",
											text: "",
										}
									: { op: "deleteNode", path: drag.path },
								"Folded item deleted",
							),
					});
				}
				return actions;
			},
			"Folded item actions",
		);
	}
}

/** The one-line summary a folded thing shows. */
function foldSummary(text: string): string {
	for (const line of text.split("\n")) {
		const t = line.trim();
		if (t) return t.length > 64 ? `${t.slice(0, 64)}…` : t;
	}
	return "(empty)";
}

/**
 * UI-side promise filter for the reducer's compatibility contract. The shared
 * core repeats every check and remains authoritative.
 *
 * Callouts and fenced code are candidates, not exclusions. Excluding them left
 * them out of the combine index entirely, which silently redefined "the section
 * below" as the next *prose* section — combining downward past a callout landed
 * beyond it. What they cannot do is merge without `allowMixed`, and that is the
 * caller's to ask for. Containers stay out: merging one would dissolve
 * structure whose bytes uncombining could not restore.
 */
function combineSpecFor(target: RegionTarget): CombineSpec | null {
	if (!target.logical) {
		const key = combineKindOf(target.original);
		return key
			? {
					path: [...target.path],
					start: target.start,
					end: target.end,
					expected: target.original,
					key,
				}
			: null;
	}
	const node = target.logical.node;
	if (node.kind !== "container" || node.name !== "section" || node.children.some((child) => child.kind !== "leaf"))
		return null;
	const key = regionKind(
		node.children.map((child) => (child.kind === "leaf" ? combineKindOf(child.text, child.is_code) : null)),
	);
	const index = target.logical.path[target.logical.path.length - 1];
	if (!key || index === undefined) return null;
	return {
		path: target.logical.path.slice(0, -1),
		start: index,
		end: index + 1,
		expected: target.logical.source,
		key,
	};
}

function applyDragOp(ctx: RenderCtx, op: StructOp): boolean | void {
	return op.op === "combineRegions" ? applyWithUndo(ctx, op, "Sections combined") : ctx.editable?.apply(op);
}

function exactNodeCopy(ctx: RenderCtx, path: readonly number[], expected: MicaNode): () => CopyTarget | null {
	const selection: CopySelectionRef = {
		blockId: ctx.chip?.blockId ?? null,
		path: [...path],
		expectedKind: expected.kind,
		expectedName: expected.kind === "container" ? expected.name : null,
		expectedSource: serializeCst({ children: [expected] }),
	};
	return () => {
		const current = resolveExactCopySelection(ctx.rootNodes ?? [], selection);
		return current ? { nodes: [current] } : null;
	};
}

function regionCopyControl(target: RegionTarget, ctx?: RenderCtx): CopyControl {
	if (target.logical) {
		const expectedSource = serializeCst({ children: [target.logical.node] });
		return {
			kind: "text",
			label: "Copy combined section",
			notice: "Combined section copied.",
			path: target.logical.path,
			target: ctx
				? exactNodeCopy(ctx, target.logical.path, target.logical.node)
				: { nodes: [target.logical.node] },
			selection: {
				blockId: ctx?.chip?.blockId ?? null,
				path: [...target.logical.path],
				expectedKind: target.logical.node.kind,
				expectedName: target.logical.node.kind === "container" ? target.logical.node.name : null,
				expectedSource,
			},
		};
	}
	const isCallout = Boolean(parseCallout(target.original));
	const isCode = Boolean(parseCodeFence(target.original));
	const kind = isCallout ? "callout" : isCode ? "code" : "text";
	return {
		kind,
		label: kind === "callout" ? "Copy callout" : kind === "code" ? "Copy code block" : "Copy text section",
		notice: kind === "callout" ? "Callout copied." : kind === "code" ? "Code block copied." : "Section copied.",
		path: [...target.path, target.start],
		target: { text: target.original },
	};
}

function rerender(cst: Cst, el: HTMLElement, ctx: RenderCtx): void {
	if (ctx.renderPass && ctx.renderPassOwner) ctx.renderPassOwner.removeChild(ctx.renderPass.current);
	el.empty();
	el.removeClass("is-collapsed");
	renderCst(cst, el, {
		...ctx,
		component: ctx.renderPassOwner ?? ctx.component,
		renderPassOwner: undefined,
	});
}

/** Responsive actions may live in the overflow menu. Use its button as
 * the return point if the direct action is hidden or was rebuilt. */
function blockToolAnchor(root: HTMLElement, id: "navigator" | "appearance"): () => HTMLElement {
	const focused = root.ownerDocument.activeElement as HTMLElement | null;
	const original = focused?.matches(`[data-mica-action="${id}"], [data-mica-dock-action="${id}"]`) ? focused : null;
	// Unfolding can replace the header while the navigator remains open.
	return () => {
		if (original?.getClientRects().length) return original;
		const primary = root.querySelector<HTMLElement>(`.mica-head [data-mica-action="${id}"]`);
		if (primary?.getClientRects().length) return primary;
		return root.querySelector<HTMLElement>('.mica-head [data-mica-responsive-role="overflow"]') ?? root;
	};
}

function panelHeading(panel: HTMLElement, title: string, closeLabel: string, onClose: () => void): HTMLElement {
	panel.setAttribute("role", "dialog");
	panel.setAttribute("aria-label", title);
	const head = panel.createDiv({ cls: "mica-panel-head" });
	head.createSpan({ text: title });
	const close = iconButton(head, "mica-head-btn mica-panel-close", "x", closeLabel);
	close.addEventListener("pointerdown", (ev) => ev.stopPropagation());
	close.addEventListener("click", (ev) => {
		ev.stopPropagation();
		onClose();
	});
	return close;
}

const NAVIGATOR_TYPES = {
	tabs: { label: "Tab group", icon: "panels-top-left" },
	tab: { label: "Tab", icon: "panel-top" },
	grid: { label: "Grid", icon: "layout-grid" },
	cell: { label: "Grid cell", icon: "square" },
	section: { label: "Combined section", icon: "group" },
	text: { label: "Text section", icon: "align-left" },
	code: { label: "Code block", icon: "square-code" },
	callout: { label: "Callout", icon: "message-square" },
} as const;
type NavigatorType = keyof typeof NAVIGATOR_TYPES;

/** The tree popover: jump to any tab/cell; shows per-tab word counts. */
interface NavRow {
	kind: "container" | "region";
	path: number[];
	parentPath: number[];
	/** CST index within the parent (containers: own idx; regions: start). */
	index: number;
	/** Regions: one past the unit's last child index. */
	end?: number;
	/** The parent's child-list length (for end-of-parent drops). */
	parentLen: number;
	revealKind: string;
	el: HTMLElement;
	parent?: NavRow;
	branch?: { toggle: HTMLButtonElement; group: HTMLElement; label: string };
}

interface NavInteraction {
	list: HTMLElement;
	cancel?: () => void;
}

function isVisibleNavRow(row: NavRow): boolean {
	return row.el.isConnected && !row.el.closest(".mica-nav-children[hidden]");
}

/**
 * The block navigator: a tree popover of every container and section. Click
 * reveals (unfolding + switching tabs as needed); dragging a row reorders it
 * among its SIBLINGS — drop before a sibling, or after the parent's last row.
 */
function openNavigator(cst: Cst, root: HTMLElement, ctx: RenderCtx, trigger?: () => HTMLElement): void {
	closeActiveNavigator?.();
	const ownerDocument = root.ownerDocument;
	const ownerWindow = root.win;
	const anchor = trigger ?? blockToolAnchor(root, "navigator");
	// Body-level + fixed: never clipped by the block, and it SURVIVES the
	// block re-renders that reveal/unfold trigger — so it stays open while
	// the user jumps between several targets. Outside click / Esc closes.
	const pop = ownerDocument.body.createDiv({ cls: "mica-popover mica-navpop" });
	const close = panelHeading(pop, "Block navigator", "Close navigator", () => dismiss(true));
	const tools = pop.createDiv({ cls: "mica-nav-tools" });
	const tree = pop.createDiv({ cls: "mica-nav-list" });
	const interaction: NavInteraction = { list: tree };
	let closed = false;
	const dismiss = (restore = false): void => {
		if (closed) return;
		closed = true;
		interaction.cancel?.();
		unpin();
		pop.remove();
		ownerDocument.removeEventListener("pointerdown", onOut, true);
		ownerDocument.removeEventListener("keydown", onKey, true);
		if (restore) anchor().focus({ preventScroll: true });
		if (closeActiveNavigator === dismiss) closeActiveNavigator = null;
	};
	closeActiveNavigator = dismiss;
	(ctx.renderPassOwner ?? ctx.component).register(dismiss);
	const onOut = (ev: PointerEvent): void => {
		if (!pop.contains(ev.target as Node)) dismiss();
	};
	const onKey = (ev: KeyboardEvent): void => {
		if (ev.key === "Escape") {
			ev.preventDefault();
			ev.stopPropagation();
			dismiss(true);
		}
	};
	ownerDocument.addEventListener("pointerdown", onOut, true);
	ownerDocument.addEventListener("keydown", onKey, true);

	const rows: NavRow[] = [];
	let branchCount = 0;
	let tabStop: NavRow | undefined;

	const setTabStop = (row: NavRow, focus = false): void => {
		if (tabStop !== row) {
			if (tabStop) tabStop.el.tabIndex = -1;
			row.el.tabIndex = 0;
			tabStop = row;
		}
		if (focus) row.el.focus();
	};
	const setExpanded = (items: readonly NavRow[], expanded: boolean): void => {
		const active = ownerDocument.activeElement;
		const focusedRow = rows.find((row) => row.el === active || row.branch?.toggle === active);
		for (const { branch } of items) {
			if (!branch || branch.group.hidden === !expanded) continue;
			branch.group.hidden = !expanded;
			branch.toggle.setAttribute("aria-expanded", String(expanded));
			branch.toggle.setAttribute("aria-label", `${expanded ? "Collapse" : "Expand"} ${branch.label}`);
		}
		// If the current roving stop disappears, keep a visible entry into the
		// list without moving focus away from the button that changed it.
		let current = focusedRow ?? tabStop;
		while (current && !isVisibleNavRow(current)) current = current.parent;
		if (current) setTabStop(current, !!focusedRow && current !== focusedRow);
	};
	let selected: NavRow | undefined;
	const activate = (row: NavRow): void => {
		selected?.el.removeClass("is-current");
		row.el.addClass("is-current");
		selected = row;
		revealNode(ctx, root, {
			path: row.path,
			kind: row.revealKind,
			start: row.kind === "region" ? row.index : undefined,
		});
	};
	const addRow = (
		host: HTMLElement,
		parent: NavRow | undefined,
		depth: number,
		type: NavigatorType,
		label: string,
		count: number,
		nav: Omit<NavRow, "el" | "parent" | "branch">,
	): NavRow => {
		const entry = host.createDiv({ cls: "mica-nav-entry" });
		entry.style.paddingInlineStart = `min(35%, ${depth * 14}px)`;
		const variant = NAVIGATOR_TYPES[type];
		const el = entry.createDiv({
			cls: "mica-nav-row",
			attr: {
				title: label,
				role: "button",
				"aria-description": variant.label,
				"data-mica-nav-kind": type,
			},
		});
		el.tabIndex = -1;
		const ico = el.createSpan({ cls: "mica-nav-ico", attr: { "aria-hidden": "true" } });
		setIcon(ico, variant.icon);
		el.createSpan({ cls: "mica-nav-label", text: label });
		if (count)
			el.createSpan({
				cls: "mica-nav-count",
				text: `${count}w`,
				attr: { "aria-label": `${count} word${count === 1 ? "" : "s"}` },
			});
		const row: NavRow = { ...nav, el, parent };
		rows.push(row);
		el.addEventListener("focus", () => setTabStop(row));
		el.addEventListener("click", (ev) => {
			// Assistive activation does not necessarily send pointer events.
			if (ev.detail === 0 && isVisibleNavRow(row)) activate(row);
		});
		el.addEventListener("keydown", (ev) => {
			let next: NavRow | undefined;
			switch (ev.key) {
				case "Enter":
				case " ":
					activate(row);
					break;
				case "ArrowLeft":
					if (row.branch && !row.branch.group.hidden) setExpanded([row], false);
					else next = row.parent;
					break;
				case "ArrowRight":
					if (row.branch?.group.hidden) setExpanded([row], true);
					else if (row.branch) next = rows[rows.indexOf(row) + 1];
					break;
				case "ArrowDown":
				case "ArrowUp":
				case "Home":
				case "End": {
					const visible = rows.filter(isVisibleNavRow);
					if (ev.key === "Home") next = visible[0];
					else if (ev.key === "End") next = visible.at(-1);
					else next = visible[visible.indexOf(row) + (ev.key === "ArrowDown" ? 1 : -1)];
					break;
				}
				default:
					return;
			}
			ev.preventDefault();
			if (next) setTabStop(next, true);
		});
		wireNavRow(row, rows, ctx, interaction, dismiss, () => activate(row));
		return row;
	};

	const addSection = (
		host: HTMLElement,
		owner: NavRow | undefined,
		parent: number[],
		parentLen: number,
		u: { start: number; end: number; md: string },
		depth: number,
	): void => {
		if (!u.md.trim()) return;
		const callout = parseCallout(u.md);
		const code = callout ? null : parseCodeFence(u.md);
		let label = callout
			? callout.title || `[!${callout.type}]`
			: code
				? code.language || "Code block"
				: foldSummary(u.md);
		if (!callout && !code && label.length > 34) label = `${label.slice(0, 34)}…`;
		addRow(host, owner, depth, callout ? "callout" : code ? "code" : "text", label, 0, {
			kind: "region",
			path: parent,
			parentPath: parent,
			index: u.start,
			end: u.end,
			parentLen,
			revealKind: "region",
		});
	};

	const walk = (
		host: HTMLElement,
		owner: NavRow | undefined,
		nodes: MicaNode[],
		path: number[],
		depth: number,
		suppressDirectLeaves = false,
	): void => {
		let i = 0;
		while (i < nodes.length) {
			const n = nodes[i];
			if (n.kind === "leaf") {
				const units = leafUnits(nodes, i);
				if (!suppressDirectLeaves) for (const u of units) addSection(host, owner, path, nodes.length, u, depth);
				i = units.length ? units[units.length - 1].end : i + 1;
				continue;
			}
			const p = [...path, i];
			if (
				n.name === "tab" ||
				n.name === "cell" ||
				n.name === "tabs" ||
				n.name === "grid" ||
				n.name === "section"
			) {
				const [display] = splitTitleAttrs(n.title);
				const label =
					n.name === "section"
						? `Combined section · ${foldSummary(serializeCst({ children: n.children }))}`
						: display || n.name;
				const row = addRow(host, owner, depth, n.name, label, wordCount(n.children), {
					kind: "container",
					path: p,
					parentPath: path,
					index: i,
					parentLen: nodes.length,
					revealKind: n.name,
				});
				const group = host.createDiv({ cls: "mica-nav-children", attr: { role: "group" } });
				walk(group, row, n.children, p, depth + 1, n.name === "section");
				if (group.childElementCount) {
					group.id = `mica-nav-children-${++branchCount}`;
					const entry = row.el.parentElement!;
					entry.addClass("has-disclosure");
					const toggle = iconButton(entry, "mica-nav-disclosure", "chevron-down", `Collapse ${label}`);
					row.el.before(toggle);
					toggle.setAttribute("aria-controls", group.id);
					toggle.setAttribute("aria-expanded", "true");
					row.branch = { toggle, group, label };
					toggle.addEventListener("pointerdown", (ev) => ev.stopPropagation());
					toggle.addEventListener("click", (ev) => {
						ev.stopPropagation();
						setExpanded([row], group.hidden);
					});
				} else group.remove();
			} else {
				walk(host, owner, n.children, p, depth + 1);
			}
			i++;
		}
	};
	walk(tree, undefined, cst.children, [], 0);
	if (branchCount) {
		const addBulkAction = (name: string, action: string, expanded: boolean): void => {
			const button = tools.createEl("button", {
				cls: "mica-pop-seg",
				text: name,
				attr: { type: "button", "data-mica-nav-action": action },
			});
			button.addEventListener("click", () => setExpanded(rows, expanded));
		};
		addBulkAction("Collapse all", "collapse-all", false);
		addBulkAction("Expand all", "expand-all", true);
	} else tools.remove();
	if (!rows.length) tree.createDiv({ cls: "mica-pop-empty", text: "Nothing here yet" });
	else setTabStop(rows[0]);
	const unpin = pinPanel(pop, anchor, "end");
	ownerWindow.requestAnimationFrame(() => {
		if (!closed) (rows[0]?.el ?? close).focus({ preventScroll: true });
	});
}

/** A press starts one gesture in the navigator's own window. */
function wireNavRow(
	row: NavRow,
	rows: NavRow[],
	ctx: RenderCtx,
	interaction: NavInteraction,
	dismiss: () => void,
	reveal: () => void,
): void {
	row.el.addEventListener("pointerdown", (down: PointerEvent) => {
		if (down.button !== 0 || interaction.cancel) return;
		down.preventDefault();
		const owner = row.el.win;
		const { list } = interaction;
		type Target = { row: NavRow; after: boolean };
		type Bounds = Pick<DOMRect, "left" | "right" | "top" | "bottom">;
		let dragging = false;
		let marked: Target | null = null;
		const parent = row.parentPath.join(".");
		const siblings = rows.filter((candidate) => candidate.parentPath.join(".") === parent);
		const last = siblings.at(-1);
		const inside = (ev: PointerEvent, box: Bounds): boolean =>
			ev.clientX >= box.left && ev.clientX <= box.right && ev.clientY >= box.top && ev.clientY <= box.bottom;
		const viewport = (): Bounds => {
			const box = list.getBoundingClientRect();
			const left = box.left + list.clientLeft;
			const top = box.top + list.clientTop;
			return { left, top, right: left + list.clientWidth, bottom: top + list.clientHeight };
		};
		const mark = (target: Target | null): void => {
			marked?.row.el.removeClass("mica-nav-dropbefore", "mica-nav-dropafter");
			marked = target;
			target?.row.el.addClass(target.after ? "mica-nav-dropafter" : "mica-nav-dropbefore");
		};
		const targetAt = (ev: PointerEvent): Target | null => {
			const clip = viewport();
			if (!inside(ev, clip) || inside(ev, row.el.getBoundingClientRect())) return null;
			let best: Target | null = null;
			let bestDistance = Number.POSITIVE_INFINITY;
			for (const candidate of siblings) {
				if (!isVisibleNavRow(candidate)) continue;
				const box = candidate.el.getBoundingClientRect();
				if (box.bottom <= clip.top || box.top >= clip.bottom) continue;
				const after = candidate === last && ev.clientY > box.top + box.height / 2;
				const toIndex = after ? candidate.parentLen : candidate.index;
				if (
					row.kind === "region"
						? toIndex >= row.index && toIndex <= (row.end ?? row.index)
						: toIndex === row.index || toIndex === row.index + 1
				)
					continue;
				const gap = after ? box.bottom : box.top;
				if (gap < clip.top || gap > clip.bottom) continue;
				const distance = Math.abs(ev.clientY - gap);
				if (distance < bestDistance) {
					bestDistance = distance;
					best = { row: candidate, after };
				}
			}
			return best;
		};
		const move = (ev: PointerEvent): void => {
			if (ev.pointerId !== down.pointerId) return;
			if (!dragging) {
				if (Math.hypot(ev.clientX - down.clientX, ev.clientY - down.clientY) < 5) return;
				dragging = true;
				row.el.addClass("mica-nav-dragging");
			}
			mark(targetAt(ev));
		};
		const cleanup = (): void => {
			owner.removeEventListener("pointermove", move, true);
			owner.removeEventListener("pointerup", up, true);
			owner.removeEventListener("pointercancel", up, true);
			owner.removeEventListener("keydown", onEsc, true);
			owner.removeEventListener("blur", cleanup);
			row.el.removeClass("mica-nav-dragging");
			mark(null);
			interaction.cancel = undefined;
		};
		const onEsc = (ev: KeyboardEvent): void => {
			if (ev.key !== "Escape") return;
			ev.preventDefault();
			ev.stopPropagation();
			cleanup();
		};
		const up = (ev: PointerEvent): void => {
			if (ev.pointerId !== down.pointerId) return;
			const released = ev.type === "pointerup" && isVisibleNavRow(row) && inside(ev, viewport());
			const target = marked;
			const fresh = released && dragging ? targetAt(ev) : null;
			cleanup();
			if (!released) return;
			if (!dragging) {
				if (inside(ev, row.el.getBoundingClientRect())) reveal();
				return;
			}
			// Only commit the visible gap that was presented during the drag.
			// Scrolling or releasing outside can invalidate it without a move.
			if (!target || fresh?.row !== target.row || fresh.after !== target.after) return;
			const toIndex = target.after ? target.row.parentLen : target.row.index;
			dismiss();
			if (row.kind === "region") {
				ctx.editable?.apply({
					op: "moveRegion",
					path: row.parentPath,
					start: row.index,
					end: row.end ?? row.index + 1,
					toParent: row.parentPath,
					toIndex,
				});
			} else {
				ctx.editable?.apply({
					op: "moveNode",
					from: row.path,
					toParent: row.parentPath,
					toIndex,
				});
			}
		};
		interaction.cancel = cleanup;
		owner.addEventListener("pointermove", move, true);
		owner.addEventListener("pointerup", up, true);
		owner.addEventListener("pointercancel", up, true);
		owner.addEventListener("keydown", onEsc, true);
		owner.addEventListener("blur", cleanup);
	});
}

function wordCount(nodes: MicaNode[]): number {
	let n = 0;
	for (const c of nodes) {
		if (c.kind === "leaf") n += (c.text.match(/\S+/g) ?? []).length;
		else n += wordCount(c.children);
	}
	return n;
}

/**
 * Take the reader TO a node: activate every ancestor tab, scroll it into
 * view, and flash its bounds so the eye lands where the click meant.
 */
interface RevealSpec {
	path: number[];
	kind: string;
	/** Region targets: the unit's start index within `path`'s children. */
	start?: number;
}

function revealNode(ctx: RenderCtx, root: HTMLElement, spec: RevealSpec): void {
	// Folded ancestors (or a folded target) hide the destination entirely —
	// unfold first, re-render, THEN locate elements in the fresh DOM.
	if (ctx.ui) {
		const wasCollapsed = ctx.ui.collapsed;
		ctx.ui.collapsed = false;
		let changed = false;
		for (let depth = 1; depth <= spec.path.length; depth++) {
			if (ctx.ui.folded.delete(nodeFoldKey(spec.path.slice(0, depth)))) changed = true;
		}
		if (spec.kind !== "region" && ctx.ui.folded.delete(nodeFoldKey(spec.path))) changed = true;
		if (spec.start !== undefined && ctx.ui.folded.delete(regionFoldKey(spec.path, spec.start))) changed = true;
		if (changed) ctx.ui.persistFolds?.();
		if (wasCollapsed || changed) ctx.rerenderBlock?.();
	}
	// Activate the ancestor tab chain (chips carry their comma-joined path).
	for (let depth = 1; depth <= spec.path.length; depth++) {
		const prefix = spec.path.slice(0, depth);
		const chip = root.querySelector<HTMLElement>(`.mica-tab-btn[data-mica-tab="${prefix.join(",")}"]`);
		chip?.click();
	}
	const dotted = spec.path.join(".");
	let target: HTMLElement | null;
	if (spec.kind === "region" && spec.start !== undefined) {
		// Structural membership: the unit's element is the [data-mica-idx]
		// whose nearest container is the region's parent container.
		const parent = root.querySelector<HTMLElement>(`[data-mica-container="group"][data-path="${dotted}"]`);
		target = parent
			? (Array.from(parent.querySelectorAll<HTMLElement>(`[data-mica-idx="${spec.start}"]`)).find(
					(k) => k.parentElement?.closest("[data-mica-container]") === parent,
				) ?? null)
			: null;
	} else if (spec.kind === "tab") {
		// Tabs highlight their BODY (the panel content).
		target =
			root.querySelector<HTMLElement>(`[data-mica-container="group"][data-path="${dotted}"]`) ??
			root.querySelector<HTMLElement>(`[data-mica-node="${dotted}"]`);
	} else {
		target =
			root.querySelector<HTMLElement>(`[data-mica-node="${dotted}"]`) ??
			root.querySelector<HTMLElement>(`[data-path="${dotted}"]`);
	}
	if (!target) return;
	target.scrollIntoView({ block: "center", behavior: "smooth" });
	target.addClass("mica-flash");
	window.setTimeout(() => target.removeClass("mica-flash"), 1400);
}

/** Per-block appearance popover — writes fence attrs via the edit hooks. */
/** The block's effective accent as #rrggbb (for the color input's initial). */
function resolveAccentHex(el: HTMLElement): string {
	const probe = el.createSpan();
	probe.setCssStyles({ color: "var(--mica-accent)" });
	const resolved = getComputedStyle(probe).color;
	probe.remove();
	const toHex = (channels: readonly number[]): string =>
		`#${channels
			.slice(0, 3)
			.map((channel) =>
				Math.max(0, Math.min(255, Math.round(channel)))
					.toString(16)
					.padStart(2, "0"),
			)
			.join("")}`;
	const normalized = resolved.trim().toLowerCase();
	const hex = normalized.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i)?.[1];
	if (hex) {
		const full = hex.length === 3 ? [...hex].map((digit) => `${digit}${digit}`).join("") : hex.slice(0, 6);
		return `#${full}`;
	}
	if (normalized.startsWith("rgb")) {
		const values = normalized.match(/[\d.]+%?/g)?.slice(0, 3) ?? [];
		if (values.length === 3)
			return toHex(
				values.map((value) => (value.endsWith("%") ? (Number.parseFloat(value) * 255) / 100 : Number(value))),
			);
	}
	if (normalized.startsWith("color(srgb")) {
		const values =
			normalized
				.match(/[\d.]+/g)
				?.slice(0, 3)
				.map(Number) ?? [];
		if (values.length === 3) return toHex(values.map((value) => value * 255));
	}
	try {
		// Computed CSS colors may be rgb(), color(srgb …), display-p3, or
		// oklch() depending on Obsidian and the active theme. Let the browser
		// color engine rasterize one pixel rather than guessing from numbers in
		// an arbitrary color-space string.
		const canvas = createEl("canvas");
		canvas.width = 1;
		canvas.height = 1;
		const painter = canvas.getContext("2d", { willReadFrequently: true });
		if (painter) {
			painter.clearRect(0, 0, 1, 1);
			painter.fillStyle = resolved;
			painter.fillRect(0, 0, 1, 1);
			const [red, green, blue, alpha] = painter.getImageData(0, 0, 1, 1).data;
			if (alpha) return toHex([red, green, blue]);
		}
	} catch {
		// A locked-down canvas should not make the appearance popover unusable.
	}
	return "#000000";
}

function openAppearance(el: HTMLElement, ctx: RenderCtx, resume = false, trackComponent = true): void {
	const ownerDocument = el.ownerDocument;
	const existing = el.querySelector<HTMLElement & { micaClose?: (endSession?: boolean) => void }>(".mica-appearance");
	if (existing) {
		existing.micaClose?.();
		if (!existing.micaClose) existing.remove();
		if (!resume) return;
	}
	if (!existing) ctx.ui?.appearanceCleanup?.(false);
	if (ctx.ui) ctx.ui.appearanceOpen = true;
	const pop = el.createDiv({ cls: "mica-appearance" }) as HTMLElement & {
		micaClose?: (endSession?: boolean) => void;
	};
	// Every close path releases the document listener — a segment click must
	// not leave it armed until the next stray pointerdown.
	const anchor = blockToolAnchor(el, "appearance");
	let closed = false;
	const done = (endSession = true): void => {
		if (closed) return;
		closed = true;
		if (endSession && ctx.ui) {
			ctx.ui.appearanceOpen = false;
			ctx.ui.appearanceFocus = undefined;
		}
		if (ctx.ui?.appearanceCleanup === done) ctx.ui.appearanceCleanup = undefined;
		unpin();
		pop.remove();
		ownerDocument.removeEventListener("pointerdown", onOut, true);
		ownerDocument.removeEventListener("keydown", onEsc, true);
	};
	const returnToBlock = (): void => {
		done();
		anchor().focus({ preventScroll: true });
	};
	pop.micaClose = done;
	if (ctx.ui) ctx.ui.appearanceCleanup = done;
	// Attribute edits rebuild the CodeMirror widget. Tear down this DOM instance
	// without ending the session; the next render resumes the popover from BlockUi.
	if (trackComponent) ctx.component.register(() => done(false));
	function onOut(ev: PointerEvent): void {
		if (!pop.contains(ev.target as Node)) done();
	}
	function onEsc(ev: KeyboardEvent): void {
		if (ev.key === "Escape") {
			ev.preventDefault();
			ev.stopPropagation();
			returnToBlock();
		}
	}
	ownerDocument.addEventListener("pointerdown", onOut, true);
	ownerDocument.addEventListener("keydown", onEsc, true);

	const close = panelHeading(pop, "Block appearance", "Close appearance", returnToBlock);
	let focus: HTMLElement | undefined;

	// Accent. An override here SHADOWS the global setting for this block —
	// say so explicitly, or the global control looks broken.
	const overridden = Boolean(ctx.blockAttrs?.["accent"]);
	const accentRow = pop.createDiv({ cls: "mica-appearance-row" });
	accentRow.createSpan({ cls: "mica-appearance-label", text: "Accent" });
	if (overridden)
		accentRow.createSpan({
			cls: "mica-appearance-override",
			text: "Local",
			attr: { title: "This block overrides the global accent" },
		});
	const color = accentRow.createEl("input", { attr: { type: "color", "aria-label": "Block accent" } });
	if (ctx.ui?.appearanceFocus === "accent") focus = color;
	color.value = ctx.blockAttrs?.["accent"] ?? resolveAccentHex(el);
	color.addEventListener("change", () => setAppearanceAttr(el, ctx, "accent", color.value));
	const clearAccent = iconButton(
		accentRow,
		`mica-head-btn ${overridden ? "is-override" : ""}`,
		"rotate-ccw",
		overridden ? "Remove this block's override (follow the global accent)" : "Follow the theme accent",
	);
	clearAccent.addEventListener("click", () => setAppearanceAttr(el, ctx, "accent", null));

	// Density + tab style segments.
	const seg = (label: string, key: string, opts: [string, string][]): void => {
		const row = pop.createDiv({ cls: "mica-appearance-row is-segmented" });
		row.createSpan({ cls: "mica-appearance-label", text: label });
		const choices = row.createDiv({
			cls: `mica-appearance-segments${opts.length === 4 ? " is-four" : ""}`,
			attr: { role: "group", "aria-label": label },
		});
		const cur = ctx.blockAttrs?.[key] ?? "";
		for (const [value, text] of opts) {
			const b = choices.createEl("button", {
				cls: `clickable-icon mica-pop-seg ${cur === value ? "is-on" : ""}`,
				text,
				attr: { type: "button", "aria-pressed": String(cur === value) },
			});
			if (ctx.ui?.appearanceFocus === key && cur === value) focus = b;
			b.addEventListener("click", () => {
				setAppearanceAttr(el, ctx, key, value || null);
			});
		}
	};
	seg("Density", "density", [
		["", "Theme"],
		["comfortable", "Comfy"],
		["compact", "Compact"],
	]);
	seg("Tabs", "tabstyle", [
		["", "Theme"],
		["connected", "Connected"],
		["underline", "Underline"],
		["pill", "Pill"],
	]);
	seg("Outlines", "outline", [
		["", "Default"],
		["on", "On"],
		["off", "Off"],
	]);

	const radiusRow = pop.createDiv({ cls: "mica-appearance-row" });
	radiusRow.createSpan({ cls: "mica-appearance-label", text: "Radius" });
	const radiusOverridden = Boolean(ctx.blockAttrs?.["radius"]);
	if (radiusOverridden)
		radiusRow.createSpan({
			cls: "mica-appearance-override",
			text: "Local",
			attr: { title: "This block overrides the global radius" },
		});
	const slider = radiusRow.createEl("input", {
		attr: { type: "range", "aria-label": "Corner radius", min: "0", max: "20", step: "1" },
	});
	// Seed from the EFFECTIVE radius (the block override, else the resolved
	// global) — a literal default would misrepresent unoverridden blocks.
	const effectiveRadius = parseFloat(getComputedStyle(el).getPropertyValue("--mica-radius"));
	slider.value = ctx.blockAttrs?.["radius"] ?? String(Number.isFinite(effectiveRadius) ? effectiveRadius : 10);
	if (ctx.ui?.appearanceFocus === "radius") focus = slider;
	const readout = radiusRow.createSpan({ cls: "mica-radius-value" });
	function showRadius(): void {
		readout.setText(slider.value + " px");
		slider.setAttribute("aria-valuetext", slider.value + " pixels");
	}
	showRadius();
	slider.addEventListener("input", showRadius);
	slider.addEventListener("change", () => setAppearanceAttr(el, ctx, "radius", slider.value));
	const clearRadius = iconButton(
		radiusRow,
		`mica-head-btn ${radiusOverridden ? "is-override" : ""}`,
		"rotate-ccw",
		radiusOverridden ? "Remove this block's override (follow the global radius)" : "Follows the global radius",
	);
	clearRadius.addEventListener("click", () => setAppearanceAttr(el, ctx, "radius", null));

	pop.createDiv({
		cls: "mica-appearance-hint",
		text: "Saved in this note. Theme follows your Mica settings.",
	});
	// Keep the panel inside the owning widget for attribute updates and teardown,
	// but above its clipped content when the host WebView supports the top layer.
	if (typeof pop.showPopover === "function" && pop.isConnected) {
		pop.setAttribute("popover", "manual");
		pop.showPopover();
	}
	const unpin = pinPanel(pop, anchor, "end");
	const initial = focus ?? close;
	el.win.requestAnimationFrame(() => {
		if (!closed && (!resume || focus)) initial.focus({ preventScroll: true });
	});
}

function setAppearanceAttr(el: HTMLElement, ctx: RenderCtx, key: string, value: string | null): void {
	if (!ctx.editable) return;
	const next = { ...(ctx.blockAttrs ?? {}) };
	if (value === null) delete next[key];
	else next[key] = value;
	ctx.blockAttrs = next;
	const blockId = el.dataset.micaBlockId;
	if (ctx.ui) ctx.ui.appearanceFocus = key;
	ctx.editable.setAttr(key, value);
	if (!ctx.ui?.appearanceOpen) return;
	const ownerDocument = el.ownerDocument;
	const ownerWindow = el.win;
	let attempts = 0;
	const resume = (): void => {
		if (!ctx.ui?.appearanceOpen) return;
		const current = blockId
			? ownerDocument.querySelector<HTMLElement>(`.mica-lp[data-mica-block-id="${CSS.escape(blockId)}"]`)
			: null;
		if (current?.isConnected && current !== el) {
			if (!current.querySelector(".mica-appearance")) openAppearance(current, ctx, true, false);
			return;
		}
		if (++attempts < 120) ownerWindow.requestAnimationFrame(resume);
	};
	ownerWindow.requestAnimationFrame(resume);
}

/** Reopen a persisted appearance session after CodeMirror replaces its widget.
 * Kept as a narrow renderer entry point so the widget lifecycle can retry
 * attachment with the fresh render context instead of stale DOM callbacks. */
export function resumeBlockAppearance(el: HTMLElement, ctx: RenderCtx): void {
	if (ctx.ui?.appearanceOpen && !el.querySelector(".mica-appearance")) openAppearance(el, ctx, true);
}

// ---------------------------------------------------------------------------
// Nodes, regions, insert zones
// ---------------------------------------------------------------------------

interface NodesOpts {
	insert?: boolean;
	autoOpen?: boolean;
}

/**
 * Split a leaf RUN starting at `from` into display units: leading spacing +
 * one content leaf + trailing spacing per unit. The renderer's regions and
 * the navigator's section rows both derive from this, so their `start`
 * indices (= `data-mica-idx`) can never disagree.
 */
function leafUnits(nodes: MicaNode[], from: number): { start: number; end: number; md: string }[] {
	const isLeaf = (n: number): boolean => n < nodes.length && nodes[n].kind === "leaf";
	const isWs = (n: number): boolean => isLeaf(n) && !(nodes[n] as Leaf).text.trim();
	const units: { start: number; end: number; md: string }[] = [];
	let i = from;
	while (isLeaf(i)) {
		let j = i;
		while (isWs(j)) j++;
		if (isLeaf(j)) j++;
		while (isWs(j)) j++;
		let md = "";
		for (let k = i; k < j; k++) md += (nodes[k] as Leaf).text;
		units.push({ start: i, end: j, md });
		i = j;
	}
	return units;
}

function renderNodes(nodes: MicaNode[], el: HTMLElement, ctx: RenderCtx, path: number[], opts: NodesOpts = {}): void {
	let i = 0;
	let opened = false;
	let lastContainerEl: HTMLElement | null = null;
	while (i < nodes.length) {
		if (nodes[i].kind === "leaf") {
			// The parser splits callouts and code fences into their own leaves;
			// each becomes its own region (grip + pencil). Whitespace-only
			// leaves glue to the PRECEDING unit so spacing between sections
			// never renders as a phantom empty region.
			for (const u of leafUnits(nodes, i)) {
				if (ctx.editable && u.start > 0) renderInsertZone(el, ctx, path, u.start);
				const auto: boolean = Boolean(opts.autoOpen) && !opened;
				renderRegion(
					el,
					ctx,
					{ path, start: u.start, end: u.end, original: u.md },
					auto,
					u.start === 0 && u.end === nodes.length,
				);
				opened = opened || auto;
				i = u.end;
			}
			lastContainerEl = null;
		} else {
			// Insert-between zones — including BEFORE the first section.
			if (ctx.editable) renderInsertZone(el, ctx, path, i);
			renderContainer(nodes[i] as Container, el, ctx, [...path, i]);
			lastContainerEl = el.lastElementChild as HTMLElement | null;
			i++;
		}
	}
	if (ctx.editable && nodes.length === 0) {
		renderRegion(el, ctx, { path, start: 0, end: 0, original: "" }, Boolean(opts.autoOpen) && !opened);
	}
	// Append-at-end is available EVERYWHERE there is already content — except
	// when this container ends with a tabs group whose every panel already
	// carries its own tail zone: two stacked lines in one visual gap read as
	// competing affordances. The inner line's menu still reaches this level
	// ("Below the tabs group…"). "Every panel" because tab switches toggle
	// classes without a re-render — any panel can become the visible one.
	const panels = lastContainerEl?.classList.contains("mica-tabs")
		? Array.from(lastContainerEl.querySelectorAll(":scope > .mica-tab-panels > .mica-tab-panel"))
		: [];
	const innerOwnsGap = panels.length > 0 && panels.every((p) => p.querySelector(".mica-insert-zone.is-tail"));
	if (ctx.editable && nodes.length > 0 && !innerOwnsGap) renderInsertZone(el, ctx, path, nodes.length, true);
}

/**
 * The one "insert something here" menu: prose, callout, code, tabs, or grid.
 * `onText` lets empty regions open their editor instead of inserting a stub.
 */
function showInsertMenu(
	ctx: RenderCtx,
	path: number[],
	at: number,
	e: MouseEvent,
	onText?: () => void,
	tail = false,
): void {
	const menu = ownMenu(ctx, new Menu());
	menu.addItem((i) =>
		i
			.setTitle("Text")
			.setIcon("text")
			.onClick(() => {
				if (onText) onText();
				else ctx.editable?.apply({ op: "insertLeaf", path, at, text: "Write here…\n" });
			}),
	);
	menu.addItem((i) =>
		i
			.setTitle("Callout")
			.setIcon("megaphone")
			.onClick(() => ctx.editable?.apply({ op: "insertLeaf", path, at, text: "> [!note] Title\n> Body\n" })),
	);
	menu.addItem((i) =>
		i
			.setTitle("Code block")
			.setIcon("square-code")
			.onClick(() =>
				ctx.editable?.apply({
					op: "insertLeaf",
					path,
					at,
					text: "\u0060\u0060\u0060\ncode\n\u0060\u0060\u0060\n",
				}),
			),
	);
	menu.addSeparator();
	menu.addItem((i) =>
		i
			.setTitle("Tabs")
			.setIcon("app-window")
			.onClick(() => ctx.editable?.apply({ op: "insertGroup", path, at, kind: "tabs" })),
	);
	menu.addItem((i) =>
		i
			.setTitle("Grid")
			.setIcon("layout-grid")
			.onClick(() => ctx.editable?.apply({ op: "insertGroup", path, at, kind: "grid" })),
	);
	// A tab body's tail zone owns the visual gap BELOW its whole tabs group
	// (that level's own zone is suppressed to keep one line per gap) — reach
	// the outer level from here. Chained menus handle nested tabs naturally.
	if (tail && path.length >= 2) {
		const groupPath = path.slice(0, -1);
		const group = nodeAtPath(ctx.rootNodes ?? [], groupPath);
		if (group?.kind === "container" && group.name === "tabs") {
			const parentPath = groupPath.slice(0, -1);
			const parent = parentPath.length ? nodeAtPath(ctx.rootNodes ?? [], parentPath) : null;
			const siblings = parentPath.length
				? parent?.kind === "container"
					? parent.children
					: null
				: (ctx.rootNodes ?? null);
			const gIdx = groupPath[groupPath.length - 1];
			if (siblings && gIdx === siblings.length - 1) {
				menu.addSeparator();
				menu.addItem((i) =>
					i
						.setTitle("Below the tabs group…")
						.setIcon("corner-down-right")
						.onClick(() => showInsertMenu(ctx, parentPath, gIdx + 1, e, undefined, true)),
				);
			}
		}
	}
	menu.showAtMouseEvent(e);
}

/**
 * Insert a cell at flow position `at`, choosing its content type — used by the
 * "+" tile and the vertical column strips. `extra` appends context items
 * (e.g. "New column").
 */
function showCellTypeMenu(
	ctx: RenderCtx,
	gridPath: number[],
	at: number,
	e: MouseEvent,
	extra?: (menu: Menu) => void,
): void {
	const menu = ownMenu(ctx, new Menu());
	const addCellWith = (follow?: StructOp): void => {
		ctx.editable?.apply({ op: "insertCell", path: gridPath, at });
		// The second op targets the fresh cell; each dispatch re-scans the live
		// document, so chaining is corruption-proof.
		if (follow) window.setTimeout(() => ctx.editable?.apply(follow), 0);
	};
	menu.addItem((i) =>
		i
			.setTitle("Text")
			.setIcon("text")
			.onClick(() => {
				if (ctx.ui) ctx.ui.reveal = { path: [...gridPath, at], kind: "region-edit" };
				ctx.editable?.apply({ op: "insertCell", path: gridPath, at });
			}),
	);
	menu.addItem((i) =>
		i
			.setTitle("Callout")
			.setIcon("megaphone")
			.onClick(() =>
				addCellWith({ op: "insertLeaf", path: [...gridPath, at], at: 0, text: "> [!note] Title\n> Body\n" }),
			),
	);
	menu.addItem((i) =>
		i
			.setTitle("Code block")
			.setIcon("square-code")
			.onClick(() =>
				addCellWith({
					op: "insertLeaf",
					path: [...gridPath, at],
					at: 0,
					text: "\u0060\u0060\u0060\ncode\n\u0060\u0060\u0060\n",
				}),
			),
	);
	menu.addSeparator();
	menu.addItem((i) =>
		i
			.setTitle("Tabs")
			.setIcon("app-window")
			.onClick(() => addCellWith({ op: "insertGroup", path: [...gridPath, at], at: 0, kind: "tabs" })),
	);
	menu.addItem((i) =>
		i
			.setTitle("Grid (nested)")
			.setIcon("layout-grid")
			.onClick(() => addCellWith({ op: "insertGroup", path: [...gridPath, at], at: 0, kind: "grid" })),
	);
	extra?.(menu);
	menu.showAtMouseEvent(e);
}

// What a region click must NOT hijack. Deliberately `.mica-mdeditor` and not
// `.cm-editor`: in Live Preview the whole widget lives inside the NOTE's
// .cm-editor, so matching that would swallow every region click.
const INTERACTIVE = "a, button, input, textarea, .internal-link, .mica-mdeditor";

function openSectionEditor(region: HTMLElement, ctx: RenderCtx, target: RegionTarget): void {
	if (target.logical) {
		openQuickEdit(region, ctx, target);
		return;
	}
	if (parseCodeFence(target.original)) {
		openCodeBlockEditor(ctx, target);
		return;
	}
	if (parseCallout(target.original)) {
		openCalloutEditor(ctx, target);
		return;
	}
	openQuickEdit(region, ctx, target);
}

const sectionKindLabel = (kind: SectionKind): string =>
	kind === "markdown" ? "Markdown" : kind === "callout" ? "Callout" : "Code block";

function convertRegion(ctx: RenderCtx, target: RegionTarget, to: SectionKind): void {
	if (target.logical) return;
	const converted = convertSection(target.original, to);
	if (converted.text === target.original) return;
	const warnings = converted.warnings.map((warning) => warning.message).join(" ");
	const notice = `Converted to ${sectionKindLabel(to)}${warnings ? ` — ${warnings}` : ""}`;
	applyWithUndo(
		ctx,
		{
			op: "saveRegion",
			path: target.path,
			start: target.start,
			end: target.end,
			expected: target.original,
			text: converted.text,
		},
		notice,
	);
}

function combineOp(source: CombineSpec, target: CombineSpec, allowMixed = false): StructOp {
	return {
		op: "combineRegions",
		allowMixed,
		sourcePath: source.path,
		sourceStart: source.start,
		sourceEnd: source.end,
		sourceExpected: source.expected,
		targetPath: target.path,
		targetStart: target.start,
		targetEnd: target.end,
		targetExpected: target.expected,
	};
}

/** Keyboard/touch alternative to the dwell gesture: expose the nearest
 * compatible sections in document order through the ordinary Obsidian menu. */
/** Longest run offered in one action. Beyond this the menu stops being a menu,
 * and the result can simply be combined again. */
const MAX_COMBINE_RUN = 6;

/**
 * Merge this region together with the next `count` siblings.
 *
 * Offered as one action per reachable length rather than a bespoke multi-select:
 * naming the far end of the run *is* selecting the run, and it works from the
 * keyboard, from a context menu, and under a coarse pointer without inventing a
 * selection mode that only exists here.
 */
function combineRunActions(region: HTMLElement, ctx: RenderCtx, target: RegionTarget): ActionSpec[] {
	const source = combineSpecFor(target);
	if (!source || !ctx.editable) return [];
	// Built once per render by `rebuildCombineIndex`; rescanning here would make
	// every menu cost a document-wide pass.
	const ordered = ctx.combineOrder ?? [];
	const at = ctx.combineNeighbors?.get(region)?.index ?? -1;
	if (at < 0 || at >= ordered.length) return [];

	// A run is only meaningful among siblings of one container whose child
	// indices touch; anything else is a different structural operation.
	//
	// The walk is capped rather than following the run to its end: this builds
	// once per action menu, and a block of many sections would otherwise make
	// menu construction quadratic. Longer runs remain reachable by combining
	// the result again.
	const run: CombineSpec[] = [ordered[at]];
	const limit = Math.min(ordered.length, at + MAX_COMBINE_RUN);
	for (let next = at + 1; next < limit; next++) {
		const previous = run[run.length - 1];
		const candidate = ordered[next];
		if (!samePath(candidate.path, previous.path) || candidate.start !== previous.end) break;
		run.push(candidate);
	}
	if (run.length < 3) return []; // two is the ordinary pairwise combine

	const actions: ActionSpec[] = [];
	for (let length = 3; length <= run.length; length++) {
		const slice = run.slice(0, length);
		const last = slice[slice.length - 1];
		const expected = slice.map((spec) => spec.expected).join("");
		const mixed = combineNeedsMixed(slice.map((spec) => spec.key));
		actions.push({
			id: `combine-run-${length}`,
			label: `This and the next ${length - 1}${mixed ? " (merged as Markdown)" : ""}`,
			icon: "between-horizontal-start",
			run: () =>
				applyWithUndo(
					ctx,
					{
						op: "combineRun",
						path: [...slice[0].path],
						start: slice[0].start,
						end: last.end,
						expected,
						allowMixed: mixed,
					},
					`${length} sections combined`,
				),
		});
	}
	return actions;
}

const COMBINE_KIND_NOUN: Record<CombineKind, string> = {
	markdown: "section",
	callout: "callout",
	code: "code block",
};

/**
 * One action per direction, grouped under a single menu entry.
 *
 * There used to be a plain and an "as Markdown" variant side by side. For two
 * prose sections they produce byte-identical results — `allowMixed` is a
 * permission the reducer needs, not a second outcome — so the pair was a choice
 * that wasn't one. Where the permission *is* required the merge dissolves a
 * callout or fence into the section, and that consequence belongs in the label
 * rather than in a second item the user has to tell apart.
 */
function combineActions(region: HTMLElement, ctx: RenderCtx, target: RegionTarget): ActionSpec[] {
	const source = combineSpecFor(target);
	if (!source || !ctx.editable) return [];
	const indexed = ctx.combineNeighbors?.get(region);
	if (!indexed) return [];
	const neighbors = [
		{ destination: indexed.previous, direction: "previous" },
		{ destination: indexed.next, direction: "next" },
	].filter((entry): entry is { destination: CombineSpec; direction: string } => Boolean(entry.destination));
	return neighbors.map(({ destination, direction }) => {
		const where = direction === "previous" ? "above" : "below";
		const mixed = combineNeedsMixed([source.key, destination.key]);
		return {
			id: `combine-${direction}`,
			label: `With the ${COMBINE_KIND_NOUN[destination.key]} ${where}${mixed ? " (merged as Markdown)" : ""}`,
			icon: direction === "previous" ? "arrow-up-to-line" : "arrow-down-to-line",
			run: () =>
				applyWithUndo(
					ctx,
					combineOp(source, destination, mixed),
					mixed ? "Sections combined as Markdown" : "Sections combined",
				),
		};
	});
}

/** The single menu entry that owns every combine. Nesting them keeps a section
 * menu readable once callouts and fenced code became combinable: the direction
 * pair and every reachable run length would otherwise sit at the top level. */
function combineMenu(region: HTMLElement, ctx: RenderCtx, target: RegionTarget): ActionSpec[] {
	const runs = combineRunActions(region, ctx, target);
	if (runs.length) runs[0] = { ...runs[0], separatorBefore: true };
	const children = [...combineActions(region, ctx, target), ...runs];
	if (!children.length) return [];
	return [
		{
			id: "combine",
			label: "Combine",
			icon: "between-horizontal-start",
			separatorBefore: true,
			children,
			// Reached only if a surface renders this as a direct button; the menu
			// path opens the children instead.
			run: () => children[0].run(),
		},
	];
}

function sectionActions(region: HTMLElement, ctx: RenderCtx, target: RegionTarget): ActionSpec[] {
	const actions: ActionSpec[] = [copyAction(ctx, regionCopyControl(target, ctx))];
	if (target.logical) {
		if (ctx.editable)
			actions.push(
				{
					id: "edit",
					label: "Edit combined source",
					icon: "file-code",
					run: () => openQuickEdit(region, ctx, target),
				},
				{
					// A combined section is edited as one source region, exactly
					// like any other; there is no reason the larger editor should
					// be the one surface it cannot use.
					id: "lightbox",
					label: "Edit combined source in lightbox",
					icon: "maximize-2",
					run: () => openLightboxFor(ctx, target),
				},
				{
					id: "uncombine",
					label: "Uncombine section",
					icon: "separator-horizontal",
					run: () =>
						applyWithUndo(
							ctx,
							{ op: "uncombineSection", path: target.logical!.path },
							"Section uncombined",
						),
				},
			);
		actions.push(...combineMenu(region, ctx, target));
	} else if (ctx.editable) {
		const kind = classifySection(target.original);
		actions.push(
			{ id: "edit", label: "Edit source", icon: "file-code", run: () => openQuickEdit(region, ctx, target) },
			{
				id: "lightbox",
				label: "Edit source in lightbox",
				icon: "maximize-2",
				run: () => openLightboxFor(ctx, target),
			},
		);
		if (kind === "callout") {
			actions.push({
				id: "fields",
				label: "Edit callout fields…",
				icon: "megaphone",
				run: () => openCalloutEditor(ctx, target),
			});
		} else if (kind === "code") {
			actions.push({
				id: "fields",
				label: "Edit language and code…",
				icon: "file-code-2",
				run: () => openCodeBlockEditor(ctx, target),
			});
		}
		for (const destination of ["markdown", "callout", "code"] as const) {
			if (destination === kind) continue;
			actions.push({
				id: `convert-${destination}`,
				label: `Convert to ${sectionKindLabel(destination)}`,
				icon: destination === "markdown" ? "text" : destination === "callout" ? "megaphone" : "square-code",
				separatorBefore: actions.every((action) => !action.id.startsWith("convert-")),
				run: () => convertRegion(ctx, target, destination),
			});
		}
		actions.push(...combineMenu(region, ctx, target));
	}
	if (ctx.editable) {
		const fkey = foldKeyForRegion(target);
		actions.push(
			{
				id: "fold",
				label: "Fold this section",
				icon: "chevrons-down-up",
				separatorBefore: true,
				run: () => toggleFold(ctx, fkey),
			},
			{
				id: "delete",
				label: "Delete this section",
				icon: "trash-2",
				danger: true,
				separatorBefore: true,
				run: () => {
					const op: StructOp = target.logical
						? { op: "deleteNode", path: target.logical.path }
						: {
								op: "saveRegion",
								path: target.path,
								start: target.start,
								end: target.end,
								expected: target.original,
								text: "",
							};
					deleteWithUndo(ctx, op, "Section deleted");
				},
			},
		);
	}
	return filterSectionActions(actions, ctx.hiddenSectionActions);
}

function populateSectionMenu(menu: Menu, region: HTMLElement, ctx: RenderCtx, target: RegionTarget): void {
	populateActionMenu(menu, sectionActions(region, ctx, target));
}

function renderRegion(
	el: HTMLElement,
	ctx: RenderCtx,
	target: RegionTarget,
	autoOpen: boolean,
	sole = false,
): HTMLElement {
	const region = el.createDiv({ cls: `mica-region ${sole ? "is-sole" : ""}` });
	const combine = combineSpecFor(target);
	if (combine) {
		const combineRegion = region as CombineTargetElement;
		combineRegion.micaCombine = combine;
		ctx.combineTargets?.push(combineRegion);
	}
	const logicalIndex = target.logical?.path[target.logical.path.length - 1];
	if (logicalIndex !== undefined) region.setAttribute("data-mica-idx", String(logicalIndex));
	else if (target.start < target.end) region.setAttribute("data-mica-idx", String(target.start));
	const classified = target.logical ? "markdown" : classifySection(target.original);
	const inspectKind = classified === "markdown" ? "section" : classified;
	markInspectable(
		region,
		ctx,
		target.logical
			? `${inspectKind}:${target.logical.path.join(".")}`
			: `${inspectKind}:${target.path.join(".")}:${target.start}-${target.end}`,
	);
	paintRegionView(region, ctx, target);

	if (ctx.editable) {
		const guard = (e: Event): boolean => !(e.target as HTMLElement).closest(INTERACTIVE);
		region.addEventListener("click", (e) => {
			if (!guard(e) || region.hasClass("is-editing")) return;
			e.preventDefault();
			e.stopPropagation();
			if (region.hasClass("is-folded")) {
				toggleFold(ctx, foldKeyForRegion(target));
				return;
			}
			if (!target.original.trim()) {
				// Empty space offers the full palette (text / callout / code / groups).
				showInsertMenu(ctx, target.path, target.start, e, () => openQuickEdit(region, ctx, target));
				return;
			}
			if (e.ctrlKey || e.metaKey) openLightboxFor(ctx, target);
			else openSectionEditor(region, ctx, target);
		});
		region.addEventListener("contextmenu", (e) => {
			if (region.hasClass("is-editing")) return;
			e.preventDefault();
			const menu = ownMenu(ctx, new Menu());
			populateSectionMenu(menu, region, ctx, target);
			menu.showAtMouseEvent(e);
		});
	}

	// A surviving draft for this region reopens the editor seamlessly.
	const draft = ctx.ui?.draft;
	if (ctx.editable && draft && draft.key === draftKey(target)) {
		queueMicrotask(() => openQuickEdit(region, ctx, { ...target, original: draft.expected }, draft.text));
		return region;
	}
	if (autoOpen && ctx.editable) queueMicrotask(() => openQuickEdit(region, ctx, target));
	return region;
}

/**
 * Callouts nested INSIDE a callout are text, not structure — but they still
 * deserve tools. Each rendered `.callout .callout` is zipped (document
 * order) with its source line range; edit/delete/drag all run as guarded
 * text surgery on the parent region.
 */
function wireNestedCallouts(
	view: HTMLElement,
	ctx: RenderCtx,
	target: RegionTarget,
	nested: readonly NestedCallout[],
): void {
	if (!nested.length) return;
	const rendered = Array.from(view.querySelectorAll<HTMLElement>(".callout .callout"));
	nested.forEach((nc, i) => {
		const el = rendered[i];
		if (!el) return;
		el.addClass("mica-nested-callout");
		const tools = el.createDiv({ cls: "mica-region-tools mica-nested-tools" });
		const stop = (e: Event): void => e.stopPropagation();
		const nestedText = (): string => dedentNested(target.original, nc);
		const copy: CopyControl = {
			kind: "nested-callout",
			label: "Copy nested callout",
			notice: "Nested callout copied.",
			path: [...target.path, target.start, i],
			target: () => ({ text: nestedText() }),
		};
		const without = (): string => spliceLines(target.original, nc.startLine, nc.endLine, null);
		if (ctx.editable) {
			const grip = iconButton(tools, "mica-region-grip", "grip-vertical", "Drag this callout out");
			grip.addEventListener("click", stop);
			makeDraggable(
				grip,
				{
					kind: "region",
					fromPath: target.path,
					text: nestedText,
					virtualSplice: {
						path: target.path,
						start: target.start,
						end: target.end,
						expected: target.original,
						without,
						insertCount: () => parseBlock(nestedText()).children.length,
					},
				},
				target.path,
				(op) => ctx.editable?.apply(op),
				el,
			);
		}
		entityMenu(
			tools,
			ctx,
			() => {
				const actions: ActionSpec[] = [copyAction(ctx, copy)];
				if (!ctx.editable) return actions;
				actions.push({
					id: "edit",
					label: "Edit this callout",
					icon: "maximize-2",
					run: () => {
						const parsed = parseCallout(nestedText());
						if (!parsed) return;
						openCalloutEditorFor(ctx, parsed, (rebuilt) => {
							const next = spliceLines(
								target.original,
								nc.startLine,
								nc.endLine,
								requoteOnce(rebuilt).trimEnd(),
							);
							if (next === target.original) return;
							const accepted =
								ctx.editable?.apply({
									op: "saveRegion",
									path: target.path,
									start: target.start,
									end: target.end,
									expected: target.original,
									text: next,
								}) ?? false;
							if (!accepted)
								new Notice(
									"Mica: the callout changed while you were editing. Your edit is still open.",
								);
							return accepted;
						});
					},
				});
				actions.push({
					id: "delete",
					label: "Delete this callout",
					icon: "trash-2",
					danger: true,
					separatorBefore: true,
					run: () =>
						deleteWithUndo(
							ctx,
							{
								op: "saveRegion",
								path: target.path,
								start: target.start,
								end: target.end,
								expected: target.original,
								text: without(),
							},
							"Nested callout deleted",
						),
				});
				return actions;
			},
			"Nested callout actions",
		);
	});
}

/**
 * Add first-class controls to fenced code that lives inside a callout's quoted
 * source. Source ranges remain authoritative; DOM nodes are used only when
 * Obsidian produced an unambiguous one-to-one list of native `<pre>` renders.
 * Community processors that replace or add code DOM therefore degrade safely
 * to the parent callout editor instead of receiving controls for the wrong
 * source span.
 */
function wireNestedCodeBlocks(
	view: HTMLElement,
	ctx: RenderCtx,
	target: RegionTarget,
	nested: readonly NestedCodeBlock[],
): void {
	if (!nested.length) return;
	const rendered = Array.from(view.querySelectorAll<HTMLElement>("pre"));
	if (rendered.length !== nested.length) return;

	nested.forEach((code, i) => {
		const pre = rendered[i];
		if (!pre) return;
		const host = pre.closest<HTMLElement>(".el-pre") ?? pre.parentElement;
		if (!host || host.closest(".mica-region") !== view.parentElement) return;
		host.addClass("mica-nested-code");
		const tools = host.createDiv({ cls: "mica-region-tools mica-nested-tools mica-nested-code-tools" });
		const nestedText = (): string => materializeQuotedSection(target.original, code);
		const copy: CopyControl = {
			kind: "nested-code",
			label: "Copy nested code block",
			notice: "Nested code block copied.",
			path: [...target.path, target.start, i],
			target: () => ({ text: nestedText() }),
		};
		const without = (): string => spliceQuotedSection(target.original, code, null);
		if (ctx.editable) {
			const grip = iconButton(tools, "mica-region-grip", "grip-vertical", "Drag this code block out");
			grip.addEventListener("click", (event) => event.stopPropagation());
			makeDraggable(
				grip,
				{
					kind: "region",
					fromPath: target.path,
					text: nestedText,
					virtualSplice: {
						path: target.path,
						start: target.start,
						end: target.end,
						expected: target.original,
						without,
						insertCount: () => parseBlock(nestedText()).children.length,
					},
				},
				target.path,
				(op) => ctx.editable?.apply(op),
				host,
			);
		}
		const parsed = parseCodeFence(nestedText());
		entityMenu(
			tools,
			ctx,
			() => {
				const actions: ActionSpec[] = [copyAction(ctx, copy)];
				if (!ctx.editable) return actions;
				if (parsed)
					actions.push({
						id: "edit",
						label: "Edit this code block",
						icon: "file-code-2",
						run: () => {
							openCodeBlockEditorFor(ctx, parsed, (rebuilt) => {
								// Saving an untouched nested editor must be a byte-for-byte no-op;
								// requoting is needed only after an actual structured change.
								if (rebuilt === nestedText()) return true;
								const next = spliceQuotedSection(target.original, code, rebuilt);
								if (next === target.original) return true;
								const accepted =
									ctx.editable?.apply({
										op: "saveRegion",
										path: target.path,
										start: target.start,
										end: target.end,
										expected: target.original,
										text: next,
									}) ?? false;
								if (!accepted)
									new Notice(
										"Mica: the code block changed while you were editing. Your edit is still open.",
									);
								return accepted;
							});
						},
					});
				actions.push({
					id: "delete",
					label: "Delete this code block",
					icon: "trash-2",
					danger: true,
					separatorBefore: true,
					run: () =>
						deleteWithUndo(
							ctx,
							{
								op: "saveRegion",
								path: target.path,
								start: target.start,
								end: target.end,
								expected: target.original,
								text: without(),
							},
							"Nested code block deleted",
						),
				});
				return actions;
			},
			"Nested code block actions",
		);
	});
}

function paintRegionView(region: HTMLElement, ctx: RenderCtx, target: RegionTarget): void {
	const wasEditing = region.hasClass("is-editing");
	region.empty();
	region.removeClass("is-editing", "has-empty-invitation");
	if (wasEditing) ctx.syncCellEditorState?.(region);
	region.toggleClass("is-editable", Boolean(ctx.editable));
	const fkey = foldKeyForRegion(target);
	if (ctx.ui?.folded.has(fkey) && target.original.trim()) {
		renderFoldBar(region, ctx, fkey, target.logical ? "group" : "text", foldSummary(target.original), {
			path: target.logical?.path ?? target.path,
			region: target.logical ? undefined : { start: target.start, end: target.end },
			combine: combineSpecFor(target) ?? undefined,
			itemEl: region,
			text: target.logical?.source ?? target.original,
			copy: regionCopyControl(target, ctx),
		});
		return;
	}
	region.removeClass("is-folded");
	const view = region.createDiv({ cls: "mica-md" });
	if (target.original.trim()) {
		renderMarkdown(target.original, view, ctx);
		const tools = region.createDiv({ cls: "mica-region-tools" });
		if (ctx.editable) {
			const grip = iconButton(tools, "mica-region-grip", "grip-vertical", "Drag to move · click text to edit");
			grip.addEventListener("click", (e) => e.stopPropagation());
			makeDraggable(
				grip,
				target.logical
					? {
							kind: "group",
							fromPath: target.logical.path,
							combine: combineSpecFor(target) ?? undefined,
							text: target.logical.source,
						}
					: {
							kind: "region",
							fromPath: target.path,
							region: { start: target.start, end: target.end },
							combine: combineSpecFor(target) ?? undefined,
							text: target.original,
						},
				target.logical?.path ?? target.path,
				(op) => applyDragOp(ctx, op),
				region,
			);
		}
		entityMenu(tools, ctx, () => sectionActions(region, ctx, target), "Section actions");
		const nested = findNestedSections(target.original);
		wireNestedCallouts(view, ctx, target, nested.callouts);
		wireNestedCodeBlocks(view, ctx, target, nested.codeBlocks);
	} else if (ctx.editable) {
		region.addClass("has-empty-invitation");
		const ghost = view.createDiv({ cls: "mica-ghost" });
		setIcon(ghost.createSpan({ cls: "mica-ghost-icon" }), "plus");
		ghost.createSpan({ cls: "mica-ghost-label", text: "Add…" });
	}
}

/**
 * A slim hover zone between siblings: insert tabs / grid / callout / code /
 * text exactly here — the "can't put prose between two groups" fix.
 */
function renderInsertZone(el: HTMLElement, ctx: RenderCtx, path: number[], at: number, tail = false): void {
	const zone = el.createDiv({ cls: `mica-insert-zone ${tail ? "is-tail" : ""}` });
	const line = zone.createDiv({ cls: "mica-insert-line" });
	void line;
	const btn = iconButton(zone, "mica-insert-plus", "plus", "Insert here…");
	btn.addEventListener("click", (e) => {
		e.stopPropagation();
		showInsertMenu(ctx, path, at, e, undefined, tail);
	});
}

/** The node at a root-relative child-index path (null when it dead-ends). */
function nodeAtPath(nodes: readonly MicaNode[], path: readonly number[]): MicaNode | null {
	let cur: MicaNode | null = null;
	let list: readonly MicaNode[] = nodes;
	for (const idx of path) {
		cur = list[idx] ?? null;
		if (!cur) return null;
		list = cur.kind === "container" ? cur.children : [];
	}
	return cur;
}

// ---------------------------------------------------------------------------
// Containers
// ---------------------------------------------------------------------------

function renderContainer(node: Container, el: HTMLElement, ctx: RenderCtx, path: number[]): void {
	if (node.name === "tabs") {
		renderTabs(node, el, ctx, path);
	} else if (node.name === "grid") {
		renderGrid(node, el, ctx, path);
	} else if (node.name === "section") {
		renderLogicalSection(node, el, ctx, path);
	} else {
		const box = el.createDiv({ cls: `mica-${node.name}` });
		renderNodes(node.children, box, ctx, path, { autoOpen: takeRegionReveal(ctx, path) });
	}
}

function renderLogicalSection(node: Container, el: HTMLElement, ctx: RenderCtx, path: number[]): void {
	const source = serializeCst({ children: [node] });
	const body = serializeCst({ children: node.children });
	const region = renderRegion(
		el,
		ctx,
		{
			path,
			start: 0,
			end: node.children.length,
			original: body,
			logical: { path, source, node },
		},
		false,
	);
	region.addClass("mica-logical-section");
}

// A group can appear simultaneously in the note, a split and its history inspector.
let tabGroupSerial = 0;

function mountTabChip(
	parent: HTMLElement,
	ctx: RenderCtx,
	title: string,
	attr: Record<string, string>,
	options: { icon?: string | null; grip?: boolean } = {},
) {
	const chip = parent.createDiv({ cls: "mica-tab-chip" });
	const button = chip.createEl("button", { cls: "clickable-icon mica-tab-btn", attr: { type: "button", ...attr } });
	if (options.grip)
		setIcon(
			button.createSpan({ cls: "mica-tab-grip", attr: { "aria-hidden": "true", title: "Drag to reorder" } }),
			"grip-vertical",
		);
	if (options.icon)
		setMicaIcon(
			button.createSpan({ cls: "mica-tab-icon" }),
			options.icon,
			ctx.chip?.plugin.settings.enabledIconPacks ?? [],
		);
	button.createSpan({ cls: "mica-tab-title", text: title, attr: { dir: "auto" } });
	return { chip, button };
}

function tabCopyControl(tab: Container, path: number[], title: string): CopyControl {
	return {
		kind: "tab",
		label: `Copy tab “${title}” contents`,
		notice: "Tab copied.",
		path,
		target: { nodes: [tab] },
	};
}

function mountTabMenu(
	ctx: RenderCtx,
	chip: HTMLElement,
	button: HTMLButtonElement,
	actions: () => readonly ActionSpec[],
) {
	chip.addClass("mica-chip-copyable");
	const menu = entityMenu(chip, ctx, actions, "Tab actions", "mica-chip-menu", {
		menuOnly: true,
		className: ctx.showTabActionMenuOnHover === false ? "mica-tab-menu-hidden" : "mica-tab-menu-hover",
	});
	if (!menu) return;
	const launcher = menu.element.querySelector<HTMLButtonElement>('[data-mica-responsive-role="overflow"]');
	launcher?.setAttribute("tabindex", "-1");
	button.setAttribute("aria-keyshortcuts", "Shift+F10");
	button.addEventListener("keydown", (event) => {
		if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
		event.preventDefault();
		event.stopPropagation();
		launcher?.click();
	});
	chip.addEventListener("contextmenu", (event) => {
		if (chip.querySelector(".mica-rename")) return;
		event.preventDefault();
		event.stopPropagation();
		menu.openContext(event, button);
	});
}

function renderTabs(node: Container, el: HTMLElement, ctx: RenderCtx, path: number[]): void {
	const wrap = el.createDiv({ cls: "mica-tabs" });
	markInspectable(wrap, ctx, `tabs:${path.join(".")}`);
	wrap.setAttribute("data-mica-idx", String(path[path.length - 1] ?? 0));
	wrap.setAttribute("data-mica-node", path.join("."));
	const tkey = nodeFoldKey(path);
	if (ctx.ui?.folded.has(tkey)) {
		const n = node.children.filter((c) => c.kind === "container" && c.name === "tab").length;
		renderFoldBar(wrap, ctx, tkey, "app-window", `Tabs · ${n}`, {
			path,
			itemEl: wrap,
			text: serializeCst({ children: [node] }),
			copy: {
				kind: "tabs",
				label: "Copy tab group contents",
				notice: "Tab group copied.",
				path,
				target: { nodes: [node] },
			},
			unfoldLabel: "Unfold this tab group",
		});
		return;
	}
	const navOuter = wrap.createDiv({ cls: "mica-tab-nav-outer" });
	// A native nav is a valid tablist and owns scrolling even in Reading themes
	// that force overflow: visible on every Markdown div.
	const nav = navOuter.createEl("nav", { cls: "mica-tab-nav", attr: { role: "tablist", "aria-label": "Tabs" } });
	const groupId = "mica-tabs-" + ++tabGroupSerial;
	nav.setAttribute("data-mica-container", "tab");
	nav.setAttribute("data-path", path.join("."));
	nav.setAttribute("data-len", String(node.children.length));
	nav.setAttribute("data-axis", "x");
	const panels = wrap.createDiv({ cls: "mica-tab-panels" });
	const tabs = node.children
		.map((c, idx) => ({ c, idx }))
		.filter((x) => x.c.kind === "container" && x.c.name === "tab");

	let revealTab = -1;
	const r = ctx.ui?.reveal;
	if (r && r.kind === "tab-edit" && prefixOf(path, r.path)) {
		revealTab = r.path[r.path.length - 1];
		ctx.ui!.reveal = null;
	}
	const pk = pathKey(path);
	let active = revealTab >= 0 ? tabs.findIndex((x) => x.idx === revealTab) : (ctx.ui?.active.get(pk) ?? 0);
	if (active >= tabs.length) active = tabs.length - 1;
	if (active < 0) active = 0;

	const btns: HTMLButtonElement[] = [];
	const panelEls: HTMLElement[] = [];
	const labels: TabChoice[] = [];
	const tabCopies: CopyControl[] = [];
	const setSelected = (k: number, selected: boolean): void => {
		btns[k].toggleClass("is-active", selected);
		if (btns[k].getAttribute("role") === "tab") btns[k].setAttribute("aria-selected", String(selected));
		else if (selected) btns[k].setAttribute("aria-current", "true");
		else btns[k].removeAttribute("aria-current");
		btns[k].tabIndex = selected ? 0 : -1;
		panelEls[k].toggleClass("is-active", selected);
	};
	const activate = (k: number, focus = false): void => {
		if (active !== k) {
			setSelected(active, false);
			setSelected(k, true);
		}
		active = k;
		ctx.ui?.active.set(pk, k);
		const path = btns[k]?.dataset.micaTab;
		if (path)
			btns[k].dispatchEvent(
				new CustomEvent("mica-dock-selection", {
					bubbles: true,
					detail: `tab:${path.replaceAll(",", ".")}`,
				}),
			);
		if (!ctx.buildingCombineIndex) ctx.rebuildCombineIndex?.();
		if (focus) btns[k]?.focus({ preventScroll: true });
		revealTabButton(nav, btns[k]);
	};

	tabs.forEach((x, k) => {
		const tab = x.c as Container;
		const [display] = splitTitleAttrs(tab.title);
		const title = display || `Tab ${k + 1}`;
		const id = groupId + "-" + k;
		const fullPath = [...path, x.idx];
		const { chip, button: btn } = mountTabChip(
			nav,
			ctx,
			title,
			{
				role: "tab",
				id,
				"aria-controls": id + "-panel",
				"data-mica-tab": fullPath.join(","),
				"data-position": String(k + 1),
			},
			{ icon: titleAttr(tab.title, "icon"), grip: Boolean(ctx.editable) },
		);
		markInspectable(chip, ctx, `tab:${fullPath.join(".")}`);
		chip.setAttribute("data-mica-idx", String(x.idx));
		labels.push({ title });
		btn.addEventListener("click", () => activate(k));
		const tabCopy = tabCopyControl(tab, fullPath, title);
		tabCopies.push(tabCopy);
		mountTabMenu(ctx, chip, btn, () => tabActions(ctx, path, x.idx, display, tab.title, chip, btn, tabCopy));

		if (ctx.editable) {
			chip.addClass("mica-chip-editable");
			btn.addEventListener("dblclick", (e) => {
				e.preventDefault();
				startRename(chip, btn, ctx, path, x.idx, display, tab.title);
			});
			makeDraggable(chip, "tab", [...path, x.idx], (op) => ctx.editable?.apply(op), chip);
			const pendingRename = ctx.ui?.tabRename;
			if (pendingRename && pendingRename.path === path.join(".") && pendingRename.index === x.idx) {
				queueMicrotask(() => {
					if (chip.isConnected && !chip.querySelector(".mica-rename"))
						startRename(chip, btn, ctx, path, x.idx, display, tab.title, true);
				});
			}
			// Keyboard reorder: Alt+←/→ moves the focused tab.
			btn.addEventListener("keydown", (e) => {
				if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
				e.preventDefault();
				e.stopPropagation();
				const target = e.key === "ArrowLeft" ? x.idx - 1 : x.idx + 2;
				if (target < 0) return;
				ctx.editable?.apply({ op: "moveNode", from: [...path, x.idx], toParent: path, toIndex: target });
			});
		}
		const panel = panels.createDiv({
			cls: "mica-tab-panel",
			attr: { role: "tabpanel", id: id + "-panel", "aria-labelledby": id },
		});
		// The chip already numbers this tab; the panel only takes the outline.
		markInspectable(panel, ctx, `tab:${[...path, x.idx].join(".")}`, false);
		// Reading themes may force every Markdown div to have visible overflow.
		// The content cap and any nested rail need the actual semantic scroller.
		const body = panel.createEl("section", { cls: "mica-tab-body" });
		markGroupContainer(body, [...path, x.idx], tab.children.length);
		// A freshly inserted tab is ACTIVATED but never auto-opens an editor —
		// its empty body offers the "+ Add…" menu instead.
		renderNodes(tab.children, body, ctx, [...path, x.idx], { insert: true });
		btns.push(btn);
		panelEls.push(panel);
		setSelected(k, k === active);
	});

	if (ctx.editable) {
		iconButton(nav, "mica-add mica-tab-add", "plus", "Add a tab").addEventListener("click", () =>
			ctx.editable?.apply({ op: "insertTab", path, at: node.children.length }),
		);
	}
	const sticky = navOuter.createDiv({ cls: "mica-tab-nav-sticky" });
	const ui = ctx.ui;
	const block = wrap.closest<HTMLElement>(".mica");
	const navigationTabs = ctx.nestedTabsByGroup?.get(pk);
	mountTabNavigation(ctx.app, ctx.component, {
		group: wrap,
		index:
			ui && !ctx.inspection
				? {
						enabled: ui.sideIndexes?.has(pk) ?? false,
						remember: (enabled) => {
							if (enabled) (ui.sideIndexes ??= new Set()).add(pk);
							else ui.sideIndexes?.delete(pk);
						},
						nested:
							block && navigationTabs?.length
								? () => {
										// Raw render paths are not tab identities. An edit
										// can put another tab in the same slot.
										const source = ctx.renderedSource;
										const overrides =
											source !== undefined && ui.sideIndexDisclosure?.source === source
												? ui.sideIndexDisclosure.overrides
												: new Map<string, boolean>();
										if (source !== undefined) ui.sideIndexDisclosure = { source, overrides };
										return mountNestedTabIndex(
											nav,
											path,
											navigationTabs,
											btns,
											block,
											overrides,
											(parent, { title, path: childPath, choice }) => {
												const tab = choice ? nodeAtPath(ctx.rootNodes ?? [], childPath) : null;
												const { chip, button } = mountTabChip(
													parent,
													ctx,
													title,
													choice?.context
														? { "aria-label": `${title}, ${choice.context}` }
														: {},
													{
														icon:
															tab?.kind === "container"
																? titleAttr(tab.title, "icon")
																: undefined,
													},
												);
												button.addEventListener("click", () =>
													revealNode(ctx, block, {
														path: childPath,
														kind: choice ? "tab" : "tabs",
													}),
												);
												if (tab?.kind === "container" && tab.name === "tab") {
													const [authored] = splitTitleAttrs(tab.title);
													const copy = tabCopyControl(tab, childPath, title);
													mountTabMenu(ctx, chip, button, () =>
														tabActions(
															ctx,
															childPath.slice(0, -1),
															childPath[childPath.length - 1],
															authored,
															tab.title,
															chip,
															button,
															copy,
														),
													);
												}
												return { chip, button };
											},
										);
									}
								: undefined,
					}
				: undefined,
		nav,
		sticky,
		labels,
		active: () => active,
		buttons: btns,
		panels: panelEls,
		choose: (index) => activate(index, true),
	});
	const groupCopy: CopyControl = {
		kind: "tabs",
		label: "Copy tab group contents",
		notice: "Tab group copied.",
		path,
		target: { nodes: [node] },
	};
	if (ctx.editable) {
		const grip = iconButton(sticky, "mica-group-grip", "grip-vertical", "Drag to move this tab group");
		makeDraggable(
			grip,
			{ kind: "group", fromPath: path, text: serializeCst({ children: [node] }) },
			path,
			(op) => ctx.editable?.apply(op),
			wrap,
		);
	}
	entityMenu(
		sticky,
		ctx,
		() => {
			const copyGroup = copyAction(ctx, groupCopy);
			const currentTab = tabCopies[active];
			const actions: ActionSpec[] = [
				currentTab
					? {
							...copyGroup,
							label: "Copy tab or tab group…",
							children: [copyAction(ctx, currentTab), copyGroup],
						}
					: copyGroup,
			];
			if (ctx.editable)
				actions.push(
					{
						id: "fold",
						label: "Fold this tab group",
						icon: "chevrons-down-up",
						run: () => toggleFold(ctx, tkey),
					},
					{
						id: "delete",
						label: "Delete tab group",
						icon: "trash-2",
						danger: true,
						separatorBefore: true,
						run: () => deleteWithUndo(ctx, { op: "deleteNode", path }, "Tab group deleted"),
					},
				);
			return actions;
		},
		"Tab group actions",
	);

	nav.addEventListener("keydown", (ev: KeyboardEvent) => {
		if (ev.target instanceof Element && ev.target.closest(".mica-side-nested,.mica-side-disclosure")) return;
		if (ev.target instanceof HTMLInputElement && ev.target.classList.contains("mica-rename")) return;
		if (ev.altKey) return; // Alt+arrows = reorder (handled on the chip)
		const current = active;
		if (!btns.length) return;
		const last = btns.length - 1;
		const vertical = nav.dataset.axis === "y";
		const next =
			ev.key === (vertical ? "ArrowDown" : "ArrowRight")
				? (current + 1) % btns.length
				: ev.key === (vertical ? "ArrowUp" : "ArrowLeft")
					? (current + last) % btns.length
					: ev.key === "Home"
						? 0
						: ev.key === "End"
							? last
							: -1;
		if (next < 0) return;
		ev.preventDefault();
		ev.stopPropagation();
		activate(next, true);
	});

	if (btns.length) activate(active, revealTab >= 0);
}

function tabActions(
	ctx: RenderCtx,
	path: number[],
	idx: number,
	display: string,
	originalTitle: string,
	chip: HTMLElement,
	button: HTMLElement,
	copy: CopyControl,
): ActionSpec[] {
	const actions: ActionSpec[] = [copyAction(ctx, copy)];
	if (ctx.inspection) {
		// The keyboard- and touch-reachable way to select the tab itself, since a
		// plain activation of its chip navigates instead.
		const key = `tab:${[...path, idx].join(".")}`;
		const selected = (ctx.inspection.selectedKeys ?? [ctx.inspection.selectedKey ?? "block:"]).includes(key);
		actions.push({
			id: "inspect-select",
			label: selected ? "Remove this tab from the comparison" : "Add this tab to the comparison",
			icon: selected ? "square-minus" : "square-plus",
			run: () => ctx.inspection?.onSelect(key, { toggle: true, range: false, additive: false }),
		});
	}
	if (!ctx.editable) return actions;
	actions.push(
		{
			id: "rename",
			label: "Rename",
			icon: "pencil",
			run: () => startRename(chip, button, ctx, path, idx, display, originalTitle),
		},
		{
			id: "icon",
			label: "Set icon…",
			icon: "smile",
			run: () => {
				const picker = openIconPicker({
					app: ctx.app,
					title: `Choose an icon for ${display || `Tab ${idx + 1}`}`,
					// Only packs the user turned on; an empty list keeps the
					// picker to Obsidian's built-in icons and makes no requests.
					enabledPacks: ctx.chip?.plugin.settings.enabledIconPacks ?? [],
					current: titleAttr(originalTitle, "icon"),
					onChoose: (value) =>
						ctx.editable?.apply({ op: "setTabAttr", path, index: idx, key: "icon", value }),
				});
				ctx.component.register(() => picker.close());
			},
		},
		{
			id: "duplicate",
			label: "Duplicate",
			icon: "copy-plus",
			run: () => ctx.editable?.apply({ op: "duplicateNode", path: [...path, idx] }),
		},
		{
			id: "delete",
			label: "Delete",
			icon: "trash-2",
			danger: true,
			separatorBefore: true,
			run: () => deleteWithUndo(ctx, { op: "deleteTab", path, index: idx }, "Tab deleted"),
		},
	);
	return actions;
}

function startRename(
	chip: HTMLElement,
	btn: HTMLElement,
	ctx: RenderCtx,
	path: number[],
	index: number,
	display: string,
	_fullTitle: string,
	resume = false,
): void {
	if (chip.querySelector(".mica-rename")) return;
	const ownerDocument = chip.ownerDocument;
	const ownerWindow = chip.win;
	const pathKey = path.join(".");
	if (ctx.ui && !resume) {
		ctx.ui.tabRename = { path: pathKey, index, display, value: display };
	}
	const pending = ctx.ui?.tabRename;
	btn.setCssStyles({ display: "none" });
	const input = chip.createEl("input", { cls: "mica-rename", attr: { type: "text" } });
	input.value = pending?.path === pathKey && pending.index === index ? pending.value : display;
	input.focus();
	input.select();
	let done = false;
	let composing = false;
	const stop = (): void => {
		ownerDocument.removeEventListener("pointerdown", onOutside, true);
		input.removeEventListener("blur", commit);
		input.removeEventListener("compositionstart", onCompositionStart);
		input.removeEventListener("compositionend", onCompositionEnd);
	};
	const close = (endSession = true): void => {
		if (endSession && ctx.ui?.tabRename?.path === pathKey && ctx.ui.tabRename.index === index)
			ctx.ui.tabRename = undefined;
		input.remove();
		btn.setCssStyles({ display: "" });
	};
	const commit = (): void => {
		if (done) return;
		done = true;
		stop();
		const title = input.value.trim() || "Tab";
		close();
		if (title === (display || "Tab")) return;
		ctx.editable?.apply({ op: "renameTab", path, index, title });
	};
	const cancel = (): void => {
		if (done) return;
		done = true;
		stop();
		close();
	};
	// Clicking a non-focusable surface never fires blur — commit explicitly.
	const onOutside = (ev: PointerEvent): void => {
		if (ev.target !== input) commit();
	};
	const onCompositionStart = (): void => {
		composing = true;
	};
	const onCompositionEnd = (): void => {
		composing = false;
	};
	const detachForRender = (): void => {
		if (done) return;
		done = true;
		stop();
		close(false);
		// A normal widget replacement resumes synchronously from BlockUi. If no
		// replacement appears, discard the provisional session instead of
		// reopening it after an editor/view lifecycle change.
		let attempts = 0;
		const expireIfOrphaned = (): void => {
			const active = ctx.ui?.tabRename;
			if (active?.path !== pathKey || active.index !== index) return;
			if (ownerDocument.querySelector(".mica-tab-chip .mica-rename")) return;
			if (++attempts < 120) {
				ownerWindow.requestAnimationFrame(expireIfOrphaned);
				return;
			}
			ctx.ui!.tabRename = undefined;
		};
		ownerWindow.requestAnimationFrame(expireIfOrphaned);
	};
	ctx.component.register(detachForRender);
	ownerDocument.addEventListener("pointerdown", onOutside, true);
	input.addEventListener("input", () => {
		const active = ctx.ui?.tabRename;
		if (active?.path === pathKey && active.index === index) active.value = input.value;
	});
	input.addEventListener("compositionstart", onCompositionStart);
	input.addEventListener("compositionend", onCompositionEnd);
	input.addEventListener("keydown", (e) => {
		// The temporary text field owns its navigation keys. In particular,
		// Left/Right/Home/End must move the caret rather than bubbling to the
		// tablist's roving-focus handler.
		e.stopPropagation();
		if (e.key === "Enter" && !composing && !e.isComposing) {
			e.preventDefault();
			commit();
		} else if (e.key === "Escape") {
			e.preventDefault();
			cancel();
		}
	});
	input.addEventListener("blur", commit);
}

/**
 * Draggable dividers between grid columns. Dragging rebalances the two
 * adjacent columns' fr fractions live; release persists `colw` into the
 * grid's header via the shared reducer (double-click resets to equal).
 */
/** Write the grid's row template: per-row MIN heights, `null` = content. */
function applyRowTemplate(grid: HTMLElement, rows: (number | null)[]): void {
	if (rows.some((h) => h !== null)) {
		grid.style.gridTemplateRows = rows.map((h) => (h ? `minmax(${h}px, auto)` : "auto")).join(" ");
	} else {
		grid.style.removeProperty("grid-template-rows");
	}
}

/** Serialize row heights for the header attr (trailing autos trimmed). */
function rowhValue(rows: (number | null)[]): string | null {
	const trimmed = [...rows];
	while (trimmed.length && trimmed[trimmed.length - 1] === null) trimmed.pop();
	if (!trimmed.length) return null;
	return trimmed.map((h) => (h === null ? "auto" : String(h))).join(",");
}

function mountGridResizers(
	grid: HTMLElement,
	ctx: RenderCtx,
	path: number[],
	cols: number,
	widths: number[],
	rowHeights: (number | null)[],
): void {
	const strips: HTMLElement[] = [];
	const rowStrips: HTMLElement[] = [];
	// The direct cells are fixed for this mount — any structural change
	// re-renders the whole block — so query once, not per layout pass.
	const cells = Array.from(grid.querySelectorAll<HTMLElement>(":scope > .mica-cell"));
	const rowCount = Math.ceil(cells.length / cols);
	let layoutHandles: () => void = () => {};
	const layout = (): void => {
		if (!grid.isConnected) return;
		layoutHandles();
		const g = grid.getBoundingClientRect();
		// Roll the rect reads: boundary b shares cells[b] with boundary b+1.
		let right = cells[0]?.getBoundingClientRect();
		for (let b = 1; b < cols; b++) {
			const strip = strips[b - 1];
			const left = right;
			right = cells[b]?.getBoundingClientRect();
			if (!left || !right || right.left <= left.right - 1) {
				strip.setCssStyles({ display: "none" }); // boundary has no cells yet
				continue;
			}
			strip.setCssStyles({ display: "" });
			strip.style.left = `${(left.right + right.left) / 2 - g.left - 4}px`;
		}
		// Row boundaries: the first cell of each row carries the row's box.
		for (let r = 0; r + 1 < rowCount; r++) {
			const strip = rowStrips[r];
			const above = cells[r * cols]?.getBoundingClientRect();
			const below = cells[(r + 1) * cols]?.getBoundingClientRect();
			if (!above || !below || below.top <= above.bottom - 1) {
				strip.setCssStyles({ display: "none" });
				continue;
			}
			strip.setCssStyles({ display: "" });
			strip.style.top = `${(above.bottom + below.top) / 2 - g.top - 4}px`;
		}
	};
	const live = (w: number[]): void => {
		grid.style.gridTemplateColumns = w.map((x) => `minmax(0, ${x.toFixed(3)}fr)`).join(" ");
	};

	// The ⊕ pill is the ONE click-to-add target; the strip itself only ever
	// resizes (drag) or resets (double-click) — a bare strip click did both
	// jobs before and the first click of a double-click inserted a column.
	// Activation is pointer-captured with a movement tolerance: a native
	// click dies when the pointer drifts a few pixels between down and up,
	// which read as "the button just didn't trigger".
	const plusPill = (strip: HTMLElement, tip: string, run: () => void): void => {
		const pill = iconButton(strip, "mica-boundary-plus", "plus", tip);
		// Pointer-gesture activation: capture keeps the pointerup on the pill
		// so a few pixels of drift still count as a click (a native click
		// dies on any drift — "the button just didn't trigger"), while >8px
		// is a deliberate move and does nothing. The click handler is only
		// the programmatic fallback (a real gesture already ran or was a
		// drift-reject; either way the click must not double-fire).
		let pointerGesture = false;
		let ran = false;
		pill.addEventListener("click", (e) => {
			e.stopPropagation(); // edge strips also listen for click
			if (!pointerGesture && !ran) run();
			pointerGesture = false;
			ran = false;
		});
		pill.addEventListener("pointerdown", (e) => {
			pointerGesture = true;
			ran = false;
			e.stopPropagation(); // never arm the strip's resize
			e.preventDefault();
			try {
				pill.setPointerCapture(e.pointerId);
			} catch {
				// Synthetic events carry no active pointer — capture is moot.
			}
			const sx = e.clientX;
			const sy = e.clientY;
			const up = (ue: PointerEvent): void => {
				pill.removeEventListener("pointerup", up);
				if (Math.hypot(ue.clientX - sx, ue.clientY - sy) <= 8) {
					ran = true;
					run();
				}
			};
			pill.addEventListener("pointerup", up);
		});
	};

	for (let b = 1; b < cols && cells.length > 1; b++) {
		const strip = grid.createDiv({ cls: "mica-col-resizer" });
		strip.createDiv({ cls: "mica-col-resizer-line" });
		strip.setAttribute("aria-label", "Drag: resize · double-click: reset widths · ⊕/right-click: new column");
		plusPill(strip, "New column here", () => ctx.editable?.apply({ op: "insertColumn", path, at: b }));
		strips.push(strip);
		const resetPair = (): void => {
			// Reset ONLY this pair: both take their average share; if that makes
			// every column equal again, drop the attr entirely.
			const w = [...widths];
			const avg = (w[b - 1] + w[b]) / 2;
			w[b - 1] = avg;
			w[b] = avg;
			const rounded = w.map((x) => Math.round(x * 100) / 100);
			const uniform = rounded.every((x) => Math.abs(x - rounded[0]) < 0.03);
			ctx.editable?.apply({
				op: "setGroupAttr",
				path,
				key: "colw",
				value: uniform ? null : rounded.join(","),
			});
		};
		strip.addEventListener("dblclick", (e) => {
			e.stopPropagation();
			resetPair();
		});
		strip.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const menu = ownMenu(ctx, new Menu());
			menu.addItem((i) =>
				i
					.setTitle("New column here")
					.setIcon("plus")
					.onClick(() => ctx.editable?.apply({ op: "insertColumn", path, at: b })),
			);
			menu.addItem((i) => i.setTitle("Reset this pair's widths").setIcon("undo-2").onClick(resetPair));
			menu.addItem((i) =>
				i
					.setTitle("Distribute all widths evenly")
					.setIcon("columns-3")
					.onClick(() => ctx.editable?.apply({ op: "setGroupAttr", path, key: "colw", value: null })),
			);
			menu.showAtMouseEvent(e);
		});
		strip.addEventListener("pointerdown", (down) => {
			if (down.button !== 0) return;
			down.preventDefault();
			down.stopPropagation();
			const startX = down.clientX;
			const startW = [...widths];
			const total = startW.reduce((a, x) => a + x, 0);
			const frPerPx = total / Math.max(1, grid.clientWidth);
			let lastW = startW;
			const move = (e: PointerEvent): void => {
				document.body.addClass("mica-handle-dragging"); // one gesture, one visual
				// Clamp so neither neighbour shrinks below 0.15fr.
				const raw = (e.clientX - startX) * frPerPx;
				const dFr = Math.max(-(startW[b - 1] - 0.15), Math.min(startW[b] - 0.15, raw));
				const w = [...startW];
				w[b - 1] = startW[b - 1] + dFr;
				w[b] = startW[b] - dFr;
				lastW = w;
				live(w);
				layout();
			};
			const onEsc = (ke: KeyboardEvent): void => {
				if (ke.key !== "Escape") return;
				ke.preventDefault();
				ke.stopPropagation();
				window.removeEventListener("pointermove", move, true);
				window.removeEventListener("pointerup", up, true);
				window.removeEventListener("pointercancel", up, true);
				window.removeEventListener("keydown", onEsc, true);
				document.body.removeClass("mica-handle-dragging");
				live(startW);
				layout();
			};
			window.addEventListener("keydown", onEsc, true);
			const up = (e: PointerEvent): void => {
				window.removeEventListener("pointermove", move, true);
				window.removeEventListener("pointerup", up, true);
				window.removeEventListener("pointercancel", up, true);
				window.removeEventListener("keydown", onEsc, true);
				document.body.removeClass("mica-handle-dragging");
				const moved = Math.abs(e.clientX - startX) >= 5;
				if (e.type !== "pointerup" || !moved) {
					live(startW); // sub-threshold wiggle: snap back, commit nothing
					layout();
					return;
				}
				widths.splice(0, widths.length, ...lastW);
				const rounded = lastW.map((x) => Math.round(x * 100) / 100);
				const uniform = rounded.every((x) => Math.abs(x - rounded[0]) < 0.03);
				ctx.editable?.apply({
					op: "setGroupAttr",
					path,
					key: "colw",
					value: uniform ? null : rounded.join(","),
				});
			};
			window.addEventListener("pointermove", move, true);
			window.addEventListener("pointerup", up, true);
			window.addEventListener("pointercancel", up, true);
		});
	}
	// Row dividers: dragging sets the UPPER row's minimum height in px.
	for (let r = 0; r + 1 < rowCount; r++) {
		const strip = grid.createDiv({ cls: "mica-row-resizer" });
		strip.createDiv({ cls: "mica-row-resizer-line" });
		strip.setAttribute("aria-label", "Drag: resize · double-click: reset heights · ⊕/right-click: new row");
		plusPill(strip, "New row here", () => ctx.editable?.apply({ op: "insertRow", path, atRow: r + 1 }));
		rowStrips.push(strip);
		const resetRowPair = (): void => {
			rowHeights[r] = null;
			rowHeights[r + 1] = null;
			ctx.editable?.apply({ op: "setGroupAttr", path, key: "rowh", value: rowhValue(rowHeights) });
		};
		strip.addEventListener("dblclick", (e) => {
			e.stopPropagation();
			resetRowPair();
		});
		strip.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const menu = ownMenu(ctx, new Menu());
			menu.addItem((i) =>
				i
					.setTitle("New row here")
					.setIcon("plus")
					.onClick(() => ctx.editable?.apply({ op: "insertRow", path, atRow: r + 1 })),
			);
			menu.addItem((i) => i.setTitle("Reset this pair's heights").setIcon("undo-2").onClick(resetRowPair));
			menu.addItem((i) =>
				i
					.setTitle("Distribute all heights evenly")
					.setIcon("rows-3")
					.onClick(() => ctx.editable?.apply({ op: "setGroupAttr", path, key: "rowh", value: null })),
			);
			menu.showAtMouseEvent(e);
		});
		strip.addEventListener("pointerdown", (down) => {
			if (down.button !== 0) return;
			down.preventDefault();
			down.stopPropagation();
			const startY = down.clientY;
			// The divider moves BETWEEN the pair: the upper row takes what the
			// lower gives (each floors at 40px / its content height).
			const measured = (row: number): number =>
				Math.round(cells[row * cols]?.getBoundingClientRect().height ?? 80);
			const startA = rowHeights[r] ?? measured(r);
			const startB = rowHeights[r + 1] ?? measured(r + 1);
			let lastA: number | null = null;
			let lastB: number | null = null;
			const move = (e: PointerEvent): void => {
				document.body.addClass("mica-handle-dragging");
				const dy = e.clientY - startY;
				lastA = Math.max(40, Math.round(startA + dy));
				lastB = Math.max(40, Math.round(startB - dy));
				const live = [...rowHeights];
				live[r] = lastA;
				live[r + 1] = lastB;
				applyRowTemplate(grid, live);
				layout();
			};
			const onEsc = (ke: KeyboardEvent): void => {
				if (ke.key !== "Escape") return;
				ke.preventDefault();
				ke.stopPropagation();
				window.removeEventListener("pointermove", move, true);
				window.removeEventListener("pointerup", up, true);
				window.removeEventListener("pointercancel", up, true);
				window.removeEventListener("keydown", onEsc, true);
				document.body.removeClass("mica-handle-dragging");
				applyRowTemplate(grid, rowHeights);
				layout();
			};
			window.addEventListener("keydown", onEsc, true);
			const up = (e: PointerEvent): void => {
				window.removeEventListener("pointermove", move, true);
				window.removeEventListener("pointerup", up, true);
				window.removeEventListener("pointercancel", up, true);
				window.removeEventListener("keydown", onEsc, true);
				document.body.removeClass("mica-handle-dragging");
				const movedRow = Math.abs(e.clientY - startY) >= 5;
				if (e.type !== "pointerup" || lastA === null || !movedRow) {
					applyRowTemplate(grid, rowHeights); // wiggle: snap back
					layout();
					return;
				}
				rowHeights[r] = lastA;
				rowHeights[r + 1] = lastB;
				ctx.editable?.apply({ op: "setGroupAttr", path, key: "rowh", value: rowhValue(rowHeights) });
			};
			window.addEventListener("pointermove", move, true);
			window.addEventListener("pointerup", up, true);
			window.addEventListener("pointercancel", up, true);
		});
	}

	// Edge strips: one-click add at the grid's four edges (no resize there,
	// so the whole strip stays clickable alongside its pill).
	const edge = (cls: string, tip: string, run: () => void): void => {
		const strip = grid.createDiv({ cls: `mica-edge-add ${cls}` });
		strip.setAttribute("aria-label", tip);
		strip.createDiv({ cls: "mica-col-resizer-line mica-edge-line" });
		plusPill(strip, tip, run);
		strip.addEventListener("click", (e) => {
			e.stopPropagation();
			run();
		});
	};
	edge("is-left", "New column on the left", () => ctx.editable?.apply({ op: "insertColumn", path, at: 0 }));
	edge("is-right", "New column on the right", () => ctx.editable?.apply({ op: "insertColumn", path, at: cols }));
	edge("is-top", "New row on top", () => ctx.editable?.apply({ op: "insertRow", path, atRow: 0 }));
	edge("is-bottom", "New row at the bottom", () => ctx.editable?.apply({ op: "insertRow", path, atRow: rowCount }));

	layoutHandles = mountGridHandles(grid, ctx, path, cols, rowCount, cells);

	// Track layout: cells resize as content changes; keep dividers glued.
	const ro = new ResizeObserver(() => layout());
	ro.observe(grid);
	// Every edit rebuilds the block into a fresh element; disconnect with the
	// component or each repaint stacks a live observer on a detached grid.
	const ownerWindow = grid.win;
	let frame: number | null = ownerWindow.requestAnimationFrame(() => {
		frame = null;
		layout();
	});
	ctx.component.register(() => {
		ro.disconnect();
		if (frame !== null) ownerWindow.cancelAnimationFrame(frame);
	});
}

/**
 * Excel-style structure handles: a slim pill at each column's top and each
 * row's left. Click opens the structural menu (insert / move / delete /
 * distribute); dragging ≥5px reorders the whole column/row with a live
 * indicator at the landing boundary; Escape cancels the drag.
 */
function mountGridHandles(
	grid: HTMLElement,
	ctx: RenderCtx,
	path: number[],
	cols: number,
	rowCount: number,
	cells: HTMLElement[],
): () => void {
	const indicator = grid.createDiv({ cls: "mica-handle-indicator" });
	const colHandles: HTMLElement[] = [];
	const rowHandles: HTMLElement[] = [];

	const colMenu = (c: number, e: MouseEvent): void => {
		const menu = ownMenu(ctx, new Menu());
		menu.addItem((i) =>
			i
				.setTitle("Insert column left")
				.setIcon("between-vertical-end")
				.onClick(() => ctx.editable?.apply({ op: "insertColumn", path, at: c })),
		);
		menu.addItem((i) =>
			i
				.setTitle("Insert column right")
				.setIcon("between-vertical-start")
				.onClick(() => ctx.editable?.apply({ op: "insertColumn", path, at: c + 1 })),
		);
		if (c > 0)
			menu.addItem((i) =>
				i
					.setTitle("Move left")
					.setIcon("arrow-left")
					.onClick(() => ctx.editable?.apply({ op: "moveColumn", path, from: c, to: c - 1 })),
			);
		if (c + 1 < cols)
			menu.addItem((i) =>
				i
					.setTitle("Move right")
					.setIcon("arrow-right")
					.onClick(() => ctx.editable?.apply({ op: "moveColumn", path, from: c, to: c + 1 })),
			);
		menu.addSeparator();
		menu.addItem((i) =>
			i
				.setTitle("Distribute widths evenly")
				.setIcon("columns-3")
				.onClick(() => ctx.editable?.apply({ op: "setGroupAttr", path, key: "colw", value: null })),
		);
		if (cols > 1)
			menu.addItem((i) =>
				i
					.setTitle("Delete column")
					.setIcon("trash-2")
					.onClick(() => deleteWithUndo(ctx, { op: "deleteColumn", path, at: c }, "Column deleted")),
			);
		menu.showAtMouseEvent(e);
	};

	const rowMenu = (r: number, e: MouseEvent): void => {
		const menu = ownMenu(ctx, new Menu());
		menu.addItem((i) =>
			i
				.setTitle("Insert row above")
				.setIcon("between-horizontal-end")
				.onClick(() => ctx.editable?.apply({ op: "insertRow", path, atRow: r })),
		);
		menu.addItem((i) =>
			i
				.setTitle("Insert row below")
				.setIcon("between-horizontal-start")
				.onClick(() => ctx.editable?.apply({ op: "insertRow", path, atRow: r + 1 })),
		);
		if (r > 0)
			menu.addItem((i) =>
				i
					.setTitle("Move up")
					.setIcon("arrow-up")
					.onClick(() => ctx.editable?.apply({ op: "moveRow", path, from: r, to: r - 1 })),
			);
		if (r + 1 < rowCount)
			menu.addItem((i) =>
				i
					.setTitle("Move down")
					.setIcon("arrow-down")
					.onClick(() => ctx.editable?.apply({ op: "moveRow", path, from: r, to: r + 1 })),
			);
		menu.addSeparator();
		menu.addItem((i) =>
			i
				.setTitle("Distribute heights evenly")
				.setIcon("rows-3")
				.onClick(() => ctx.editable?.apply({ op: "setGroupAttr", path, key: "rowh", value: null })),
		);
		menu.addItem((i) =>
			i
				.setTitle("Delete row")
				.setIcon("trash-2")
				.onClick(() => deleteWithUndo(ctx, { op: "deleteRow", path, atRow: r }, "Row deleted")),
		);
		menu.showAtMouseEvent(e);
	};

	// The cells of column c / row r — tinted while their handle drags so the
	// user sees WHAT is moving, not just where it lands.
	const memberCells = (axis: "x" | "y", idx: number): HTMLElement[] =>
		cells.filter((_, i) => (axis === "x" ? i % cols === idx : Math.floor(i / cols) === idx));

	/** Wire one handle: click = menu, drag ≥5px = reorder with indicator. */
	const wire = (
		handle: HTMLElement,
		from: number,
		count: number,
		axis: "x" | "y",
		menuAt: (e: MouseEvent) => void,
		commit: (to: number) => void,
		indicate: (boundary: number) => void,
	): void => {
		handle.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			e.stopPropagation();
			menuAt(e);
		});
		handle.addEventListener("pointerdown", (down) => {
			if (down.button !== 0) return;
			down.preventDefault();
			down.stopPropagation();
			const start = axis === "x" ? down.clientX : down.clientY;
			const movers = memberCells(axis, from);
			let target = from;
			let dragging = false;
			const boundaries = (): number[] => {
				// Boundary k = leading edge of slot k (slot `count` = trailing edge).
				const out: number[] = [];
				for (let k = 0; k < count; k++) {
					const el = axis === "x" ? cells[k] : cells[k * cols];
					const rect = el?.getBoundingClientRect();
					out.push(rect ? (axis === "x" ? rect.left : rect.top) : Number.POSITIVE_INFINITY);
				}
				const lastEl = axis === "x" ? cells[count - 1] : cells[(count - 1) * cols];
				const lastRect = lastEl?.getBoundingClientRect();
				out.push(lastRect ? (axis === "x" ? lastRect.right : lastRect.bottom) : Number.POSITIVE_INFINITY);
				return out;
			};
			const move = (e: PointerEvent): void => {
				const pos = axis === "x" ? e.clientX : e.clientY;
				if (!dragging && Math.abs(pos - start) < 5) return;
				dragging = true;
				document.body.addClass("mica-handle-dragging");
				handle.addClass("is-dragging");
				movers.forEach((m) => m.addClass("mica-move-source"));
				const bs = boundaries();
				// The slot whose span holds the pointer (clamped to the lattice).
				let t = count - 1;
				for (let k = 0; k < count; k++) {
					if (pos < bs[k + 1]) {
						t = k;
						break;
					}
				}
				target = t;
				indicate(t > from ? t + 1 : t);
			};
			const finish = (): void => {
				window.removeEventListener("pointermove", move, true);
				window.removeEventListener("pointerup", up, true);
				window.removeEventListener("pointercancel", cancel, true);
				window.removeEventListener("keydown", onEsc, true);
				document.body.removeClass("mica-handle-dragging");
				handle.removeClass("is-dragging");
				movers.forEach((m) => m.removeClass("mica-move-source"));
				indicator.setCssStyles({ display: "none" });
			};
			const onEsc = (ke: KeyboardEvent): void => {
				if (ke.key !== "Escape") return;
				ke.preventDefault();
				ke.stopPropagation();
				finish();
			};
			const cancel = (): void => finish();
			const up = (e: PointerEvent): void => {
				const wasDragging = dragging;
				finish();
				if (!wasDragging) {
					menuAt(e); // a plain click: the structural menu
					return;
				}
				if (target !== from) commit(target);
			};
			window.addEventListener("pointermove", move, true);
			window.addEventListener("pointerup", up, true);
			window.addEventListener("pointercancel", cancel, true);
			window.addEventListener("keydown", onEsc, true);
		});
	};

	const g = (): DOMRect => grid.getBoundingClientRect();
	for (let c = 0; c < cols; c++) {
		const handle = grid.createEl("button", {
			cls: "clickable-icon mica-col-handle",
			attr: { type: "button", "aria-label": "Column: drag to move · click for menu" },
		});
		setIcon(handle, "grip-horizontal");
		handle.setAttribute("data-col", String(c));
		colHandles.push(handle);
		wire(
			handle,
			c,
			cols,
			"x",
			(e) => colMenu(c, e),
			(to) => ctx.editable?.apply({ op: "moveColumn", path, from: c, to }),
			(b) => {
				const rect = g();
				const edgeEl = b < cols ? cells[b] : cells[cols - 1];
				const er = edgeEl?.getBoundingClientRect();
				if (!er) return;
				const x = (b < cols ? er.left : er.right) - rect.left;
				indicator.setCssStyles({ display: "block" });
				indicator.style.left = `${x - 1.5}px`;
				indicator.setCssStyles({ top: "4px" });
				indicator.setCssStyles({ width: "3px" });
				indicator.style.height = `${rect.height - 8}px`;
			},
		);
	}
	for (let r = 0; r < rowCount; r++) {
		const handle = grid.createEl("button", {
			cls: "clickable-icon mica-row-handle",
			attr: { type: "button", "aria-label": "Row: drag to move · click for menu" },
		});
		setIcon(handle, "grip-vertical");
		handle.setAttribute("data-row", String(r));
		rowHandles.push(handle);
		wire(
			handle,
			r,
			rowCount,
			"y",
			(e) => rowMenu(r, e),
			(to) => ctx.editable?.apply({ op: "moveRow", path, from: r, to }),
			(b) => {
				const rect = g();
				const edgeEl = b < rowCount ? cells[b * cols] : cells[(rowCount - 1) * cols];
				const er = edgeEl?.getBoundingClientRect();
				if (!er) return;
				const y = (b < rowCount ? er.top : er.bottom) - rect.top;
				indicator.setCssStyles({ display: "block" });
				indicator.style.top = `${y - 1.5}px`;
				indicator.setCssStyles({ left: "4px" });
				indicator.setCssStyles({ height: "3px" });
				indicator.style.width = `${rect.width - 8}px`;
			},
		);
	}

	// Handles ride the same layout pass as the boundary strips.
	return (): void => {
		const rect = grid.getBoundingClientRect();
		for (let c = 0; c < cols; c++) {
			const h = colHandles[c];
			const r0 = cells[c]?.getBoundingClientRect();
			if (!r0) {
				h.setCssStyles({ display: "none" });
				continue;
			}
			h.setCssStyles({ display: "" });
			h.style.left = `${r0.left - rect.left + r0.width / 2}px`;
			h.style.top = `${r0.top - rect.top - 2}px`;
		}
		for (let r = 0; r < rowCount; r++) {
			const h = rowHandles[r];
			const r0 = cells[r * cols]?.getBoundingClientRect();
			if (!r0) {
				h.setCssStyles({ display: "none" });
				continue;
			}
			h.setCssStyles({ display: "" });
			h.style.top = `${r0.top - rect.top + r0.height / 2}px`;
			h.style.left = `${r0.left - rect.left - 2}px`;
		}
	};
}

function renderGrid(node: Container, el: HTMLElement, ctx: RenderCtx, path: number[]): void {
	const wrap = el.createDiv({ cls: "mica-grid-wrap" });
	// Chromium can briefly lose the CSS :hover target when CodeMirror settles
	// geometry under a stationary pointer. Preserve the explicit pointer-entry
	// state until a real leave so grid chrome does not flicker or disappear.
	wrap.addEventListener("pointerenter", () => wrap.addClass("is-pointer-active"));
	wrap.addEventListener("pointerleave", () => wrap.removeClass("is-pointer-active"));
	markInspectable(wrap, ctx, `grid:${path.join(".")}`);
	wrap.setAttribute("data-mica-idx", String(path[path.length - 1] ?? 0));
	wrap.setAttribute("data-mica-node", path.join("."));
	const gkey = nodeFoldKey(path);
	if (ctx.ui?.folded.has(gkey)) {
		const cells = node.children.filter((c) => c.kind === "container" && c.name === "cell").length;
		renderFoldBar(wrap, ctx, gkey, "layout-grid", `Grid · ${cells} cell${cells === 1 ? "" : "s"}`, {
			path,
			itemEl: wrap,
			text: serializeCst({ children: [node] }),
			copy: {
				kind: "grid",
				label: "Copy grid contents",
				notice: "Grid copied.",
				path,
				target: { nodes: [node] },
			},
		});
		return;
	}
	const grid = wrap.createDiv({ cls: "mica-grid" });
	grid.setAttribute("data-mica-container", "cell");
	grid.setAttribute("data-path", path.join("."));
	grid.setAttribute("data-len", String(node.children.length));
	grid.setAttribute("data-axis", "x");
	grid.setAttribute("data-cols", String(Number(titleAttr(node.title, "cols") ?? "2") || 2));
	const cols = Number(titleAttr(node.title, "cols") ?? "2") || 2;
	grid.style.setProperty("--mica-cols", String(cols));
	// Per-column fractions (fence-persisted via the shared reducer).
	const colwRaw = (titleAttr(node.title, "colw") ?? "")
		.split(",")
		.map(Number)
		.filter((n) => Number.isFinite(n) && n > 0);
	const widths = colwRaw.length === cols ? colwRaw : new Array<number>(cols).fill(1);
	if (colwRaw.length === cols) {
		grid.style.gridTemplateColumns = widths.map((w) => `minmax(0, ${w}fr)`).join(" ");
	}
	// Per-row MIN heights ("rowh=140,auto,200"): rows can be spaced out but
	// never clip content (minmax(Xpx, auto)). NEVER emit more tracks than
	// actual rows — a stale longer list (e.g. after a column-count change)
	// would lay out phantom explicit tracks as dead space below the grid.
	const rowCount = Math.max(1, Math.ceil(node.children.length / cols));
	const rowHeights: (number | null)[] = (titleAttr(node.title, "rowh") ?? "")
		.split(",")
		.map((t) => {
			const n = Number(t);
			return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
		})
		.slice(0, rowCount);
	applyRowTemplate(grid, rowHeights);

	node.children.forEach((c, idx) => {
		if (c.kind !== "container" || c.name !== "cell") return;
		const cellPath = [...path, idx];
		const cell = grid.createEl("section", { cls: "mica-cell" });
		markInspectable(cell, ctx, `cell:${cellPath.join(".")}`);
		cell.setAttribute("data-mica-idx", String(idx));
		cell.setAttribute("data-mica-node", cellPath.join("."));
		markGroupContainer(cell, cellPath, c.children.length);
		renderNodes(c.children, cell, ctx, cellPath, { autoOpen: takeRegionReveal(ctx, cellPath) });
		const bar = cell.createDiv({ cls: "mica-cell-bar" });
		if (ctx.editable) {
			const drag = iconButton(bar, "mica-cell-tool", "grip-vertical", "Drag to move this cell");
			makeDraggable(drag, "cell", cellPath, (op) => ctx.editable?.apply(op), cell);
		}
		const cellCopy: CopyControl = {
			kind: "cell",
			label: `Copy cell ${idx + 1} contents`,
			notice: "Cell copied.",
			path: cellPath,
			target: { nodes: [c] },
		};
		entityMenu(
			bar,
			ctx,
			() => {
				const actions: ActionSpec[] = [copyAction(ctx, cellCopy)];
				if (ctx.editable)
					actions.push(
						{
							id: "edit",
							label: "Edit this cell in the full editor",
							icon: "maximize-2",
							run: () =>
								openLightboxFor(ctx, {
									path: cellPath,
									start: 0,
									end: c.children.length,
									original: serializeCst({ children: c.children }),
								}),
						},
						{
							id: "clear",
							label: "Clear cell",
							icon: "eraser",
							danger: true,
							separatorBefore: true,
							run: () => deleteWithUndo(ctx, { op: "clearCell", path, index: idx }, "Cell cleared"),
						},
					);
				return actions;
			},
			`Cell ${idx + 1} actions`,
			"mica-cell-tool",
		);
	});

	const tools = wrap.createDiv({ cls: "mica-grid-tools" });
	const gridCopy: CopyControl = {
		kind: "grid",
		label: "Copy grid contents",
		notice: "Grid copied.",
		path,
		target: { nodes: [node] },
	};
	if (ctx.editable) {
		const topGrip = iconButton(tools, "mica-region-grip", "grip-vertical", "Drag to move this grid");
		topGrip.addEventListener("click", (e) => e.stopPropagation());
		makeDraggable(
			topGrip,
			{ kind: "group", fromPath: path, text: serializeCst({ children: [node] }) },
			path,
			(op) => ctx.editable?.apply(op),
			wrap,
		);
		// Grid resizers: dividers between columns (fr shares) and rows (min px).
		mountGridResizers(grid, ctx, path, cols, widths, rowHeights);

		// Ghost tile: only when the grid is EMPTY or its last row is ragged —
		// full rectangular grids grow via the boundary/edge strips instead.
		if (node.children.length === 0 || node.children.length % cols !== 0) {
			const ghost = grid.createEl("button", {
				cls: "clickable-icon mica-cell-ghost",
				attr: { type: "button", "aria-label": "Add a cell (choose its content)" },
			});
			setIcon(ghost.createSpan(), "plus");
			ghost.addEventListener("click", (e) => {
				showCellTypeMenu(ctx, path, node.children.length, e);
			});
		}

		const bar = wrap.createDiv({ cls: "mica-grid-actions" });
		const colStep = (delta: number, icon: string, label: string): void => {
			iconButton(bar, "mica-minitool mica-col-step", icon, label).addEventListener("click", (e) => {
				e.stopPropagation();
				const next = Math.max(1, Math.min(24, cols + delta));
				if (next !== cols) ctx.editable?.apply({ op: "setCols", path, cols: next });
			});
		};
		colStep(-1, "minus", "One column fewer");
		const colsBtn = bar.createEl("button", {
			cls: "mica-cols-chip",
			text: `${cols} col${cols === 1 ? "" : "s"}`,
			attr: { type: "button", "aria-label": "Change column count" },
		});
		colsBtn.addEventListener("click", () => {
			const input = bar.createEl("input", {
				cls: "mica-stepper-input",
				attr: { type: "number", min: "1", max: "24" },
			});
			bar.insertBefore(input, colsBtn);
			colsBtn.setCssStyles({ display: "none" });
			input.value = String(cols);
			input.focus();
			input.select();
			let done = false;
			const commit = (): void => {
				if (done) return;
				done = true;
				const v = Math.max(1, Number(input.value) || cols);
				if (v !== cols) ctx.editable?.apply({ op: "setCols", path, cols: v });
				else {
					input.remove();
					colsBtn.setCssStyles({ display: "" });
				}
			};
			input.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter") commit();
				else if (ev.key === "Escape") {
					done = true;
					input.remove();
					colsBtn.setCssStyles({ display: "" });
				}
			});
			input.addEventListener("blur", commit);
		});
		colStep(1, "plus", "One more column");
		bar.createDiv({ cls: "mica-nav-spacer" });
	}
	entityMenu(
		tools,
		ctx,
		() => {
			const actions: ActionSpec[] = [copyAction(ctx, gridCopy)];
			if (ctx.editable)
				actions.push(
					{ id: "fold", label: "Fold this grid", icon: "chevrons-down-up", run: () => toggleFold(ctx, gkey) },
					{
						id: "delete",
						label: "Delete grid",
						icon: "trash-2",
						danger: true,
						separatorBefore: true,
						run: () => deleteWithUndo(ctx, { op: "deleteNode", path }, "Grid deleted"),
					},
				);
			return actions;
		},
		"Grid actions",
	);
}

/** Guarded structural changes that discard or regroup syntax offer one-click Undo. */
function applyWithUndo(ctx: RenderCtx, op: StructOp, what: string): boolean {
	const before = ctx.preImage?.();
	if (!before || !ctx.editable || !ctx.editable.apply(op)) return false;
	// Capture the immediate post-delete body once. Undo is accepted only while
	// that exact pre-image is still live; later edits must never be overwritten.
	const after = ctx.preImage?.();
	if (after === undefined) return true;
	const frag = createFragment();
	frag.appendText(`${what}. `);
	const undo = createEl("button");
	undo.textContent = "Undo";
	undo.className = "mica-undo-btn";
	const notice = new Notice(frag, 8000);
	undo.addEventListener("click", () => {
		if (ctx.editable?.replaceAll(after, before)) notice.hide();
		else new Notice("Mica: Undo could not be applied because the block changed again.");
	});
	frag.appendChild(undo);
	notice.setMessage(frag);
	return true;
}

/** Destructive ops don't nag with confirms — they offer a one-click Undo. */
function deleteWithUndo(ctx: RenderCtx, op: StructOp, what: string): void {
	applyWithUndo(ctx, op, what);
}

// ---------------------------------------------------------------------------
// Footer: version chip (auto/manual lives in the chip's menu now)
// ---------------------------------------------------------------------------

interface FooterMount {
	bar: HTMLElement;
	slot: HTMLElement;
	cluster: HTMLElement;
}

function renderFooter(root: HTMLElement, ctx: RenderCtx, chip?: ChipInfo): FooterMount {
	const bar = root.createDiv({ cls: "mica-footer" });
	const slot = bar.createDiv({ cls: "mica-long-footer-slot" });
	const cluster = slot.createDiv({ cls: "mica-status-cluster" });
	if (!chip) return { bar, slot, cluster };
	const p = chip.plugin;

	if (!p.settings.autoSnapshotEnabled) {
		const save = cluster.createEl("button", {
			cls: "clickable-icon mica-save-now",
			attr: {
				type: "button",
				"aria-label": "Snapshot the current content now (auto-save is off)",
				"data-mica-dock-action": "save",
			},
		});
		setIcon(save.createSpan({ cls: "mica-save-now-icon" }), "save");
		save.createSpan({ cls: "mica-save-now-label", text: "Save version" });
		save.addEventListener(
			"click",
			() => void saveBlockVersion(p, chip.file, chip.blockId, versionMutationBridge(chip)),
		);
	}
	if (ctx.editHistory?.canUndo() || ctx.editHistory?.canRedo()) {
		const localHistory = cluster.createDiv({
			cls: "mica-block-edit-controls",
			attr: { role: "group", "aria-label": "Block edit history" },
		});
		if (ctx.editHistory.canUndo()) {
			const undo = iconButton(
				localHistory,
				"mica-head-btn mica-block-history-undo",
				"undo-2",
				"Undo last block edit",
			);
			undo.dataset.micaDockAction = "undo";
			undo.addEventListener("click", () => ctx.editHistory?.undo());
		}
		if (ctx.editHistory.canRedo()) {
			const redo = iconButton(
				localHistory,
				"mica-head-btn mica-block-history-redo",
				"redo-2",
				"Redo last block edit",
			);
			redo.dataset.micaDockAction = "redo";
			redo.addEventListener("click", () => ctx.editHistory?.redo());
		}
	}
	const revert = iconButton(
		cluster,
		"mica-head-btn mica-revert-head",
		"rotate-ccw",
		"Revert all block changes to HEAD",
	);
	revert.dataset.micaDockAction = "revert";
	revert.dataset.micaDockAvailable = "false";
	revert.hidden = true;
	revert.addEventListener(
		"click",
		() => void revertBlockToHead(p, chip.file, chip.blockId, versionMutationBridge(chip)),
	);
	cluster.createDiv({ cls: "mica-footer-spacer" });
	if (p.settings.showVersionChip) renderVersionChip(root, cluster, ctx, chip, revert);
	// A full reset belongs with version history, not between Save and the
	// local Undo/Redo pair. Moving the existing node preserves its listeners
	// while keeping one command instance throughout the traveling cluster.
	cluster.appendChild(revert);
	return { bar, slot, cluster };
}

interface DockTabChoice extends NestedTabChoice {
	group: number;
}

function indexNestedDockTabs(choices: readonly DockTabChoice[]): ReadonlyMap<string, readonly DockTabChoice[]> {
	const byGroup = new Map<string, DockTabChoice[]>();
	for (const choice of choices) {
		for (const ancestor of choice.ancestors) {
			if (ancestor.kind !== "group" || ancestor.path.length + 1 === choice.path.length) continue;
			const key = pathKey(ancestor.path);
			const tabs = byGroup.get(key);
			if (tabs) tabs.push(choice);
			else byGroup.set(key, [choice]);
		}
	}
	return byGroup;
}

/** Project the mounted CST in source order, including folded groups and tabs
 * inside inactive panels. Reveal uses the same path as the Block Navigator. */
function* dockTabChoices(cst: Cst): Generator<DockTabChoice> {
	const path: number[] = [];
	let groups = 0;
	function* walk(
		nodes: readonly MicaNode[],
		context: { kind: "tabs"; id: number } | { kind: "grid" } | null = null,
		ancestors: NestedTabChoice["ancestors"] = [],
	): Generator<DockTabChoice> {
		let sibling = 0;
		for (const [index, node] of nodes.entries()) {
			if (
				node.kind !== "container" ||
				node.name === "section" ||
				(context?.kind === "tabs" && node.name !== "tab") ||
				(context?.kind === "grid" && node.name !== "cell")
			)
				continue;
			path.push(index);
			if (node.name === "tabs") {
				const id = ++groups;
				const [title] = splitTitleAttrs(node.title);
				yield* walk(node.children, { kind: "tabs", id }, [
					...ancestors,
					{ path: [...path], title: title ? `Group ${id} · ${title}` : `Group ${id}`, kind: "group" },
				]);
			} else if (node.name === "tab" && context?.kind === "tabs") {
				const [authored] = splitTitleAttrs(node.title);
				sibling++;
				const title = authored || `Tab ${sibling}`;
				const address = [...path];
				yield {
					title,
					context: ancestors.map((ancestor) => ancestor.title).join(" › "),
					path: address,
					group: context.id,
					ancestors,
				};
				yield* walk(node.children, null, [...ancestors, { path: address, title, kind: "tab" }]);
			} else {
				yield* walk(node.children, node.name === "grid" ? { kind: "grid" } : null, ancestors);
			}
			path.pop();
		}
	}
	yield* walk(cst.children);
}

function mountLongBlockStatus(
	cst: Cst,
	root: HTMLElement,
	header: HTMLElement | null,
	footer: FooterMount,
	ctx: RenderCtx,
): void {
	const mode = ctx.longBlockControls ?? "contextual";
	const headerSlot = header?.querySelector<HTMLElement>(".mica-long-head-slot") ?? null;
	const dockHost = createDiv();
	dockHost.className = "mica-long-dock-host";
	root.insertBefore(dockHost, root.querySelector(".mica-block-body"));
	const inlineSlot = headerSlot ?? createDiv({ cls: "mica-inline-actions-no-header" });
	if (!headerSlot) root.insertBefore(inlineSlot, dockHost);
	// A sticky descendant of a CodeMirror block widget is vulnerable to the
	// widget's virtualized geometry and to community-theme clip/overflow rules.
	// Mount the middle dock on CodeMirror's stationary editor shell instead.
	// The actual status cluster still moves between this portal and the block's
	// own header/footer, so there is never a duplicate Save or History control.
	// `renderCst` runs from WidgetType.toDOM before CodeMirror connects `root`,
	// so the editor ancestor is intentionally resolved on the observer's first
	// placement pass rather than here.
	let editorPortal: HTMLElement | null = null;
	const dock = dockHost.createDiv({ cls: "mica-long-dock" });
	const ensureEditorPortal = (): HTMLElement | null => {
		if (editorPortal?.isConnected) return editorPortal;
		const editor = root.closest<HTMLElement>(".cm-editor");
		const overlay = editor?.querySelector<HTMLElement>(":scope > .mica-live-long-dock-overlay");
		if (!overlay) return null;
		editorPortal?.remove();
		editorPortal = overlay.createDiv({ cls: "mica-live-long-dock-portal" });
		editorPortal.dataset.micaLongFor =
			ctx.chip?.blockId ?? root.dataset.micaSourceStart ?? root.dataset.micaBlockId ?? "";
		const accent = getComputedStyle(root).getPropertyValue("--mica-accent");
		if (accent) editorPortal.style.setProperty("--mica-accent", accent);
		editorPortal.appendChild(dock);
		return editorPortal;
	};
	ctx.component.register(() => editorPortal?.remove());
	const committedSource = (): string => ctx.preImage?.() ?? serializeCst(cst);
	const currentSource = (committed: string): string => {
		const draft = ctx.ui?.draft;
		const overlay: DockDraftOverlay | null =
			draft?.path && draft.start !== undefined && draft.end !== undefined
				? {
						path: draft.path,
						start: draft.start,
						end: draft.end,
						expected: draft.expected,
						text: draft.text,
					}
				: null;
		return sourceWithDraft(committed, overlay);
	};
	const initialCommitted = committedSource();
	const initial = buildDockRuntimeSource(currentSource(initialCommitted));
	const controller = new DockTargetController(
		initial.index,
		initial.cst,
		() => ctx.dockCopyTargetMode ?? "contextual",
		ctx.ui
			? {
					get: () => ctx.ui?.dockPinnedScope,
					set: (locator) => {
						if (ctx.ui) ctx.ui.dockPinnedScope = locator;
					},
				}
			: undefined,
	);
	const copyResolved = (targetKind: "current" | "tab" | "tabs" | "block" = "current"): void => {
		const committed = committedSource();
		const source = currentSource(committed);
		const draftPath = committed === initialCommitted && source !== committed ? ctx.ui?.draft?.path : undefined;
		let runtime;
		try {
			runtime = buildDockRuntimeSource(source);
		} catch {
			new Notice("Mica: this block could not be parsed for copying.");
			return;
		}
		const scope =
			targetKind === "block"
				? runtime.index.byKey.get("block:")
				: controller.resolveIn(
						runtime.index,
						targetKind,
						draftPath ? (target) => isDockDraftAncestor(target, draftPath) : undefined,
					)?.scope;
		if (!scope) {
			new Notice("Mica: the selected copy scope changed or became ambiguous. Choose it again.");
			return;
		}
		const target = copyTargetForScope(runtime.cst, runtime.source, scope);
		if (!target) {
			new Notice("Mica: the selected copy scope is stale. Choose it again.");
			return;
		}
		const described = controller.describe(scope);
		writeClipboardProjection(
			target,
			ctx.copyOptions?.() ?? DEFAULT_COPY_OPTIONS,
			`${targetKind === "block" ? "Whole block" : described.label} copied.`,
		);
	};
	const travel = createDiv();
	travel.className = "mica-long-travel";
	const name = travel.createSpan({
		cls: "mica-long-dock-name",
		text: displayBlockName(
			ctx.blockAttrs?.["name"] ?? "",
			ctx.blockNamePresentation ?? {
				noteBasename: "",
				unnamedOrdinal: 1,
			},
		),
	});
	name.setAttribute("title", name.textContent ?? "");
	const primary = travel.createDiv({ cls: "mica-block-primary-actions" });
	const scopeGroup = primary.createDiv({ cls: "mica-long-copy-scope" });
	scopeGroup.dataset.micaDockGroup = "copy";
	const scope = scopeGroup.createEl("button", {
		cls: "clickable-icon mica-long-scope",
		attr: {
			type: "button",
			"aria-label": "Choose clipboard scope",
			"aria-haspopup": "dialog",
			"aria-expanded": "false",
		},
	});
	scope.createSpan({ cls: "mica-long-dock-verb", text: "Copy" });
	scope.dataset.micaDockAction = "copy";
	setIcon(scope.createSpan({ cls: "mica-long-scope-chevron" }), "chevron-down");
	let openScopePicker: DockScopePicker | null = null;
	ctx.component.register(() => {
		const picker = openScopePicker;
		openScopePicker = null;
		picker?.close();
	});
	scope.addEventListener("click", (event) => {
		event.stopPropagation();
		openScopePicker?.close();
		const picker = new DockScopePicker(
			ctx.app,
			controller,
			copyResolved,
			() => {
				if (openScopePicker !== picker) return;
				openScopePicker = null;
				scope.setAttribute("aria-expanded", "false");
				if (!scope.isConnected) return;
				(scope.getClientRects().length ? scope : navigateAnchor()).focus({ preventScroll: true });
			},
			true,
		);
		openScopePicker = picker;
		scope.setAttribute("aria-expanded", "true");
		picker.open();
	});
	const unsubscribeTarget = controller.subscribe((target) => {
		const reason =
			target.reason === "automatic"
				? "Automatic"
				: target.reason === "focused"
					? "Focused"
					: target.reason === "pinned"
						? "Pinned"
						: target.reason === "manual"
							? "Manual"
							: "Whole block";
		const compact = compactDockTargetLabel(target);
		const description = dockCopyTargetDescription(target);
		const note = ctx.blockNamePresentation?.noteBasename;
		const block = name.textContent ?? "";
		const breadcrumb =
			[
				...(note && note !== block ? [note] : []),
				block,
				...target.breadcrumb.slice(target.scope.kind === "block" ? 0 : 1),
			]
				.filter(Boolean)
				.join(" › ") || compact;
		scope.setAttribute("aria-label", `Copy. ${reason}: ${description} in ${block}`);
		scope.title = `${reason} copy target · ${breadcrumb}`;
		scopeGroup.dataset.micaDockTargetReason = target.reason;
		scopeGroup.dataset.micaDockTargetKind = target.scope.kind;
	});
	ctx.component.register(unsubscribeTarget);
	travel.appendChild(footer.cluster);
	let requestedJump: { edge: "top" | "bottom"; until: number } | undefined;
	const jumpTo = (edge: "top" | "bottom"): void => {
		requestedJump = { edge, until: performance.now() + 700 };
		scrollLongBlock(root, edge);
	};
	const jumps = travel.createDiv({ cls: "mica-long-jumps" });
	const top = iconButton(jumps, "mica-head-btn mica-long-jump is-top", "arrow-up-to-line", "Jump to top of block");
	top.dataset.micaDockAction = "jump-top";
	const bottom = iconButton(
		jumps,
		"mica-head-btn mica-long-jump is-bottom",
		"arrow-down-to-line",
		"Jump to bottom of block",
	);
	bottom.dataset.micaDockAction = "jump-bottom";
	top.addEventListener("click", () => jumpTo("top"));
	bottom.addEventListener("click", () => jumpTo("bottom"));
	footer.slot.appendChild(travel);

	const jumpOnly = dock.createDiv({ cls: "mica-long-travel is-jumps-only" });
	const jumpOnlyGroup = jumpOnly.createDiv({ cls: "mica-long-jumps" });
	const jumpOnlyTop = iconButton(
		jumpOnlyGroup,
		"mica-head-btn mica-long-jump is-top",
		"arrow-up-to-line",
		"Jump to top of block",
	);
	jumpOnlyTop.dataset.micaDockAction = "jump-top";
	const jumpOnlyBottom = iconButton(
		jumpOnlyGroup,
		"mica-head-btn mica-long-jump is-bottom",
		"arrow-down-to-line",
		"Jump to bottom of block",
	);
	jumpOnlyBottom.dataset.micaDockAction = "jump-bottom";
	jumpOnlyTop.addEventListener("click", () => jumpTo("top"));
	jumpOnlyBottom.addEventListener("click", () => jumpTo("bottom"));

	const actionLayout = ctx.dockActionLayout ?? DEFAULT_DOCK_ACTION_LAYOUT;
	const layout = new Set(actionLayout);
	const optionalActions = new Map<DockActionId, HTMLElement>();
	for (const element of travel.querySelectorAll<HTMLElement>("[data-mica-dock-action]")) {
		const id = element.dataset.micaDockAction as DockActionId | undefined;
		if (id) optionalActions.set(id, element);
	}
	optionalActions.set("copy", scopeGroup);
	if (layout.has("navigator")) {
		const navigator = iconButton(footer.cluster, "mica-head-btn", "list-tree", "Object navigator");
		navigator.dataset.micaDockAction = "navigator";
		navigator.addEventListener("click", () => openNavigator(cst, root, ctx));
		optionalActions.set("navigator", navigator);
	}
	if (layout.has("appearance") && ctx.editable) {
		const appearance = iconButton(footer.cluster, "mica-head-btn", "palette", "Block appearance");
		appearance.dataset.micaDockAction = "appearance";
		appearance.addEventListener("click", () => openAppearance(root, ctx));
		optionalActions.set("appearance", appearance);
	}
	const navigateActions: ActionSpec[] = [];
	const navigate = mountActionMenu(
		primary,
		() => navigateActions,
		"mica-head-btn mica-long-navigate",
		"Navigate",
		ctx.app,
	);
	navigate.button.empty();
	navigate.button.createSpan({ cls: "mica-long-dock-verb", text: "Navigate" });
	setIcon(navigate.button.createSpan({ cls: "mica-long-scope-chevron" }), "chevron-down");
	navigate.button.dataset.micaAction = "navigate";
	primary.insertBefore(navigate.button, scopeGroup);
	ctx.component.register(navigate.destroy);
	const navigateAnchor = (): HTMLElement =>
		navigate.button.isConnected && navigate.button.getClientRects().length
			? navigate.button
			: scope.isConnected && scope.getClientRects().length
				? scope
				: blockToolAnchor(root, "navigator")();
	if (layout.has("navigator")) {
		navigateActions.push({
			id: "navigator",
			label: "Object Navigator",
			icon: "list-tree",
			run: () => openNavigator(cst, root, ctx, navigateAnchor),
		});
	}
	const responsiveHost = createDiv();
	responsiveHost.className = "mica-long-responsive-host";
	travel.insertBefore(responsiveHost, jumps);
	const tabs = ctx.navigationTabs ?? [];
	if (layout.has("all-tabs") && tabs.length) {
		const choiceButton = iconButton(footer.cluster, "mica-head-btn", "panels-top-left", "All tabs");
		choiceButton.dataset.micaDockAction = "all-tabs";
		choiceButton.setAttribute("aria-haspopup", "dialog");
		const openPicker = mountTabPicker(ctx.app, ctx.component);
		choiceButton.addEventListener("click", () => {
			const choices = tabs;
			const first = choices[0];
			if (!first) return;
			const direct = responsiveHost.querySelector<HTMLElement>('[data-mica-action="all-tabs"]');
			const anchor = navigate.button.getClientRects().length
				? navigate.button
				: choiceButton.getClientRects().length
					? choiceButton
					: direct?.getClientRects().length
						? direct
						: (responsiveHost.querySelector<HTMLElement>('[data-mica-responsive-role="overflow"]') ?? root);
			const singleGroup = choices.every((tab) => tab.group === first.group);
			const current = singleGroup ? (ctx.ui?.active.get(pathKey(first.path.slice(0, -1))) ?? 0) : -1;
			openPicker(
				anchor,
				choices,
				current,
				(index) => revealNode(ctx, root, { path: choices[index].path, kind: "tab" }),
				() => (anchor.isConnected && anchor.getClientRects().length ? anchor : navigateAnchor()),
			);
		});
		optionalActions.set("all-tabs", choiceButton);
		navigateActions.unshift({
			id: "all-tabs",
			label: "Tab Navigator",
			icon: "panels-top-left",
			run: () => choiceButton.click(),
		});
	}
	const responsiveActions = mountResponsiveActionStrip(
		responsiveHost,
		() =>
			actionLayout
				.filter((id) => id !== "copy" && id !== "history" && id !== "navigator" && id !== "all-tabs")
				.map((id, index): ActionSpec | null => {
					const element = optionalActions.get(id);
					const definition = DOCK_ACTION_OPTIONS.find((option) => option.id === id);
					if (!element || !definition || element.dataset.micaDockAvailable === "false") return null;
					const jump = id === "jump-top" || id === "jump-bottom";
					return {
						id,
						label: element.getAttribute("aria-label") ?? definition.label,
						icon: definition.icon,
						directPriority: (jump ? 0 : Math.min(4, index + 1)) as 0 | 1 | 2 | 3 | 4,
						danger: id === "revert",
						disabled: element.instanceOf(HTMLButtonElement) ? element.disabled : false,
						run: () => element.click(),
					};
				})
				.filter((action): action is ActionSpec => action !== null),
		{
			app: ctx.app,
			source: root,
			label: "Traveling dock actions",
			className: "mica-long-responsive-actions",
			buttonClass: "mica-head-btn",
			menuClass: "mica-head-btn",
			surface: { element: travel, owner: dock, limit: root },
		},
	);
	ctx.component.register(responsiveActions.destroy);
	const refreshResponsiveActions = (): void => responsiveActions.refresh();
	root.addEventListener("mica-dock-status-change", refreshResponsiveActions);
	ctx.component.register(() => root.removeEventListener("mica-dock-status-change", refreshResponsiveActions));
	// Scope is deliberate, not based on whatever crossed a scrolling band.
	const onSelection = (event: Event): void => {
		const target = event.target as HTMLElement | null;
		if (target?.closest(".mica") !== root) return;
		controller.setSelected((event as CustomEvent<string>).detail);
	};
	const onFocusIn = (event: FocusEvent): void => {
		const target = event.target as HTMLElement | null;
		if (target?.closest(".mica") !== root) return;
		const key = target.closest<HTMLElement>("[data-mica-dock-scope]")?.dataset.micaDockScope;
		if (key) controller.setSelected(key);
	};
	root.addEventListener("mica-dock-selection", onSelection);
	root.addEventListener("focusin", onFocusIn);
	ctx.component.register(() => {
		root.removeEventListener("mica-dock-selection", onSelection);
		root.removeEventListener("focusin", onFocusIn);
	});

	const applyDockLayout = (placement: LongBlockPlacement): void => {
		const floating = mode === "contextual" && placement === "middle";
		for (const [id, element] of optionalActions) {
			const allowed = layout.has(id);
			const jump = id === "jump-top" || id === "jump-bottom";
			element.hidden = jump
				? !allowed || mode !== "contextual" || floating
				: floating
					? !allowed || id !== "history"
					: element.dataset.micaDockAvailable === "false" || id === "all-tabs";
		}
		for (const group of travel.querySelectorAll<HTMLElement>(".mica-block-edit-controls"))
			group.hidden =
				floating &&
				Array.from(group.querySelectorAll<HTMLElement>("[data-mica-dock-action]")).every(
					(control) => control.hidden,
				);
		navigate.button.hidden = !navigateActions.length;
		responsiveHost.hidden = !floating;
		jumps.hidden = floating || (!layout.has("jump-top") && !layout.has("jump-bottom"));
		if (floating) responsiveActions.refresh();
		scopeGroup.hidden = !layout.has("copy");
		primary.hidden = scopeGroup.hidden && navigate.button.hidden;
		jumpOnlyTop.hidden = !layout.has("jump-top");
		jumpOnlyBottom.hidden = !layout.has("jump-bottom");
	};
	const place = (placement: LongBlockPlacement): void => {
		const previous = root.dataset.micaLongPlacement;
		const portal = ensureEditorPortal();
		root.dataset.micaLongPlacement = placement;
		root.dataset.micaLongMode = mode;
		if (portal) {
			portal.dataset.micaLongPlacement = placement;
			portal.dataset.micaLongMode = mode;
		}
		const dismissNavigation = placement !== previous && navigate.isOpen();
		applyDockLayout(placement);
		jumpOnly.toggleClass("is-visible", mode === "jumps-only" && placement !== "short" && placement !== "bottom");
		const active = root.ownerDocument.activeElement;
		const primaryFocused = active instanceof HTMLElement && primary.contains(active);
		const jumpFocused = active instanceof HTMLElement && jumps.contains(active);
		if (mode === "contextual" && placement === "middle") dock.appendChild(travel);
		else if (mode === "contextual" && placement === "top" && headerSlot) headerSlot.appendChild(travel);
		else footer.slot.appendChild(travel);
		if (mode !== "contextual" || placement === "short" || (!headerSlot && placement === "top")) {
			inlineSlot.appendChild(primary);
		} else if (primary.parentElement !== travel) travel.insertBefore(primary, footer.cluster);
		header?.toggleClass("mica-has-inline-actions", Boolean(headerSlot?.contains(primary) && !primary.hidden));
		if ((primaryFocused || jumpFocused) && !dismissNavigation && root.ownerDocument.activeElement !== active)
			(active.getClientRects().length ? active : navigateAnchor()).focus({ preventScroll: true });
		else if (jumpFocused && !active.getClientRects().length) navigateAnchor().focus({ preventScroll: true });
		if (dismissNavigation) {
			navigate.close();
			navigateAnchor().focus({ preventScroll: true });
		}
		// Moving the real status strip into the footer changes the block's end
		// after a smooth scroll has already picked its destination.
		if (requestedJump?.edge === placement) {
			const { until } = requestedJump;
			requestedJump = undefined;
			if (performance.now() < until) scrollLongBlock(root, placement, "auto");
		}
	};
	mountLongBlockObserver(root, header, footer.bar, mode, ctx.component, place);
}

function renderVersionChip(
	root: HTMLElement,
	bar: HTMLElement,
	ctx: RenderCtx,
	chip: ChipInfo,
	revert: HTMLButtonElement,
): void {
	const p = chip.plugin;
	const btn = bar.createEl("button", {
		cls: "clickable-icon mica-chip",
		attr: { type: "button", "aria-label": "Version history", "data-mica-dock-action": "history" },
	});
	setIcon(btn.createSpan({ cls: "mica-chip-icon" }), "history");
	btn.createSpan({ cls: "mica-chip-label", text: "History" });
	const count = btn.createSpan({ cls: "mica-chip-count", text: "…" });
	btn.createSpan({ cls: "mica-chip-dot" });
	const status = btn.createSpan({ cls: "mica-chip-state" });
	btn.addEventListener("click", () => new VersionsModal(p, chip.file, chip.blockId, chip.workingCopy).open());
	let exactDirty = false;
	let unavailable = "Checking version history…";
	btn.addEventListener("contextmenu", (e) => {
		e.preventDefault();
		const menu = ownMenu(ctx, new Menu());
		const on = p.settings.autoSnapshotEnabled;
		menu.addItem((i) =>
			i
				.setTitle(on ? "Switch to manual saving" : "Switch to auto-save")
				.setIcon(on ? "pause" : "play")
				.onClick(() => p.settingTab.setAutoSnapshotEnabled(!on)),
		);
		if (on) {
			for (const secs of p.settingTab.snapshotDelaySeconds) {
				menu.addItem((i) =>
					i
						.setTitle(
							`Auto-save after ${secs}s idle${p.settings.snapshotDebounceMs === secs * 1000 ? "  ✓" : ""}`,
						)
						.onClick(() => p.settingTab.setSnapshotDelay(secs)),
				);
			}
		}
		menu.addSeparator();
		if (ctx.editHistory) {
			menu.addItem((i) =>
				i
					.setTitle(ctx.editHistory?.canUndo() ? "Undo last block edit" : "Undo unavailable")
					.setIcon("undo-2")
					.setDisabled(!ctx.editHistory?.canUndo())
					.onClick(() => ctx.editHistory?.undo()),
			);
			menu.addItem((i) =>
				i
					.setTitle(ctx.editHistory?.canRedo() ? "Redo last block edit" : "Redo unavailable")
					.setIcon("redo-2")
					.setDisabled(!ctx.editHistory?.canRedo())
					.onClick(() => ctx.editHistory?.redo()),
			);
		}
		menu.addItem((i) =>
			i
				.setTitle(exactDirty ? "Revert all block changes to HEAD" : unavailable)
				.setIcon("rotate-ccw")
				.setDisabled(!exactDirty)
				.onClick(() => void revertBlockToHead(p, chip.file, chip.blockId, versionMutationBridge(chip))),
		);
		menu.addSeparator();
		menu.addItem((i) =>
			i
				.setTitle("Save version now")
				.setIcon("save")
				.onClick(() => void saveBlockVersion(p, chip.file, chip.blockId, versionMutationBridge(chip))),
		);
		menu.showAtMouseEvent(e);
	});

	const refresh = async (): Promise<void> => {
		try {
			const state = (await p.engine.state(chip.file))[chip.blockId];
			const n = state?.versions.length ?? 0;
			const current = await currentBlockContent(chip);
			let dirty: boolean;
			let missingObject = false;
			const currentHead = state?.rawHead ?? state?.head;
			if (currentHead) {
				const store = await p.engine.historyStore(chip.file);
				const head = store ? await readObject(store, currentHead) : null;
				missingObject = head === null;
				exactDirty = !missingObject && head !== current;
				dirty = missingObject || exactDirty;
			} else {
				// An unversioned block can need its first snapshot but has no restore target.
				exactDirty = false;
				dirty = current.length > 0;
			}
			unavailable = !currentHead
				? "No snapshot to restore"
				: missingObject
					? "Snapshot unavailable"
					: "Block already matches HEAD";
			status.setText(
				!currentHead
					? "No snapshot yet"
					: missingObject
						? "Snapshot unavailable"
						: dirty
							? "Changed"
							: "Up to date",
			);
			const floating = root.dataset.micaLongMode === "contextual" && root.dataset.micaLongPlacement === "middle";
			revert.hidden = floating || !exactDirty;
			revert.dataset.micaDockAvailable = String(exactDirty);
			count.setText(String(n));
			btn.setAttr(
				"aria-label",
				`Version history — ${n} version${n === 1 ? "" : "s"}${
					missingObject ? ", head object missing" : dirty ? ", unsaved changes" : ""
				}. Right-click for auto-save options.`,
			);
			btn.toggleClass("is-dirty", dirty);
		} catch {
			exactDirty = false;
			revert.hidden = true;
			revert.dataset.micaDockAvailable = "false";
			count.setText("?");
			unavailable = "History unavailable";
			status.setText(unavailable);
			btn.setAttr("aria-label", "Version history unavailable — a history object may be missing or corrupt.");
			btn.addClass("is-dirty");
		}
		root.dispatchEvent(new CustomEvent("mica-dock-status-change"));
	};
	void refresh();
	let pulseTimer = 0;
	ctx.component.register(() => window.clearTimeout(pulseTimer));
	ctx.component.register(
		p.engine.onSnapshot((event) => {
			if (event.file.path !== chip.file.path) return;
			void refresh();
			if (!event.blockIds.includes(chip.blockId)) return;
			btn.addClass("mica-pulse");
			window.clearTimeout(pulseTimer);
			pulseTimer = window.setTimeout(() => btn.removeClass("mica-pulse"), 550);
		}),
	);
}

function versionMutationBridge(chip: ChipInfo): {
	workingCopy?: WorkingCopyProvider;
	recordDocuments?: (before: string, after: string, blockIds: readonly string[]) => void;
	acknowledgeExactState?: (document: string, blockIds: readonly string[], state: "done" | "undone") => boolean;
} {
	return {
		workingCopy: chip.workingCopy,
		recordDocuments: chip.recordDocuments,
		acknowledgeExactState: chip.acknowledgeExactState,
	};
}

async function currentBlockContent(chip: ChipInfo): Promise<string> {
	const doc = chip.workingCopy?.readDocument() ?? (await chip.plugin.app.vault.read(chip.file));
	if (doc === null) return chip.content;
	const matches = scanBlocksView(doc).filter((block) => block.closed && block.id === chip.blockId);
	if (matches.length !== 1) throw new Error(`Mica: block id is ambiguous or missing: ${chip.blockId}`);
	return doc.slice(matches[0].content_start, matches[0].content_end);
}

// ---------------------------------------------------------------------------

function renderMarkdown(md: string, el: HTMLElement, ctx: RenderCtx): void {
	if (!md.trim()) return;
	void MarkdownRenderer.render(
		ctx.app,
		protectLiteralAnglePlaceholders(md),
		el.createDiv({ cls: "mica-md-inner" }),
		ctx.sourcePath,
		ctx.component,
	);
}
