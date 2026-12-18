import { parseCallout } from "./calloutFence";
import { parseCodeFence } from "./codeFence";
import { DragGeometry, containsPoint, intersect } from "./dragGeometry";
import type { StructOp } from "../cst/ops";

/**
 * Pointer-based drag & drop for tabs, cells, and whole groups — no HTML5 drag
 * events anywhere (they can't style ghosts, can't auto-scroll, and swallow
 * events inside CodeMirror widgets).
 *
 * The shell annotates the DOM it renders:
 *   - drop containers:  `data-mica-container="tab|cell|group"` + `data-path` +
 *     `data-len` (total CST child count, for the append slot);
 *   - orderable children: `data-mica-idx` (their RAW CST child index).
 *
 * A drag computes insertion slots from live geometry, shows one accent
 * indicator line, spring-loads tab chips (hover to switch panels mid-drag),
 * auto-scrolls near the viewport edges, cancels on Esc, and commits exactly
 * one move or combine operation on drop.
 */

export type DragKind = "tab" | "cell" | "group" | "region";

/** Exact reducer coordinates for one section that may participate in a
 * combine gesture. The kind is what the section holds; the core is the final
 * authority, while the UI uses the kind only to describe the operation and to
 * decide whether it needs the reducer's mixed-content permission. */
export type CombineKind = "markdown" | "callout" | "code";

export interface CombineSpec {
	path: number[];
	start: number;
	end: number;
	expected: string;
	key: CombineKind;
}

/** A merge whose parts are not all plain prose dissolves the callout or fence
 * into the merged section, so the reducer requires it to be asked for by name.
 * The bytes survive either way; what changes is whether the part stays
 * separately addressable. */
export function combineNeedsMixed(kinds: readonly CombineKind[]): boolean {
	return kinds.some((kind) => kind !== "markdown");
}

/** What a single content leaf holds. Blank text has no kind — it is scaffolding
 * between sections, and carries no say in how a merge is described. */
export function combineKindOf(text: string, isCode = false): CombineKind | null {
	if (!text.trim()) return null;
	if (isCode || parseCodeFence(text)) return "code";
	if (parseCallout(text)) return "callout";
	return "markdown";
}

/** The kind that decides how a merge is described and whether it needs the
 * reducer's mixed permission: plain only when every content leaf is prose. */
export function regionKind(kinds: readonly (CombineKind | null)[]): CombineKind | null {
	const present = kinds.filter((kind): kind is CombineKind => kind !== null);
	if (!present.length) return null;
	return present.find((kind) => kind !== "markdown") ?? "markdown";
}

/** Typed light-DOM hook installed by the renderer on first-class regions.
 * Keeping the source pre-image on the element (rather than in data attributes)
 * avoids lossy encoding and lets a drag capture all candidates once. */
export type CombineTargetElement = HTMLElement & { micaCombine?: CombineSpec };

/** What is being dragged: a node (tab/cell/group) or a leaf run (region). */
export interface DragSpec {
	kind: DragKind;
	fromPath: number[];
	/** Present for region drags: the leaf run `[start, end)` within `fromPath`. */
	region?: { start: number; end: number };
	/** Present only for first-class regions that can combine with another region. */
	combine?: CombineSpec;
	/** The dragged thing's serialization — enables CROSS-BLOCK moves (the
	 *  target block re-parses it via insertLeaf). Regions/groups only. */
	text?: string | (() => string);
	/** Virtual drags (nested callouts): the payload isn't a leaf run but a
	 *  text span INSIDE a region — dropping inserts `text` at the target and
	 *  rewrites the source region to `without` (expected-guarded). */
	virtualSplice?: {
		path: number[];
		start: number;
		end: number;
		expected: string;
		without: string | (() => string);
		/** How many CST nodes `text` parses into (same-container index shift). */
		insertCount: number | (() => number);
	};
}

interface Slot {
	index: number;
	into: boolean;
	/** Indicator box and distance point in viewport coordinates. */
	x: number;
	y: number;
	w: number;
	h: number;
	cx: number;
	cy: number;
	container: SlotContainer;
	/** Full structural column membership, including its offscreen cells. */
	col?: { up?: number; down?: number; members: ReadonlySet<number> };
}

/** Structure and indices are stable until drop; spring-loading only changes paint. */
interface SlotContainer {
	el: HTMLElement;
	rootEl: HTMLElement;
	parentPath: number[];
	len: number;
	depth: number;
	kids: { el: HTMLElement; idx: number }[];
	columns?: ReturnType<typeof collectCellColumns>;
	visible: DOMRectReadOnly;
	limit: DOMRectReadOnly;
}

interface CombineCandidate {
	el: CombineTargetElement;
	spec: CombineSpec;
}

interface SpringTarget {
	el: HTMLElement;
	button: HTMLElement;
}

type DropOffer = { kind: "slot"; slot: Slot } | { kind: "combine"; candidate: CombineCandidate };

/** Block roots expose their op hook for cross-block drops. */
export interface CrossBlockMove {
	sourceId: string;
	sourceExpected: string;
	targetExpected: string;
	targetOp: StructOp;
	sourceOp: StructOp;
}

export type BlockApplyHost = HTMLElement & {
	micaApply?: (op: StructOp) => boolean;
	micaApplyMany?: (ops: readonly StructOp[]) => boolean;
	micaMoveAcross?: (move: CrossBlockMove) => boolean;
	micaContent?: string;
};

