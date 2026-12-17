/** One gesture's geometry reader. Structural ancestry is captured once; raw
 * boxes and intersections are shared by all consumers for one layout frame. */
export class DragGeometry {
	private readonly clips = new Map<HTMLElement, ClipAxes>();
	private readonly owners = new Set<EventTarget>();
	private readonly boxes = new Map<HTMLElement, DOMRectReadOnly>();
	private readonly clientBoxes = new Map<HTMLElement, DOMRectReadOnly>();
	private readonly descendantClips = new Map<HTMLElement, DOMRectReadOnly>();
	private readonly visiblePaint = new Map<HTMLElement, DOMRectReadOnly>();
	private readonly visibleClients = new Map<HTMLElement, DOMRectReadOnly>();
	private viewport: DOMRectReadOnly;

	constructor(
		private readonly doc: Document,
		elements: Iterable<HTMLElement>,
	) {
		this.viewport = this.viewportBox();
		this.owners.add(doc);
		for (const element of elements) {
			for (
				let parent: HTMLElement | null = element;
				parent && !this.clips.has(parent);
				parent = parent.parentElement
			) {
				const style = element.win.getComputedStyle(parent);
				const paint = /\b(?:paint|strict|content)\b/.test(style.contain);
				const axes = {
					parent: parent.parentElement,
					x: paint || clipsOverflow(style.overflowX),
					y: paint || clipsOverflow(style.overflowY),
				};
				this.clips.set(parent, axes);
				if (axes.x || axes.y) this.owners.add(parent);
			}
		}
	}

	private viewportBox(): DOMRectReadOnly {
		const frame = this.doc.defaultView?.visualViewport;
		return new DOMRectReadOnly(
			frame?.offsetLeft ?? 0,
			frame?.offsetTop ?? 0,
			frame?.width ?? this.doc.documentElement.clientWidth,
			frame?.height ?? this.doc.documentElement.clientHeight,
		);
	}

	tracksScroll(target: EventTarget | null): boolean {
		return target !== null && this.owners.has(target);
	}

	reset(): void {
		this.boxes.clear();
		this.clientBoxes.clear();
		this.descendantClips.clear();
		this.visiblePaint.clear();
		this.visibleClients.clear();
		this.viewport = this.viewportBox();
	}

	raw(el: HTMLElement): DOMRectReadOnly {
		const cached = this.boxes.get(el);
		if (cached) return cached;
		const box = el.getBoundingClientRect();
		this.boxes.set(el, box);
		return box;
	}

	private client(el: HTMLElement): DOMRectReadOnly {
		const cached = this.clientBoxes.get(el);
		if (cached) return cached;
		const box = this.raw(el);
		// Client edges exclude borders and both scrollbar placements. Client
		// dimensions are layout pixels; the box can be in a scaled host pane.
		const sx = el.offsetWidth ? box.width / el.offsetWidth : 1;
		const sy = el.offsetHeight ? box.height / el.offsetHeight : 1;
		const client = new DOMRectReadOnly(
			box.left + el.clientLeft * sx,
			box.top + el.clientTop * sy,
			el.clientWidth * sx,
			el.clientHeight * sy,
		);
		this.clientBoxes.set(el, client);
		return client;
	}

	/** Hard clip for children. Only clipping axes constrain descendants. */
	limit(el: HTMLElement): DOMRectReadOnly {
		const cached = this.descendantClips.get(el);
		if (cached) return cached;
		const axes = this.clips.get(el);
		const outer = axes?.parent ? this.limit(axes.parent) : this.viewport;
		const limit = axes && (axes.x || axes.y) ? intersect(outer, this.client(el), axes.x, axes.y) : outer;
		this.descendantClips.set(el, limit);
		return limit;
	}

	/** Element paint area, or its client area when the element receives a drop. */
	visible(el: HTMLElement, receiver = false): DOMRectReadOnly {
		const cache = receiver ? this.visibleClients : this.visiblePaint;
		const cached = cache.get(el);
		if (cached) return cached;
		const parent = this.clips.get(el)?.parent;
		const outer = parent ? this.limit(parent) : this.viewport;
		const visible = intersect(receiver ? this.client(el) : this.raw(el), outer);
		cache.set(el, visible);
		return visible;
	}
}

interface ClipAxes {
	parent: HTMLElement | null;
	x: boolean;
	y: boolean;
}

function clipsOverflow(value: string): boolean {
	return value === "auto" || value === "scroll" || value === "hidden" || value === "clip" || value === "overlay";
}

export function intersect(a: DOMRectReadOnly, b: DOMRectReadOnly, x = true, y = true): DOMRectReadOnly {
	const left = x ? Math.max(a.left, b.left) : a.left;
	const top = y ? Math.max(a.top, b.top) : a.top;
	const right = x ? Math.min(a.right, b.right) : a.right;
	const bottom = y ? Math.min(a.bottom, b.bottom) : a.bottom;
	return new DOMRectReadOnly(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
}

export function containsPoint(box: DOMRectReadOnly, x: number, y: number, margin = 0): boolean {
	return (
		box.width > 0 &&
		box.height > 0 &&
		x >= box.left - margin &&
		y >= box.top - margin &&
		x < box.right + margin &&
		y < box.bottom + margin
	);
}
