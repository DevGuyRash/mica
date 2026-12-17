/** Position a fixed Mica panel inside its own window, including split panes
 * and the smaller visual viewport above an on-screen keyboard. No observers
 * are kept on closed or unmounted panels. */
export function pinPanel(panel: HTMLElement, anchor: () => HTMLElement, align: "start" | "end" = "start"): () => void {
	const owner = panel.win;
	const viewport = owner.visualViewport;
	const position = (): void => {
		if (!panel.isConnected) return;
		const left = (viewport?.offsetLeft ?? 0) + 8;
		const top = (viewport?.offsetTop ?? 0) + 8;
		const width = Math.max(0, (viewport?.width ?? owner.innerWidth) - 16);
		const height = Math.max(0, (viewport?.height ?? owner.innerHeight) - 16);
		panel.style.setProperty("--mica-panel-width", width + "px");
		panel.style.setProperty("--mica-panel-height", height + "px");
		const target = anchor().getBoundingClientRect();
		const box = panel.getBoundingClientRect();
		const x = align === "start" ? target.left : target.right - box.width;
		const above = target.top - box.height - 4;
		const below = target.bottom + 4;
		const y = below + box.height > top + height && above >= top ? above : below;
		panel.style.left = Math.max(left, Math.min(x, left + width - box.width)) + "px";
		panel.style.top = Math.max(top, Math.min(y, top + height - box.height)) + "px";
	};
	position();
	// The content can grow after placement without a window resize (for
	// example, when the navigator expands branches from a compact state).
	const resize = new ResizeObserver(position);
	resize.observe(panel);
	owner.addEventListener("resize", position);
	viewport?.addEventListener("resize", position);
	viewport?.addEventListener("scroll", position);
	return () => {
		resize.disconnect();
		owner.removeEventListener("resize", position);
		viewport?.removeEventListener("resize", position);
		viewport?.removeEventListener("scroll", position);
	};
}