interface ActiveDrag {
	spec: DragSpec;
	apply: (op: StructOp) => boolean | void;
	sourceRoot: HTMLElement;
	source: HTMLElement;
	home: DOMRectReadOnly;
	ghost: HTMLElement;
	indicator: HTMLElement;
	scroller: HTMLElement | null;
	geometry: DragGeometry;
	containers: Map<HTMLElement, SlotContainer>;
	slots: Slot[];
	advertised: DropOffer | null;
	combineTargets: Map<HTMLElement, CombineCandidate>;
	combineArmed: CombineCandidate | null;
	combineReady: CombineCandidate | null;
	combineTimer: number | null;
	combineX: number;
	combineY: number;
	pointerX: number;
	pointerY: number;
	offsetX: number;
	offsetY: number;
	markedEl: HTMLElement | null;
	springScope: Element;
	springChips: Map<HTMLElement, SpringTarget>;
	springTarget: SpringTarget | null;
	springTimer: number | null;
	frame: number | null;
	dirty: boolean;
	scrollDelta: number;
	cleanup: () => void;
}

let active: ActiveDrag | null = null;

const SPRING_LOAD_DELAY_MS = 300;
const COMBINE_DWELL_MS = 650;
const COMBINE_STATIONARY_PX = 6;
const GUTTER_PX = 12;
const MARKER_PX = 3;

const parsePath = (s: string | undefined): number[] => (s ? s.split(".").map(Number) : []);

function collectSpringChips(scope: Element): Map<HTMLElement, SpringTarget> {
	const chips = new Map<HTMLElement, SpringTarget>();
	for (const el of scope.querySelectorAll<HTMLElement>(".mica-tab-chip")) {
		const button = el.querySelector<HTMLElement>(":scope > .mica-tab-btn[data-mica-tab]");
		if (button) chips.set(el, { el, button });
	}
	return chips;
}

/**
 * Make `handle` start a drag of the node at `path`. `itemEl` is the visual
 * element the ghost clones and dims (defaults to the handle itself).
 */
export function makeDraggable(
	handle: HTMLElement,
	spec: DragKind | DragSpec,
	path: number[],
	apply: (op: StructOp) => boolean | void,
	itemEl?: HTMLElement,
): void {
	const resolved: DragSpec = typeof spec === "string" ? { kind: spec, fromPath: path } : spec;
	handle.addClass("mica-draggable");
	handle.addEventListener("pointerdown", (down: PointerEvent) => {
		if (
			active ||
			down.button !== 0 ||
			down.ctrlKey ||
			down.metaKey ||
			(down.pointerType === "touch" && !down.isPrimary)
		)
			return;
		// Native touch pan belongs to the whole label, except the explicit grip.
		if (
			resolved.kind === "tab" &&
			down.pointerType === "touch" &&
			!(down.targetNode?.instanceOf(Element) && down.targetNode.closest(".mica-tab-grip"))
		)
			return;
		const item = itemEl ?? handle;
		const win = handle.win;
		let drag: ActiveDrag | null = null;
		const detach = (): void => {
			win.removeEventListener("pointermove", move, true);
			win.removeEventListener("pointerup", up, true);
			win.removeEventListener("pointercancel", up, true);
		};
		const move = (e: PointerEvent): void => {
			if (e.pointerId !== down.pointerId) return;
			if (drag === null) {
				if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 5) return;
				drag = beginDrag(e, resolved, item, apply, () => {
					detach();
					// If no click follows, don't swallow the next real click.
					win.setTimeout(() => handle.removeEventListener("click", swallowClick, true), 0);
				});
				if (!drag) {
					detach();
					return;
				}
				handle.addEventListener("click", swallowClick, { capture: true, once: true });
			}
			if (active === drag) dragMove(drag, e);
		};
		const up = (e: PointerEvent): void => {
			if (e.pointerId !== down.pointerId) return;
			if (!drag || active !== drag) {
				detach();
				return;
			}
			e.preventDefault();
			e.stopPropagation();
			finishDrag(drag, e.type === "pointerup" ? e : null);
		};
		win.addEventListener("pointermove", move, true);
		win.addEventListener("pointerup", up, true);
		win.addEventListener("pointercancel", up, true);
	});
}

function swallowClick(e: MouseEvent): void {
	e.preventDefault();
	e.stopPropagation();
}

function beginDrag(
	e: PointerEvent,
	spec: DragSpec,
	item: HTMLElement,
	apply: (op: StructOp) => boolean | void,
	detachPointer: () => void,
): ActiveDrag | null {
	const root = item.closest<HTMLElement>(".mica");
	if (!root || active) return null;
	const doc = item.ownerDocument;
	const win = item.win;
	const rect = item.getBoundingClientRect();
	const ghost = item.cloneNode(true) as HTMLElement;
	ghost.addClass("mica-drag-ghost");
	ghost.style.width = `${Math.min(rect.width, 360)}px`;
	doc.body.appendChild(ghost);
	const indicator = doc.body.createDiv({ cls: "mica-drop-indicator" });
	item.addClass("mica-dragging");
	doc.body.addClass("mica-dnd-active");

	const containers = collectContainers(root, spec);
	const combineTargets = collectCombineTargets(root, item, spec);
	const springScope = root.closest(".cm-editor, .markdown-preview-view") ?? root;
	const springChips = collectSpringChips(springScope);
	const scroller = root.closest<HTMLElement>(".cm-scroller, .markdown-preview-view");
	function* geometryElements(): IterableIterator<HTMLElement> {
		yield item;
		if (scroller) yield scroller;
		yield* combineTargets.keys();
		yield* springChips.keys();
		for (const container of containers.values()) {
			yield container.el;
			for (const kid of container.kids) yield kid.el;
		}
	}
	const geometry = new DragGeometry(doc, geometryElements());

	const onKey = (ke: KeyboardEvent): void => {
		if (ke.key === "Escape") {
			ke.preventDefault();
			ke.stopPropagation();
			finishDrag(drag, null);
		}
	};
	const onLayout = (): void => invalidateDrag(drag);
	const onClose = (): void => finishDrag(drag, null);
	const onScroll = (event: Event): void => {
		if (geometry.tracksScroll(event.target)) onLayout();
	};
	const resize = new ResizeObserver(onLayout);
	const drag: ActiveDrag = {
		spec,
		apply,
		sourceRoot: root,
		source: item,
		home: rect,
		ghost,
		indicator,
		scroller,
		geometry,
		containers,
		slots: [],
		advertised: null,
		combineTargets,
		combineArmed: null,
		combineReady: null,
		combineTimer: null,
		combineX: e.clientX,
		combineY: e.clientY,
		pointerX: e.clientX,
		pointerY: e.clientY,
		markedEl: null,
		springScope,
		springChips,
		offsetX: e.clientX - rect.left,
		offsetY: e.clientY - rect.top,
		springTarget: null,
		springTimer: null,
		frame: null,
		dirty: false,
		scrollDelta: 0,
		cleanup: () => {
			detachPointer();
			win.removeEventListener("keydown", onKey, true);
			doc.removeEventListener("scroll", onScroll, true);
			win.removeEventListener("resize", onLayout);
			win.removeEventListener("pagehide", onClose);
			win.visualViewport?.removeEventListener("resize", onLayout);
			win.visualViewport?.removeEventListener("scroll", onLayout);
			resize.disconnect();
			ghost.remove();
			indicator.remove();
			item.removeClass("mica-dragging");
			doc.body.removeClass("mica-dnd-active");
		},
	};
	active = drag;
	win.addEventListener("keydown", onKey, true);
	doc.addEventListener("scroll", onScroll, { capture: true, passive: true });
	win.addEventListener("resize", onLayout);
	win.addEventListener("pagehide", onClose);
	win.visualViewport?.addEventListener("resize", onLayout);
	win.visualViewport?.addEventListener("scroll", onLayout);
	resize.observe(root);
	if (scroller && scroller !== root) resize.observe(scroller);
	measureDrag(drag);
	return drag;
}

/**
 * Capture the drop containers (and their orderable children) for a drag,
 * excluding the dragged node's own subtree. Queried ONCE per drag: the
 * auto-scroll loop recomputes slots every frame, and re-walking the DOM there
 * (querySelectorAll + a closest() per child) is pure waste when only the
 * geometry moves.
 */
function collectContainers(root: HTMLElement, spec: DragSpec): Map<HTMLElement, SlotContainer> {
	const { kind, fromPath } = spec;
	const wanted = kind === "group" || kind === "region" ? "group" : kind;
	const fromKey = fromPath.join(".");
	const containers = new Map<HTMLElement, SlotContainer>();
	// Regions and groups can move BETWEEN blocks (their serialization rides
	// the drag) — sweep every block in the same editor pane. Numeric paths
	// collide across blocks, so subtree/no-op exclusions stay source-scoped.
	const crossable =
		Boolean(spec.text) && Boolean(root.dataset.micaBlockId) && (kind === "region" || kind === "group");
	// Virtual drags have no leaf-run subtree either.
	const scope = root.closest(".cm-editor, .markdown-preview-view");
	const roots: HTMLElement[] =
		crossable && scope
			? Array.from(scope.querySelectorAll<HTMLElement>(".mica")).filter(
					(candidate) => candidate === root || Boolean(candidate.dataset.micaBlockId),
				)
			: [root];
	for (const rootEl of roots) {
		for (const el of Array.from(rootEl.querySelectorAll<HTMLElement>(`[data-mica-container="${wanted}"]`))) {
			if (el.closest(".mica") !== rootEl) continue; // nested block safety
			const parentPath = parsePath(el.dataset.path);
			const parentKey = parentPath.join(".");
			// Never offer slots inside the dragged node's own subtree (regions
			// are leaves — no subtree). Source block only: other blocks' paths
			// are a different coordinate space.
			if (
				rootEl === root &&
				!spec.region &&
				fromKey &&
				(parentKey === fromKey || parentKey.startsWith(`${fromKey}.`))
			)
				continue;
			// A kid belongs to THIS container only if its nearest container
			// ancestor is `el` (a region nested in a cell must never count as a
			// grid child — its idx would poison column membership).
			const kids = Array.from(el.querySelectorAll<HTMLElement>(":scope [data-mica-idx]"))
				.filter((k) => k.parentElement?.closest("[data-mica-container]") === el)
				.map((k) => ({ el: k, idx: Number(k.dataset.micaIdx ?? "0") }));
			containers.set(el, {
				el,
				rootEl,
				parentPath,
				len: Number(el.dataset.len ?? "0"),
				depth: parentPath.length,
				kids,
				columns: kind === "cell" ? collectCellColumns(kids, Number(el.dataset.cols)) : undefined,
				visible: new DOMRectReadOnly(),
				limit: new DOMRectReadOnly(),
			});
		}
	}
	return containers;
}

/** Capture compatible regions from the source block only. Cross-block targets
 * remain ordinary move destinations until the multi-block combine contract is
 * deliberately defined. */
function collectCombineTargets(
	root: HTMLElement,
	source: HTMLElement,
	spec: DragSpec,
): Map<HTMLElement, CombineCandidate> {
	const sourceSpec = spec.combine;
	const targets = new Map<HTMLElement, CombineCandidate>();
	if (!sourceSpec) return targets;
	for (const el of Array.from(root.querySelectorAll<CombineTargetElement>(".mica-region"))) {
		if (el === source || el.closest(".mica") !== root) continue;
		const target = el.micaCombine;
		// Kinds may differ: the drop simply asks for a mixed merge, exactly as the
		// menu does. Refusing unlike kinds here is what made a callout undroppable.
		if (!target || sameCombineRegion(sourceSpec, target)) continue;
		targets.set(el, { el, spec: { ...target, path: [...target.path] } });
	}
	return targets;
}

function sameCombineRegion(a: CombineSpec, b: CombineSpec): boolean {
	return (
		a.start === b.start &&
		a.end === b.end &&
		a.path.length === b.path.length &&
		a.path.every((part, index) => part === b.path[index])
	);
}

interface MeasuredKid {
	idx: number;
	raw: DOMRectReadOnly;
	visible: DOMRectReadOnly;
}

function hasArea(box: DOMRectReadOnly): boolean {
	return box.width > 0 && box.height > 0;
}

/** A visible neighbor may expose its clipped edge, not a gap past a hidden
 * neighbor. Preserve the original index/column even where the line clamps. */
function addGap(
	slots: Slot[],
	container: SlotContainer,
	index: number,
	view: DOMRectReadOnly,
	xAxis: boolean,
	position: number,
	before?: MeasuredKid,
	after?: MeasuredKid,
	col?: Slot["col"],
): void {
	const low = xAxis ? view.left : view.top;
	const high = xAxis ? view.right : view.bottom;
	const touches = (kid: MeasuredKid | undefined, edge: number): boolean =>
		!!kid &&
		hasArea(kid.visible) &&
		(xAxis
			? edge >= kid.visible.left && edge <= kid.visible.right
			: edge >= kid.visible.top && edge <= kid.visible.bottom);
	if ((!before || !hasArea(before.visible)) && (!after || !hasArea(after.visible))) return;
	// Existing insertion padding may put the first/last natural gap a few
	// pixels beyond its container even without clipping. This small allowance
	// moves that line inside; it cannot admit a pointer outside a hard clip.
	if (position < low - 5 && !touches(before, low) && !touches(after, low)) return;
	if (position > high + 5 && !touches(before, high) && !touches(after, high)) return;

	const thickness = Math.min(MARKER_PX, high - low);
	const center = Math.max(low + thickness / 2, Math.min(position, high - thickness / 2));
	const cx = xAxis ? center : view.left + view.width / 2;
	const cy = xAxis ? view.top + view.height / 2 : center;
	const w = xAxis ? thickness : view.width;
	const h = xAxis ? view.height : thickness;
	if (w <= 0 || h <= 0) return;
	slots.push({ container, index, into: false, x: cx - w / 2, y: cy - h / 2, w, h, cx, cy, col });
}

/** Vertical content lines are inset; horizontal tab lines span the rail. */
function insetAcross(view: DOMRectReadOnly): DOMRectReadOnly {
	const inset = Math.min(4, view.width / 5);
	return new DOMRectReadOnly(view.left + inset, view.top, view.width - inset * 2, view.height);
}

function addTabGaps(slots: Slot[], entry: SlotContainer, kids: readonly MeasuredKid[]): void {
	const row = entry.el.dataset.axis === "x";
	const rtl = row && entry.el.win.getComputedStyle(entry.el).direction === "rtl";
	const view = row ? entry.visible : insetAcross(entry.visible);
	const leading = (kid: MeasuredKid): number => (row ? (rtl ? kid.raw.right : kid.raw.left) : kid.raw.top);
	const trailing = (kid: MeasuredKid): number => (row ? (rtl ? kid.raw.left : kid.raw.right) : kid.raw.bottom);
	const low = row ? view.left : view.top;
	const high = row ? view.right : view.bottom;
	let before: MeasuredKid | undefined;
	for (const after of kids) {
		const to = leading(after);
		let place = to;
		if (before) {
			const from = trailing(before);
			place = (from + to) / 2;
			// The clip can end inside a real gap while its midpoint is hidden.
			// Use the reachable part without changing its raw insertion index.
			const start = Math.max(low, Math.min(from, to));
			const end = Math.min(high, Math.max(from, to));
			if (start < end && (rtl ? to < from : from < to)) place = Math.max(start, Math.min(place, end));
		}
		addGap(slots, entry, after.idx, view, row, place, before, after);
		before = after;
	}
	if (before) addGap(slots, entry, entry.len, view, row, trailing(before), before);
}

/** Match the reducer's row-major order once. Theme offsets, scroll and
 * clipping change the gap geometry, not which neighbors will be shifted. */
function collectCellColumns(kids: SlotContainer["kids"], tracks: number) {
	const columns = new Map<number, { positions: number[]; members: Set<number> }>();
	if (!Number.isSafeInteger(tracks) || tracks < 1) return [];
	for (const [position, { idx }] of kids.entries()) {
		const band = idx % tracks;
		let column = columns.get(band);
		if (!column) {
			column = { positions: [], members: new Set() };
			columns.set(band, column);
		}
		column.positions.push(position);
		column.members.add(idx);
	}
	return [...columns.values()];
}

function addCellGaps(slots: Slot[], entry: SlotContainer, kids: readonly MeasuredKid[]): void {
	if (kids.length !== entry.len) return;
	for (const { positions, members } of entry.columns ?? []) {
		const column = positions.map((position) => kids[position]);
		column.sort((a, b) => a.raw.top - b.raw.top);
		let left = Infinity;
		let right = -Infinity;
		for (const cell of column) {
			left = Math.min(left, cell.raw.left);
			right = Math.max(right, cell.raw.right);
		}
		const view = entry.visible;
		left = Math.max(left, view.left);
		right = Math.min(right, view.right);
		if (right <= left) continue;
		const band = new DOMRectReadOnly(left, view.top, right - left, view.height);
		let before: MeasuredKid | undefined;
		for (const after of column) {
			const place = before ? (before.raw.bottom + after.raw.top) / 2 : after.raw.top - 5;
			addGap(slots, entry, after.idx, band, false, place, before, after, {
				up: after.idx,
				down: before?.idx,
				members,
			});
			before = after;
		}
		if (before)
			addGap(slots, entry, before.idx + 1, band, false, before.raw.bottom + 5, before, undefined, {
				down: before.idx,
				members,
			});
	}
}

function addContentGaps(slots: Slot[], entry: SlotContainer, kids: readonly MeasuredKid[], raw: DOMRectReadOnly): void {
	// Content gaps and their children share the receiver's client clip.
	// The outer border-box remains the pointer owner, not the marker bounds.
	const view = intersect(insetAcross(entry.visible), entry.limit);
	let before: MeasuredKid | undefined;
	for (const after of kids) {
		const place = before ? (before.raw.bottom + after.raw.top) / 2 : after.raw.top - 2;
		addGap(slots, entry, after.idx, view, false, place, before, after);
		before = after;
	}
	// A stretched cell's append line sits below its existing content, not
	// through it. Clipping cannot move the append slot past a hidden tail.
	if (before) {
		const end = before.raw.bottom < raw.bottom - 16 ? raw.bottom - 6.5 : before.raw.bottom + 0.5;
		addGap(slots, entry, entry.len, view, false, end, before);
	}
}

function computeSlots(d: ActiveDrag): Slot[] {
	const { spec, geometry } = d;
	const slots: Slot[] = [];
	const fromKey = spec.fromPath.join(".");
	const fromParentKey = spec.fromPath.slice(0, -1).join(".");
	const fromIdx = spec.fromPath.at(-1) ?? -1;
	const isNoop = (s: Slot): boolean => {
		if (spec.virtualSplice || s.container.rootEl !== d.sourceRoot) return false;
		const parent = s.container.parentPath.join(".");
		if (spec.region) return parent === fromKey && s.index >= spec.region.start && s.index <= spec.region.end;
		if (parent !== fromParentKey) return false;
		if (s.col?.members.has(fromIdx)) return s.col.up === fromIdx || s.col.down === fromIdx;
		return s.index === fromIdx || s.index === fromIdx + 1;
	};
	for (const entry of d.containers.values()) {
		entry.visible = geometry.visible(entry.el, spec.kind === "tab");
		entry.limit = geometry.limit(entry.el);
		if (!hasArea(entry.visible)) continue;
		if (entry.kids.length === 0) {
			const view = entry.visible;
			const mx = Math.min(4, view.width / 5);
			const my = Math.min(4, view.height / 5);
			slots.push({
				container: entry,
				index: entry.len,
				into: true,
				x: view.left + mx,
				y: view.top + my,
				w: view.width - 2 * mx,
				h: view.height - 2 * my,
				cx: view.left + view.width / 2,
				cy: view.top + view.height / 2,
			});
			continue;
		}
		const kids = entry.kids.map(({ idx, el }) => ({ idx, raw: geometry.raw(el), visible: geometry.visible(el) }));
		if (spec.kind === "tab") addTabGaps(slots, entry, kids);
		else if (spec.kind === "cell") addCellGaps(slots, entry, kids);
		else addContentGaps(slots, entry, kids, geometry.raw(entry.el));
	}
	return slots.filter((slot) => !isNoop(slot));
}

function hitPoint(d: ActiveDrag): Element | null {
	return d.source.ownerDocument.elementFromPoint(d.pointerX, d.pointerY);
}

function nearestSlot(d: ActiveDrag, hit: Element | null): Slot | null {
	const { pointerX: x, pointerY: y } = d;
	if (!hit || (d.source.contains(hit) && containsPoint(d.home, x, y))) return null;
	// Use actual nesting, not a global comparison of CST depths: two blocks
	// can share coordinates, and a clipped or overlaid child cannot win.
	let owner: SlotContainer | undefined;
	for (let node: Element | null = hit; node; node = node.parentElement) {
		const container = node.instanceOf(HTMLElement) ? d.containers.get(node) : undefined;
		if (container && containsPoint(container.visible, x, y)) {
			owner = container;
			break;
		}
	}
	if (!owner && d.spec.kind === "tab") return null; // no forgiveness into rail tools
	const root = hit.closest(".mica");
	let best: Slot | null = null;
	let bestBandDistance = Infinity;
	let bestDist = Infinity;
	for (const slot of d.slots) {
		const entry = slot.container;
		if (
			owner
				? entry !== owner
				: entry.rootEl !== root ||
					!entry.el.parentElement?.contains(hit) ||
					containsPoint(entry.visible, x, y) || // same coordinates, but something else owns the hit
					!containsPoint(entry.limit, x, y) ||
					!containsPoint(entry.visible, x, y, GUTTER_PX)
		)
			continue;
		if (best && entry.depth < best.container.depth) continue;
		const dx = x - slot.cx;
		const dy = y - slot.cy;
		// Rank grid columns by their visible edges first. A narrow neighbor's
		// center can be closer even while the pointer is inside the wide cell.
		const bandDistance = slot.col ? Math.max(0, slot.x - x, x - (slot.x + slot.w)) : 0;
		const dist = dx * dx + dy * dy;
		if (
			!best ||
			entry.depth > best.container.depth ||
			bandDistance < bestBandDistance ||
			(bandDistance === bestBandDistance && dist < bestDist)
		) {
			best = slot;
			bestBandDistance = bandDistance;
			bestDist = dist;
		}
	}
	return best;
}

function measureDrag(d: ActiveDrag): void {
	d.geometry.reset();
	d.home = d.geometry.visible(d.source);
	d.slots = computeSlots(d);
}

function invalidateDrag(d: ActiveDrag): void {
	if (active !== d) return;
	d.dirty = true;
	requestDragFrame(d);
}

function requestDragFrame(d: ActiveDrag): void {
	if (d.frame !== null) return;
	d.frame = d.source.win.requestAnimationFrame(() => {
		d.frame = null;
		if (active !== d) return;
		if (!d.source.isConnected) {
			finishDrag(d, null);
			return;
		}
		let moved = false;
		let stopped = false;
		if (d.scrollDelta !== 0 && d.scroller) {
			const before = d.scroller.scrollTop;
			d.scroller.scrollTop += d.scrollDelta;
			moved = d.scroller.scrollTop !== before;
			if (!moved) {
				d.scrollDelta = 0;
				stopped = true;
			}
		}
		if (d.dirty || moved) {
			d.dirty = false;
			measureDrag(d);
			presentDrag(d, true);
		} else if (stopped) presentDrag(d, false);
		if (d.scrollDelta !== 0) requestDragFrame(d);
	});
}

/** Resize callbacks must not reveal the selected tab and undo a held pan. */
export function refreshTabDrag(rail: HTMLElement): boolean {
	const d = active;
	if (!d || !d.springScope.contains(rail)) return false;
	invalidateDrag(d);
	return true;
}

function dragMove(d: ActiveDrag, e: PointerEvent): void {
	if (!d.source.isConnected) {
		finishDrag(d, null);
		return;
	}
	d.pointerX = e.clientX;
	d.pointerY = e.clientY;
	const margin = 48;
	const speed = (edgeDist: number): number => Math.ceil(((margin - edgeDist) / margin) * 14);
	const viewport = d.scroller ? d.geometry.visible(d.scroller, true) : null;
	d.scrollDelta = !viewport
		? 0
		: e.clientY < viewport.top + margin
			? -speed(e.clientY - viewport.top)
			: e.clientY > viewport.bottom - margin
				? speed(viewport.bottom - e.clientY)
				: 0;
	if (d.scrollDelta !== 0) requestDragFrame(d);
	presentDrag(d, false);
	d.ghost.style.transform = `translate(${e.clientX - d.offsetX}px, ${e.clientY - d.offsetY}px)`;
}

function springAt(d: ActiveDrag, hit: Element | null): SpringTarget | null {
	const chip = hit?.closest<HTMLElement>(".mica-tab-chip");
	const target = chip && d.springChips.get(chip);
	if (!target || target.button.classList.contains("is-active")) return null;
	return containsPoint(d.geometry.visible(target.el), d.pointerX, d.pointerY) ? target : null;
}

function combineAt(d: ActiveDrag, hit: Element | null): CombineCandidate | null {
	const el = hit?.closest<HTMLElement>(".mica-region");
	const candidate = el && d.combineTargets.get(el);
	if (!candidate) return null;
	const visible = d.geometry.visible(candidate.el);
	const raw = d.geometry.raw(candidate.el);
	const x = d.pointerX;
	const y = d.pointerY;
	if (!containsPoint(visible, x, y)) return null;
	// Clipping doesn't turn a region's move-only edge into a combine target.
	const insetX = Math.min(24, Math.max(6, raw.width * 0.18));
	const insetY = Math.min(20, Math.max(6, raw.height * 0.18));
	return x >= raw.left + insetX && x <= raw.right - insetX && y >= raw.top + insetY && y <= raw.bottom - insetY
		? candidate
		: null;
}

function presentDrag(d: ActiveDrag, moved: boolean): void {
	// One actual hit is shared by the gap, spring and combine interpretations.
	const hit = hitPoint(d);
	const slot = nearestSlot(d, hit);
	const spring = springAt(d, hit);
	const combine = d.scrollDelta !== 0 || spring ? null : combineAt(d, hit);
	if (moved) clearCombineIntent(d);
	updateSpring(d, spring);
	updateCombine(d, combine);
	paintDropIndicator(d, slot);
}

function clearSpring(d: ActiveDrag): void {
	if (d.springTimer !== null) d.source.win.clearTimeout(d.springTimer);
	d.springTimer = null;
	d.springTarget?.el.removeClass("mica-spring-pending");
	d.springTarget = null;
}

function updateSpring(d: ActiveDrag, target: SpringTarget | null): void {
	if (target === d.springTarget) return;
	clearSpring(d);
	if (!target) return;
	d.springTarget = target;
	target.el.addClass("mica-spring-pending");
	d.springTimer = d.source.win.setTimeout(() => {
		if (active !== d || d.springTarget !== target) return;
		clearSpring(d);
		// Native scrolling/layout can precede its queued event. Recheck the
		// live hit, not only the timer's originally armed candidate.
		measureDrag(d);
		if (d.source.isConnected && springAt(d, hitPoint(d)) === target) {
			clearCombineIntent(d);
			target.button.click();
			measureDrag(d);
		}
		if (active === d) presentDrag(d, true);
	}, SPRING_LOAD_DELAY_MS);
}

function clearCombineIntent(d: ActiveDrag): void {
	if (d.combineTimer !== null) d.source.win.clearTimeout(d.combineTimer);
	d.combineTimer = null;
	d.combineArmed?.el.removeClass("mica-combine-arming");
	d.combineReady?.el.removeClass("mica-combine-ready");
	d.combineArmed = null;
	d.combineReady = null;
}

function combineIsStationary(d: ActiveDrag): boolean {
	return Math.hypot(d.pointerX - d.combineX, d.pointerY - d.combineY) <= COMBINE_STATIONARY_PX;
}

function updateCombine(d: ActiveDrag, candidate: CombineCandidate | null): void {
	if (candidate === d.combineArmed && combineIsStationary(d)) return;
	clearCombineIntent(d);
	if (!candidate) return;
	d.combineArmed = candidate;
	d.combineX = d.pointerX;
	d.combineY = d.pointerY;
	candidate.el.addClass("mica-combine-arming");
	d.combineTimer = d.source.win.setTimeout(() => {
		if (active !== d || d.combineArmed !== candidate) return;
		d.combineTimer = null;
		measureDrag(d);
		const hit = hitPoint(d);
		if (
			d.dirty ||
			d.scrollDelta !== 0 ||
			springAt(d, hit) ||
			!d.source.isConnected ||
			combineAt(d, hit) !== candidate ||
			!combineIsStationary(d)
		) {
			clearCombineIntent(d);
			presentDrag(d, false);
			return;
		}
		candidate.el.removeClass("mica-combine-arming");
		candidate.el.addClass("mica-combine-ready");
		d.combineReady = candidate;
		paintDropIndicator(d, nearestSlot(d, hit));
	}, COMBINE_DWELL_MS);
}

function paintDropIndicator(d: ActiveDrag, slot: Slot | null): void {
	const ready = d.combineReady;
	const offer: DropOffer | null = ready
		? { kind: "combine", candidate: ready }
		: slot
			? { kind: "slot", slot }
			: null;
	const mark =
		!ready && slot && !slot.into && (d.spec.kind === "region" || d.spec.kind === "group")
			? slot.container.el
			: null;
	if (mark !== d.markedEl) {
		d.markedEl?.removeClass("mica-drop-inside");
		mark?.addClass("mica-drop-inside");
		d.markedEl = mark;
	}
	d.advertised = offer;
	d.indicator.toggleClass("is-combine-ready", ready !== null);
	d.indicator.toggleClass("is-into", !ready && !!slot?.into);
	if (!offer) {
		d.indicator.setCssStyles({ display: "none" });
		return;
	}
	const box =
		offer.kind === "combine"
			? d.geometry.visible(offer.candidate.el)
			: new DOMRectReadOnly(offer.slot.x, offer.slot.y, offer.slot.w, offer.slot.h);
	const bounds = offer.kind === "combine" ? d.geometry.limit(offer.candidate.el) : offer.slot.container.visible;
	// A body-portaled marker's shadow must respect the same boundary.
	d.indicator.style.clipPath = `inset(${bounds.top - box.top}px ${box.right - bounds.right}px ${box.bottom - bounds.bottom}px ${bounds.left - box.left}px)`;
	d.indicator.setCssStyles({ display: "block" });
	d.indicator.style.transform = `translate(${box.left}px, ${box.top}px)`;
	d.indicator.style.width = `${box.width}px`;
	d.indicator.style.height = `${box.height}px`;
}

function revalidateOffer(d: ActiveDrag, e: PointerEvent): DropOffer | null {
	const offer = d.advertised;
	if (!offer || !d.source.isConnected || !d.sourceRoot.isConnected) return null;
	d.pointerX = e.clientX;
	d.pointerY = e.clientY;
	measureDrag(d);
	const hit = hitPoint(d);
	if (offer.kind === "combine")
		return combineIsStationary(d) && !springAt(d, hit) && combineAt(d, hit) === offer.candidate ? offer : null;

	const fresh = nearestSlot(d, hit);
	const seen = offer.slot;
	if (!fresh || seen.container !== fresh.container || seen.index !== fresh.index) return null;
	// A column gap can share a flow index with a structurally different move.
	return columnMoveTarget(d, seen) === columnMoveTarget(d, fresh) ? offer : null;
}

/** Undefined leaves the source column; null is an invalid same-column move. */
function columnMoveTarget(d: ActiveDrag, slot: Slot): number | null | undefined {
	const fromIdx = d.spec.fromPath.at(-1) ?? -1;
	const col = slot.col;
	if (
		d.spec.kind !== "cell" ||
		!col?.members.has(fromIdx) ||
		slot.container.parentPath.join(".") !== d.spec.fromPath.slice(0, -1).join(".")
	)
		return undefined;
	return (col.up !== undefined && fromIdx > col.up ? col.up : col.down) ?? null;
}

function finishDrag(d: ActiveDrag, released: PointerEvent | null): void {
	if (active !== d) return;
	const offer = released ? revalidateOffer(d, released) : null;
	active = null;
	if (d.frame !== null) d.source.win.cancelAnimationFrame(d.frame);
	clearSpring(d);
	clearCombineIntent(d);
	d.markedEl?.removeClass("mica-drop-inside");
	d.cleanup();
	if (!offer) return;
	const { apply } = d;
	const combineTarget = offer.kind === "combine" ? offer.candidate.spec : null;
	const combineSource = d.spec.combine;
	if (combineSource && combineTarget) {
		apply({
			op: "combineRegions",
			allowMixed: combineNeedsMixed([combineSource.key, combineTarget.key]),
			sourcePath: combineSource.path,
			sourceStart: combineSource.start,
			sourceEnd: combineSource.end,
			sourceExpected: combineSource.expected,
			targetPath: combineTarget.path,
			targetStart: combineTarget.start,
			targetEnd: combineTarget.end,
			targetExpected: combineTarget.expected,
		});
		return;
	}
	if (offer.kind !== "slot") return;
	const slot = offer.slot;
	const { index, container } = slot;
	const { parentPath } = container;
	const vs = d.spec.virtualSplice;
	const text = materialize(d.spec.text);
	if (vs && text) {
		// Nested-callout drag: insert the dedented callout at the target, then
		// rewrite the source region without it. Same-container inserts shift
		// the region's indices — adjust by the payload's parsed node count.
		const targetOp: StructOp = { op: "insertLeaf", path: parentPath, at: index, text };
		const sameContainer =
			container.rootEl === d.sourceRoot && parentPath.join(".") === vs.path.join(".") && index <= vs.start;
		const shift = sameContainer ? materializeNumber(vs.insertCount) : 0;
		const sourceOp: StructOp = {
			op: "saveRegion",
			path: vs.path,
			start: vs.start + shift,
			end: vs.end + shift,
			expected: vs.expected,
			text: materialize(vs.without) ?? "",
		};
		if (container.rootEl === d.sourceRoot) {
			// Same block: one reducer batch and one document transaction.
			const host = d.sourceRoot as BlockApplyHost;
			// Virtual indices may shift, so preserve the existing target-then-source order.
			host.micaApplyMany?.([targetOp, sourceOp]);
		} else {
			applyCrossBlock(d, container.rootEl, targetOp, sourceOp);
		}
		return;
	}
	if (container.rootEl !== d.sourceRoot) {
		if (!text) return;
		const targetOp: StructOp = { op: "insertLeaf", path: parentPath, at: index, text };
		const sourceOp: StructOp = d.spec.region
			? {
					op: "saveRegion",
					path: d.spec.fromPath,
					start: d.spec.region.start,
					end: d.spec.region.end,
					expected: text,
					text: "",
				}
			: { op: "deleteNode", path: d.spec.fromPath };
		applyCrossBlock(d, container.rootEl, targetOp, sourceOp);
		return;
	}
	if (d.spec.region) {
		apply({
			op: "moveRegion",
			path: d.spec.fromPath,
			start: d.spec.region.start,
			end: d.spec.region.end,
			toParent: parentPath,
			toIndex: index,
		});
		return;
	}
	const from = d.spec.fromPath.at(-1) ?? -1;
	const to = columnMoveTarget(d, slot);
	if (to !== undefined) {
		// Same column: bubble within it — the other columns must not move.
		if (to !== null && to !== from) apply({ op: "moveCellInColumn", path: parentPath, from, to });
		return;
	}
	apply({
		op: "moveNode",
		from: d.spec.fromPath,
		toParent: parentPath,
		toIndex: index,
	});
}

function materialize(value: string | (() => string) | undefined): string | undefined {
	return typeof value === "function" ? value() : value;
}

function materializeNumber(value: number | (() => number)): number {
	return typeof value === "function" ? value() : value;
}

/** Cross-block moves inside one editor are reduced against two fresh block
 * CSTs and dispatched together by the target widget. Stable ids and exact
 * whole-block pre-images make a stale drag reject instead of duplicate. */
function applyCrossBlock(d: ActiveDrag, root: HTMLElement, targetOp: StructOp, sourceOp: StructOp): boolean {
	const source = d.sourceRoot as BlockApplyHost;
	const target = root as BlockApplyHost;
	const sourceId = source.dataset.micaBlockId;
	if (!sourceId || !source.micaContent || !target.micaContent || !target.micaMoveAcross) return false;
	return target.micaMoveAcross({
		sourceId,
		sourceExpected: source.micaContent,
		targetExpected: target.micaContent,
		targetOp,
		sourceOp,
	});
}
