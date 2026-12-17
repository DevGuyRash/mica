import { $, browser, expect } from "@wdio/globals";
import { seedAndOpenNote as seedAndOpen } from "../helpers";

/**
 * Drag & drop stress suite. Every scenario drives the REAL pointer pipeline
 * (pointerdown on a grip → threshold move → targeted moves → pointerup) and
 * asserts the resulting DOCUMENT text — the only truth that matters, since
 * every drop is one `moveNode`/`moveRegion` op through the shared reducer.
 *
 * Regression anchors (user round 4):
 *  - callouts are draggable units (parser gives them their own leaf);
 *  - the indicator NEVER sits in a no-op gap (the gaps hugging the dragged
 *    item are excluded), so "drag below the next item" shows BELOW it;
 *  - Esc cancels without touching the note.
 */

async function waitForSelector(sel: string, min = 1): Promise<void> {
	await browser.waitUntil(
		() => browser.executeObsidian((_, s, m) => document.querySelectorAll(s).length >= m, sel, min),
		{ timeout: 8000, timeoutMsg: `never rendered: ${sel}` },
	);
}

async function docContains(pred: string): Promise<string> {
	return browser.executeObsidian(({ app, obsidian }, _p) => {
		return app.workspace.getActiveViewOfType(obsidian.MarkdownView)?.editor.getValue() ?? "";
	}, pred);
}

type MoveNote = {
	file: string;
	sourceId: string;
	target: "below-group" | { prependIn: string };
	before: string;
	after: string;
};

type MoveProbe = {
	transactions: { before: string; after: string; ranges: number[][] }[];
	dispose(): void;
};
type MoveWindow = Window & { micaMoveProbe?: MoveProbe };

/** Move the first callout through the live grip. The footer isn't a root gap,
 * and the padding above a tab's first region belongs to the outer block. */
async function moveFirstCallout({ file, sourceId, target, before, after }: MoveNote) {
	await seedAndOpen(file, before);
	const block = (id: string) => '.mica-lp[data-mica-block-id="' + id + '"]';
	const first = ' .mica-tab-panel.is-active .mica-tab-body > .mica-region[data-mica-idx="0"]';
	const source = block(sourceId) + first;
	const grip = source + " > .mica-region-tools .mica-region-grip";
	const below = target === "below-group";
	const edge = below ? block(sourceId) + " > .mica-block-body > .mica-tabs" : block(target.prependIn) + first;
	await $(grip).waitForExist();
	await $(grip).waitForStable();
	await $(edge).waitForExist();
	await $(edge).waitForStable();

	const pointer = () => browser.action("pointer", { id: "first-callout" });
	try {
		const start = await browser.executeObsidian(
			({ app, obsidian, require }, path, original, handle) => {
				const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
				if (view?.file?.path !== path || view.editor.getValue() !== original)
					throw new Error("Wrong initial note");
				const grip = view.containerEl.querySelector<HTMLElement>(handle)!;
				// A single final copy alone cannot exclude a separate deletion and insertion.
				const { EditorView } = require("@codemirror/view") as typeof import("@codemirror/view");
				const { StateEffect, Compartment } = require("@codemirror/state") as typeof import("@codemirror/state");
				const cm = EditorView.findFromDOM(grip.closest<HTMLElement>(".cm-editor")!);
				if (!cm || cm.state.doc.toString() !== original) throw new Error("Expected the active note editor");
				const recorder = new Compartment();
				const probe: MoveProbe = {
					transactions: [],
					dispose() {
						delete (window as MoveWindow).micaMoveProbe;
						cm.dispatch({ effects: recorder.reconfigure([]) });
					},
				};
				(window as MoveWindow).micaMoveProbe = probe;
				const listener = EditorView.updateListener.of(({ transactions }) => {
					for (const tr of transactions) {
						if (!tr.docChanged) continue;
						const ranges: number[][] = [];
						tr.changes.iterChangedRanges((from, to) => ranges.push([from, to]));
						probe.transactions.push({
							before: tr.startState.doc.toString(),
							after: tr.newDoc.toString(),
							ranges,
						});
					}
				});
				cm.dispatch({ effects: StateEffect.appendConfig.of(recorder.of(listener)) });
				const r = grip.getBoundingClientRect();
				return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
			},
			file,
			before,
			grip,
		);
		await pointer().move(start).perform(true);
		await browser.waitUntil(
			() =>
				browser.executeObsidian(
					(_, selector, p) =>
						!!document.querySelector(selector)?.contains(document.elementFromPoint(p.x, p.y)),
					grip,
					start,
				),
			{ timeoutMsg: "Source grip does not own the pointer" },
		);
		await pointer()
			.down()
			.move({ x: start.x - 8, y: start.y + 2, duration: 90 })
			.perform(true);
		await browser.waitUntil(() =>
			browser.executeObsidian(
				(_, selector) => !!document.querySelector(selector)?.hasClass("mica-dragging"),
				source,
			),
		);
		const point = await browser.executeObsidian(
			(_, selector, atRoot) => {
				const el = document.querySelector<HTMLElement>(selector)!;
				const r = el.getBoundingClientRect();
				const y = atRoot
					? (r.bottom + el.closest(".mica-block-body")!.getBoundingClientRect().bottom) / 2
					: r.top + 5;
				return { x: Math.round(r.left + Math.min(40, r.width / 2)), y: Math.round(y) };
			},
			edge,
			below,
		);
		await pointer()
			.move({ ...point, duration: 160 })
			.perform(true);
		await browser.waitUntil(
			() =>
				browser.executeObsidian(
					(_, selector, atRoot, p) => {
						const el = document.querySelector<HTMLElement>(selector)!;
						const owner = el.closest(atRoot ? ".mica-block-body" : ".mica-tab-body")!;
						const r = el.getBoundingClientRect();
						const hit = document.elementFromPoint(p.x, p.y);
						const owned = atRoot
							? hit === owner && p.y >= r.bottom && p.y < owner.getBoundingClientRect().bottom
							: el.contains(hit);
						const marker = document.querySelector<HTMLElement>("body > .mica-drop-indicator");
						if (
							!owned ||
							!owner.hasClass("mica-drop-inside") ||
							!marker?.checkVisibility({ opacityProperty: true, visibilityProperty: true })
						)
							return false;
						const bar = marker.getBoundingClientRect();
						return (
							bar.left <= p.x &&
							p.x < bar.right &&
							bar.top >= 0 &&
							bar.bottom <= innerHeight &&
							bar.height > 0 &&
							Math.abs(bar.top + bar.height / 2 - (atRoot ? r.bottom : r.top)) <= 5
						);
					},
					edge,
					below,
					point,
				),
			{ timeoutMsg: "Expected the insertion line at the physically owned destination" },
		);
		await pointer().up().perform();

		const result = await browser.executeObsidian(async ({ app, obsidian }, path) => {
			const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
			if (view?.file?.path !== path || document.body.hasClass("mica-dnd-active"))
				throw new Error("Drop did not settle in its note");
			await view.save();
			return {
				disk: await app.vault.adapter.read(path),
				editor: view.editor.getValue(),
				transactions: (window as MoveWindow).micaMoveProbe!.transactions,
			};
		}, file);
		expect(result.editor).toBe(after);
		expect(result.disk).toBe(after);
		expect(result.transactions).toHaveLength(1);
		const [move] = result.transactions;
		expect(move.before).toBe(before);
		expect(move.after).toBe(after);
		expect(move.ranges).toHaveLength(below ? 1 : 2);
		if (!below) expect(move.ranges[0][1]).toBeLessThan(move.ranges[1][0]);
	} finally {
		const dragging = await browser.executeObsidian(() => {
			(window as MoveWindow).micaMoveProbe?.dispose();
			return document.body.hasClass("mica-dnd-active");
		});
		if (dragging) await browser.keys(["Escape"]);
		await browser.releaseActions();
	}
}

describe("drag & drop stress", function () {
	it("a callout drags BELOW its following sibling — indicator shown below it, not above", async function () {
		await seedAndOpen(
			"DndCallouts.md",
			"Intro.\n\n```mica id=dnd-1\ntab: Main\nprose intro\n\n> [!note] Alpha\n\n> [!tip] Beta\n\n> [!warning] Gamma\n```\n",
		);
		await waitForSelector(".mica-lp .mica-region", 4); // prose + 3 callouts
		const probe = await browser.executeObsidian(async () => {
			const regions = Array.from(document.querySelectorAll(".mica-lp .mica-region")) as HTMLElement[];
			const beta = regions.find((r) => r.textContent?.includes("Beta"));
			const gamma = regions.find((r) => r.textContent?.includes("Gamma"));
			const grip = beta?.querySelector(".mica-region-grip") as HTMLElement | null;
			if (!beta || !gamma || !grip) return { ok: false, indTop: -1, gammaBottom: -1 };
			const rb = beta.getBoundingClientRect();
			const rg = gamma.getBoundingClientRect();
			const opts = (x: number, y: number): PointerEventInit => ({
				bubbles: true,
				cancelable: true,
				clientX: x,
				clientY: y,
				button: 0,
				pointerId: 1,
			});
			grip.dispatchEvent(new PointerEvent("pointerdown", opts(rb.right - 10, rb.top + 6)));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rb.right - 20, rb.top + 30)));
			await new Promise((r) => setTimeout(r, 30));
			// Re-dispatch the targeting move with FRESH rects until the indicator
			// shows — layout can shift under full-suite load, so a fire-once
			// coordinate goes stale.
			let ind: HTMLElement | null = null;
			let gb = rg.bottom;
			let dropX = rg.left + 40;
			for (let tries = 0; tries < 30; tries++) {
				const fresh = gamma.getBoundingClientRect();
				gb = fresh.bottom;
				dropX = fresh.left + 40;
				window.dispatchEvent(new PointerEvent("pointermove", opts(dropX, gb + 4)));
				ind = document.querySelector(".mica-drop-indicator");
				if (ind && ind.style.display !== "none") break;
				await new Promise((r) => setTimeout(r, 100));
			}
			const indTop = ind ? ind.getBoundingClientRect().top : -1;
			window.dispatchEvent(new PointerEvent("pointerup", opts(dropX, gb + 4)));
			return { ok: true, indTop, gammaBottom: gb };
		});
		expect(probe.ok).toBe(true);
		// The round-4 bug: pointing below Gamma showed the line ABOVE Gamma.
		expect(probe.indTop).toBeGreaterThanOrEqual(probe.gammaBottom - 4);
		await browser.waitUntil(
			async () => {
				const v = await docContains("");
				return v.indexOf("[!warning] Gamma") >= 0 && v.indexOf("[!warning] Gamma") < v.indexOf("[!tip] Beta");
			},
			{ timeout: 8000, timeoutMsg: "Beta did not land below Gamma" },
		);
	});

	it("a callout drags UP above an earlier sibling", async function () {
		await seedAndOpen(
			"DndCalloutsUp.md",
			"Intro.\n\n```mica id=dnd-2\ntab: Main\n> [!note] Alpha\n\n> [!tip] Beta\n```\n",
		);
		await waitForSelector(".mica-lp .mica-region", 2);
		await browser.executeObsidian(async () => {
			const regions = Array.from(document.querySelectorAll(".mica-lp .mica-region")) as HTMLElement[];
			const alpha = regions.find((r) => r.textContent?.includes("Alpha"));
			const beta = regions.find((r) => r.textContent?.includes("Beta"));
			const grip = beta?.querySelector(".mica-region-grip") as HTMLElement | null;
			if (!alpha || !beta || !grip) return;
			const ra = alpha.getBoundingClientRect();
			const rb = beta.getBoundingClientRect();
			const opts = (x: number, y: number): PointerEventInit => ({
				bubbles: true,
				cancelable: true,
				clientX: x,
				clientY: y,
				button: 0,
				pointerId: 1,
			});
			grip.dispatchEvent(new PointerEvent("pointerdown", opts(rb.right - 10, rb.top + 6)));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rb.right - 30, rb.top - 10)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointermove", opts(ra.left + 40, ra.top + 2)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointerup", opts(ra.left + 40, ra.top + 2)));
		});
		await browser.waitUntil(
			async () => {
				const v = await docContains("");
				return v.indexOf("[!tip] Beta") >= 0 && v.indexOf("[!tip] Beta") < v.indexOf("[!note] Alpha");
			},
			{ timeout: 8000, timeoutMsg: "Beta did not move above Alpha" },
		);
	});

	it("spring-loading: a callout crosses into another tab's body", async function () {
		await seedAndOpen(
			"DndSpring.md",
			"Intro.\n\n```mica id=dnd-3\ntab: One\n> [!note] Mover\ntab: Two\nsecond tab prose\n```\n",
		);
		await waitForSelector(".mica-lp .mica-tab-chip", 2);
		const diag = await browser.executeObsidian(async ({ app, obsidian }) => {
			// Scope to the ACTIVE view: background leaves keep their widgets in
			// the DOM, so document-wide queries can grab a stale note's chips.
			const scope = app.workspace.getActiveViewOfType(obsidian.MarkdownView)?.containerEl ?? document.body;
			const region = Array.from(scope.querySelectorAll(".mica-lp .mica-region")).find((r) =>
				r.textContent?.includes("Mover"),
			) as HTMLElement | undefined;
			const grip = region?.querySelector(".mica-region-grip") as HTMLElement | null;
			const chips = Array.from(scope.querySelectorAll(".mica-lp .mica-tab-chip")) as HTMLElement[];
			const two = chips.find((c) => c.textContent?.includes("Two"));
			if (!region || !grip || !two) return;
			const rr = region.getBoundingClientRect();
			const opts = (x: number, y: number): PointerEventInit => ({
				bubbles: true,
				cancelable: true,
				clientX: x,
				clientY: y,
				button: 0,
				pointerId: 1,
			});
			grip.dispatchEvent(new PointerEvent("pointerdown", opts(rr.right - 10, rr.top + 6)));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rr.right - 30, rr.top + 20)));
			await new Promise((r) => setTimeout(r, 30));
			// Hover tab Two's chip until the spring fires — the hover is
			// re-dispatched with a FRESH rect each step so layout shifts under
			// load can't leave the pointer besides the chip.
			let springed = false;
			for (let tries = 0; tries < 30; tries++) {
				const fresh = two.getBoundingClientRect();
				window.dispatchEvent(
					new PointerEvent("pointermove", opts(fresh.left + fresh.width / 2, fresh.top + fresh.height / 2)),
				);
				await new Promise((r) => setTimeout(r, 120));
				springed = two.querySelector(".mica-tab-btn")?.classList.contains("is-active") ?? false;
				if (springed) break;
			}
			// …then drop inside the now-visible panel body.
			const body = document.querySelector(".mica-lp .mica-tab-panel.is-active .mica-tab-body") as HTMLElement;
			const rbody = body.getBoundingClientRect();
			window.dispatchEvent(new PointerEvent("pointermove", opts(rbody.left + 60, rbody.bottom - 8)));
			await new Promise((r) => setTimeout(r, 30));
			const ind = document.querySelector(".mica-drop-indicator") as HTMLElement | null;
			const indShown = Boolean(ind && ind.style.display !== "none");
			window.dispatchEvent(new PointerEvent("pointerup", opts(rbody.left + 60, rbody.bottom - 8)));
			return { springed, indShown };
		});
		// The chip must have spring-loaded (panel switched mid-drag) and the
		// drop must have been a promised, visible slot.
		expect(diag?.springed).toBe(true);
		expect(diag?.indShown).toBe(true);
		await browser.waitUntil(
			async () => {
				const v = await docContains("");
				const two = v.indexOf("tab: Two");
				const mover = v.indexOf("[!note] Mover");
				return two >= 0 && mover > two;
			},
			{ timeout: 8000, timeoutMsg: "Mover never crossed into tab Two" },
		);
	});

	it("a callout drops into a grid cell (cross-type nesting)", async function () {
		await seedAndOpen(
			"DndIntoCell.md",
			"Intro.\n\n```mica id=dnd-4\n> [!tip] Floating\n\n:::grid {cols=2}\n:::cell\nalpha\n:::\n:::cell\nbeta\n:::\n:::\n```\n",
		);
		await waitForSelector(".mica-lp .mica-cell", 2);
		await browser.executeObsidian(async () => {
			const region = Array.from(document.querySelectorAll(".mica-lp .mica-region")).find((r) =>
				r.textContent?.includes("Floating"),
			) as HTMLElement | undefined;
			const grip = region?.querySelector(".mica-region-grip") as HTMLElement | null;
			const cells = Array.from(document.querySelectorAll(".mica-lp .mica-cell")) as HTMLElement[];
			const beta = cells[1];
			if (!region || !grip || !beta) return;
			const rr = region.getBoundingClientRect();
			const rb = beta.getBoundingClientRect();
			const opts = (x: number, y: number): PointerEventInit => ({
				bubbles: true,
				cancelable: true,
				clientX: x,
				clientY: y,
				button: 0,
				pointerId: 1,
			});
			grip.dispatchEvent(new PointerEvent("pointerdown", opts(rr.right - 10, rr.top + 6)));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rr.right - 30, rr.top + 20)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rb.left + rb.width / 2, rb.bottom - 10)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointerup", opts(rb.left + rb.width / 2, rb.bottom - 10)));
		});
		await browser.waitUntil(
			async () => {
				const v = await docContains("");
				// The callout must now live INSIDE the beta cell's directive.
				const betaIdx = v.indexOf("beta");
				const tip = v.indexOf("[!tip] Floating");
				const close = v.indexOf(":::", betaIdx);
				return betaIdx >= 0 && tip > betaIdx && close > tip;
			},
			{ timeout: 8000, timeoutMsg: "the callout never landed inside the beta cell" },
		);
	});

	it("a whole tabs GROUP reorders among root sections", async function () {
		await seedAndOpen(
			"DndGroup.md",
			"Intro.\n\n```mica id=dnd-5\nlead paragraph\n\n:::tabs\ntab: Inner\ninner body\n:::\n\n:::grid {cols=1}\n:::cell\ntail cell\n:::\n:::\n```\n",
		);
		await waitForSelector(".mica-lp .mica-tabs", 1);
		await browser.executeObsidian(async () => {
			const wrap = document.querySelector(".mica-lp .mica-tabs") as HTMLElement;
			const grip = wrap.querySelector(".mica-group-grip") as HTMLElement | null;
			const grid = document.querySelector(".mica-lp .mica-grid-wrap") as HTMLElement;
			if (!wrap || !grip || !grid) return;
			const rw = wrap.getBoundingClientRect();
			const rg = grid.getBoundingClientRect();
			const opts = (x: number, y: number): PointerEventInit => ({
				bubbles: true,
				cancelable: true,
				clientX: x,
				clientY: y,
				button: 0,
				pointerId: 1,
			});
			grip.dispatchEvent(new PointerEvent("pointerdown", opts(rw.left + 10, rw.top + 10)));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rw.left + 30, rw.top + 40)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rg.left + 40, rg.bottom + 6)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointerup", opts(rg.left + 40, rg.bottom + 6)));
		});
		await browser.waitUntil(
			async () => {
				const v = await docContains("");
				const grid = v.indexOf(":::grid");
				const tabs = v.indexOf("tab: Inner");
				return grid >= 0 && tabs > grid; // tabs group moved below the grid
			},
			{ timeout: 8000, timeoutMsg: "the tabs group did not move below the grid" },
		);
	});

	it("Escape cancels a drag without touching the document", async function () {
		const fixture = "Intro.\n\n```mica id=dnd-6\ntab: Main\n> [!note] Stay\n\n> [!tip] Put\n```\n";
		await seedAndOpen("DndEsc.md", fixture);
		await waitForSelector(".mica-lp .mica-region", 2);
		const before = await docContains("");
		await browser.executeObsidian(async () => {
			const regions = Array.from(document.querySelectorAll(".mica-lp .mica-region")) as HTMLElement[];
			const stay = regions.find((r) => r.textContent?.includes("Stay"));
			const put = regions.find((r) => r.textContent?.includes("Put"));
			const grip = stay?.querySelector(".mica-region-grip") as HTMLElement | null;
			if (!stay || !put || !grip) return;
			const rs = stay.getBoundingClientRect();
			const rp = put.getBoundingClientRect();
			const opts = (x: number, y: number): PointerEventInit => ({
				bubbles: true,
				cancelable: true,
				clientX: x,
				clientY: y,
				button: 0,
				pointerId: 1,
			});
			grip.dispatchEvent(new PointerEvent("pointerdown", opts(rs.right - 10, rs.top + 6)));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rs.right - 30, rs.top + 20)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rp.left + 40, rp.bottom + 4)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointerup", opts(rp.left + 40, rp.bottom + 4)));
		});
		await new Promise((r) => setTimeout(r, 300));
		const after = await docContains("");
		expect(after).toBe(before);
	});
});

describe("round 7: column integrity + friendly-form safety", function () {
	for (const placement of ["even", "wide-left", "wide-right", "compact", "theme-offset"]) {
		it(`same-column reorder bubbles within the column and leaves its neighbor untouched (${placement})`, async function () {
			const id = "cb-" + placement;
			const root = '.mica-lp[data-mica-block-id="' + id + '"] .mica-grid';
			await seedAndOpen(
				"ColBubble-" + placement + ".md",
				"Intro.\n\n```mica id=" +
					id +
					(placement === "compact" ? "\n:::grid {cols=3}" : "\n:::grid {cols=2}") +
					"\n:::cell\na\n:::\n:::cell\nb\n:::\n:::cell\nc\n:::\n:::cell\nd\n:::\n:::cell\ne\n:::\n:::cell\nf\n:::\n:::\n```\n",
			);
			await waitForSelector(root + " .mica-cell", 6);
			await browser.executeObsidian(
				async (_, selector, layout) => {
					const grid = document.querySelector<HTMLElement>(selector)!;
					if (layout === "compact") {
						grid.style.gridTemplateColumns = "30px 30px 1fr";
						grid.style.gap = "6px";
					} else if (layout.startsWith("wide"))
						grid.style.gridTemplateColumns = layout === "wide-left" ? "3fr 1fr" : "1fr 3fr";
					const cells = grid.querySelectorAll<HTMLElement>(".mica-cell");
					const col = layout === "wide-right" ? 1 : 0;
					const source = cells[col];
					const grip = source.querySelector<HTMLElement>(".mica-cell-tool")!;
					const destination = cells[col + (layout === "compact" ? 3 : 4)];
					if (layout === "theme-offset") destination.style.marginInlineStart = "2px";
					const start = source.getBoundingClientRect();
					if (layout === "compact" && cells[1].getBoundingClientRect().left - start.left >= 40)
						throw new Error("Fixture did not create distinct compact columns");
					if (layout.startsWith("wide") && start.width < 2 * cells[1 - col].getBoundingClientRect().width)
						throw new Error("Fixture did not create unequal rendered columns");
					const point = (type: string, x: number, y: number) =>
						new PointerEvent(type, {
							bubbles: true,
							cancelable: true,
							clientX: x,
							clientY: y,
							button: 0,
							pointerId: 1,
						});
					grip.dispatchEvent(point("pointerdown", start.left + 10, start.top + 10));
					window.dispatchEvent(point("pointermove", start.left + 30, start.top + 40));
					const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
					// Near the inner edge of a wide column, the other column's center is closer.
					for (let tries = 0; tries < 90; tries++) {
						await frame();
						const bounds = destination.getBoundingClientRect();
						const x = layout === "wide-left" ? bounds.right - 20 : bounds.left + 20;
						const y = bounds.bottom + 2;
						window.dispatchEvent(point("pointermove", x, y));
						await frame();
						const marker = document.querySelector<HTMLElement>("body > .mica-drop-indicator");
						if (!marker?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
						const bar = marker.getBoundingClientRect();
						const fresh = destination.getBoundingClientRect();
						if (
							x < bar.left ||
							x > bar.right ||
							bar.right > fresh.right + 1 ||
							Math.abs(bar.top - fresh.bottom) > 6 ||
							Math.abs(y - fresh.bottom - 2) > 1
						)
							continue;
						window.dispatchEvent(point("pointerup", x, y));
						return;
					}
					window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
					throw new Error(
						"No insertion marker under the pointer at the end of the intended column: " + layout,
					);
				},
				root,
				placement,
			);
			const expected = placement === "wide-right" ? "adcfeb" : placement === "compact" ? "dbcaef" : "cbedaf";
			await browser.waitUntil(
				async () => {
					const doc = await docContains("");
					return [...doc.matchAll(/:::cell\n(\w)\n/g)].map((m) => m[1]).join("") === expected;
				},
				{ timeout: 8000, timeoutMsg: "Expected column-only flow order " + expected },
			);
		});
	}

	it("a region dropped below a friendly tabs group stays at root (group directivized)", async function () {
		await moveFirstCallout({
			file: "FriendlyGlue.md",
			sourceId: "fg-1",
			target: "below-group",
			before: "Intro.\n\n```mica id=fg-1\ntab: One\n> [!note] Mover\n\nkeeper prose\n```\n",
			after: "Intro.\n\n```mica id=fg-1\n:::tabs\n:::tab One\nkeeper prose\n:::\n:::\n> [!note] Mover\n```\n",
		});
	});

	it("a sole-region cell's content drags OUT into a sibling cell", async function () {
		await seedAndOpen(
			"SoleOut.md",
			"Intro.\n\n```mica id=so-1\n:::grid {cols=2}\n:::cell\n> [!tip] Nomad\n:::\n:::cell\nhost text\n:::\n:::\n```\n",
		);
		await waitForSelector(".mica-lp .mica-cell", 2);
		await browser.executeObsidian(async () => {
			const region = Array.from(document.querySelectorAll(".mica-lp .mica-region")).find((r) =>
				r.textContent?.includes("Nomad"),
			) as HTMLElement;
			const grip = region.querySelector(".mica-region-grip") as HTMLElement;
			const cells = Array.from(document.querySelectorAll(".mica-lp .mica-cell")) as HTMLElement[];
			const host = cells[1];
			const rr = region.getBoundingClientRect();
			const rh = host.getBoundingClientRect();
			const opts = (x: number, y: number): PointerEventInit => ({
				bubbles: true,
				cancelable: true,
				clientX: x,
				clientY: y,
				button: 0,
				pointerId: 1,
			});
			grip.dispatchEvent(new PointerEvent("pointerdown", opts(rr.right - 10, rr.top + 30)));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rr.right - 30, rr.top + 50)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rh.left + rh.width / 2, rh.bottom - 10)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointerup", opts(rh.left + rh.width / 2, rh.bottom - 10)));
		});
		await browser.waitUntil(
			async () => {
				const v = await docContains("");
				const host = v.indexOf("host text");
				const nomad = v.indexOf("[!tip] Nomad");
				return host > 0 && nomad > host;
			},
			{ timeout: 8000, timeoutMsg: "the sole region never moved into the sibling cell" },
		);
	});
});

describe("round 10: sole-item safety + cross-block moves", function () {
	it("dragging a tab's ONLY section within its own tab changes nothing", async function () {
		const fixture = "Intro.\n\n```mica id=sole-1\ntab: Only\n> [!note] Lonely\ntab: Other\nother stuff\n```\n";
		await seedAndOpen("SoleDrag.md", fixture);
		await waitForSelector(".mica-lp .mica-region", 1);
		const before = await docContains("");
		await browser.executeObsidian(async () => {
			const region = Array.from(document.querySelectorAll(".mica-lp .mica-region")).find((r) =>
				r.textContent?.includes("Lonely"),
			) as HTMLElement;
			const grip = region.querySelector(".mica-region-grip") as HTMLElement;
			const rr = region.getBoundingClientRect();
			const opts = (x: number, y: number): PointerEventInit => ({
				bubbles: true,
				cancelable: true,
				clientX: x,
				clientY: y,
				button: 0,
				pointerId: 1,
			});
			grip.dispatchEvent(new PointerEvent("pointerdown", opts(rr.right - 10, rr.top + 6)));
			// Wiggle strictly WITHIN the region's own bounds.
			window.dispatchEvent(new PointerEvent("pointermove", opts(rr.left + 60, rr.top + 20)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rr.left + 80, rr.top + rr.height / 2)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointerup", opts(rr.left + 80, rr.top + rr.height / 2)));
		});
		await new Promise((r) => setTimeout(r, 400));
		const after = await docContains("");
		expect(after).toBe(before);
	});

	it("dragging a grid's ONLY cell within the grid changes nothing", async function () {
		const fixture = "Intro.\n\n```mica id=sole-2\n:::grid {cols=1}\n:::cell\nlone cell\n:::\n:::\n```\n";
		await seedAndOpen("SoleCell.md", fixture);
		await waitForSelector(".mica-lp .mica-cell", 1);
		const before = await docContains("");
		await browser.executeObsidian(async () => {
			const cell = document.querySelector(".mica-lp .mica-cell") as HTMLElement;
			const handle = cell.querySelector(".mica-cell-tool") as HTMLElement;
			const rc = cell.getBoundingClientRect();
			const opts = (x: number, y: number): PointerEventInit => ({
				bubbles: true,
				cancelable: true,
				clientX: x,
				clientY: y,
				button: 0,
				pointerId: 1,
			});
			handle.dispatchEvent(new PointerEvent("pointerdown", opts(rc.right - 10, rc.top + 8)));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rc.left + 40, rc.top + 30)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rc.left + 60, rc.top + rc.height / 2)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointerup", opts(rc.left + 60, rc.top + rc.height / 2)));
		});
		await new Promise((r) => setTimeout(r, 400));
		const after = await docContains("");
		expect(after).toBe(before);
	});

	it("a callout drags into ANOTHER mica block entirely", async function () {
		await moveFirstCallout({
			file: "CrossBlock.md",
			sourceId: "xb-1",
			target: { prependIn: "xb-2" },
			before: "First block:\n\n```mica id=xb-1\ntab: Src\n> [!tip] Traveler\n\nstays here\n```\n\nSecond block:\n\n```mica id=xb-2\ntab: Dst\ndestination prose\n```\n",
			after: "First block:\n\n```mica id=xb-1\ntab: Src\nstays here\n```\n\nSecond block:\n\n```mica id=xb-2\ntab: Dst\n> [!tip] Traveler\n\ndestination prose\n```\n",
		});
	});

	it("a callout crosses upward into an earlier block in one ordered transaction", async function () {
		await moveFirstCallout({
			file: "CrossBlockUp.md",
			sourceId: "xbu-2",
			target: { prependIn: "xbu-1" },
			before: "Destination:\n\n```mica id=xbu-1\ntab: Dst\nupper destination\n```\n\nSource:\n\n```mica id=xbu-2\ntab: Src\n> [!tip] Upward traveler\n\nsource stays\n```\n",
			after: "Destination:\n\n```mica id=xbu-1\ntab: Dst\n> [!tip] Upward traveler\n\nupper destination\n```\n\nSource:\n\n```mica id=xbu-2\ntab: Src\nsource stays\n```\n",
		});
	});

	it("ID-less blocks expose no cross-block drop target", async function () {
		const fixture = "```mica\ntab: Src\n> [!tip] Cannot cross\n```\n\n```mica\ntab: Dst\ndestination\n```\n";
		await seedAndOpen("CrossBlockIdless.md", fixture);
		await browser.waitUntil(
			() => browser.executeObsidian(() => document.querySelectorAll(".mica-lp").length === 2),
			{ timeout: 8000, timeoutMsg: "both ID-less blocks never rendered" },
		);
		const offered = await browser.executeObsidian(async () => {
			const region = Array.from(document.querySelectorAll(".mica-lp .mica-region")).find((r) =>
				r.textContent?.includes("Cannot cross"),
			) as HTMLElement;
			const target = Array.from(document.querySelectorAll(".mica-lp .mica-region")).find((r) =>
				r.textContent?.includes("destination"),
			) as HTMLElement;
			const grip = region.querySelector(".mica-region-grip") as HTMLElement;
			const rr = region.getBoundingClientRect();
			const rt = target.getBoundingClientRect();
			const opts = (x: number, y: number): PointerEventInit => ({
				bubbles: true,
				cancelable: true,
				clientX: x,
				clientY: y,
				button: 0,
				pointerId: 1,
			});
			grip.dispatchEvent(new PointerEvent("pointerdown", opts(rr.right - 10, rr.top + 6)));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rr.right - 30, rr.top + 20)));
			await new Promise((resolve) => setTimeout(resolve, 30));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rt.left + 40, rt.top - 2)));
			await new Promise((resolve) => setTimeout(resolve, 30));
			const indicator = document.querySelector(".mica-drop-indicator") as HTMLElement | null;
			const visible = Boolean(indicator && indicator.style.display !== "none");
			window.dispatchEvent(new PointerEvent("pointerup", opts(rt.left + 40, rt.top - 2)));
			return visible;
		});
		expect(offered).toBe(false);
		expect(await docContains("")).toBe(fixture);
	});

	it("a whole GRID drags into another block", async function () {
		await seedAndOpen(
			"CrossGrid.md",
			"A:\n\n```mica id=xg-1\nlead text\n\n:::grid {cols=1}\n:::cell\ncargo\n:::\n:::\n```\n\nB:\n\n```mica id=xg-2\ntab: Dock\ndock prose\n```\n",
		);
		await browser.waitUntil(
			() => browser.executeObsidian(() => document.querySelectorAll(".mica-lp").length >= 2),
			{ timeout: 8000, timeoutMsg: "both blocks never rendered" },
		);
		await browser.executeObsidian(async () => {
			const wrap = document.querySelector(".mica-lp .mica-grid-wrap") as HTMLElement;
			const grip = wrap.querySelector(".mica-grid-tools .mica-region-grip") as HTMLElement;
			const dst = Array.from(document.querySelectorAll(".mica-lp .mica-region")).find((r) =>
				r.textContent?.includes("dock prose"),
			) as HTMLElement;
			const rw = wrap.getBoundingClientRect();
			const rd = dst.getBoundingClientRect();
			const opts = (x: number, y: number): PointerEventInit => ({
				bubbles: true,
				cancelable: true,
				clientX: x,
				clientY: y,
				button: 0,
				pointerId: 1,
			});
			grip.dispatchEvent(new PointerEvent("pointerdown", opts(rw.right - 10, rw.top + 8)));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rw.left + 40, rw.top + 40)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rd.left + 40, rd.bottom + 2)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointerup", opts(rd.left + 40, rd.bottom + 2)));
		});
		await browser.waitUntil(
			async () => {
				const v = await docContains("");
				const b2 = v.indexOf("id=xg-2");
				const grid = v.indexOf(":::grid");
				return grid > b2 && v.indexOf("cargo") > b2 && v.indexOf("lead text") < b2;
			},
			{ timeout: 8000, timeoutMsg: "the grid never crossed into the second block" },
		);
	});
});

describe("round 11: home-zone inertness", function () {
	it("a wiggle inside the item's own bounds never commits a move", async function () {
		const fixture =
			"Intro.\n\n```mica id=hz-1\ntab: Main\n> [!note] Alpha keeps its spot\n\n> [!tip] Beta below\n```\n";
		await seedAndOpen("HomeZone.md", fixture);
		await waitForSelector(".mica-lp .mica-region", 2);
		const before = await docContains("");
		const probe = await browser.executeObsidian(async () => {
			const region = Array.from(document.querySelectorAll(".mica-lp .mica-region")).find((r) =>
				r.textContent?.includes("Alpha"),
			) as HTMLElement;
			const grip = region.querySelector(".mica-region-grip") as HTMLElement;
			const rr = region.getBoundingClientRect();
			const opts = (x: number, y: number): PointerEventInit => ({
				bubbles: true,
				cancelable: true,
				clientX: x,
				clientY: y,
				button: 0,
				pointerId: 1,
			});
			grip.dispatchEvent(new PointerEvent("pointerdown", opts(rr.right - 10, rr.top + 6)));
			// Past the 5px threshold but well WITHIN the region's own bounds.
			window.dispatchEvent(new PointerEvent("pointermove", opts(rr.right - 24, rr.top + 14)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rr.left + rr.width / 2, rr.top + rr.height / 2)));
			await new Promise((r) => setTimeout(r, 30));
			const ind = document.querySelector(".mica-drop-indicator") as HTMLElement | null;
			const shown = Boolean(ind && ind.style.display !== "none");
			window.dispatchEvent(new PointerEvent("pointerup", opts(rr.left + rr.width / 2, rr.top + rr.height / 2)));
			return { shown };
		});
		expect(probe.shown).toBe(false); // nothing promised inside the home zone
		await new Promise((r) => setTimeout(r, 400));
		const after = await docContains("");
		expect(after).toBe(before);
	});

	it("leaving the home zone re-arms the drop (the drag still works)", async function () {
		await seedAndOpen(
			"HomeZone2.md",
			"Intro.\n\n```mica id=hz-2\ntab: Main\n> [!note] Mover\n\n> [!tip] Anchor\n```\n",
		);
		await waitForSelector(".mica-lp .mica-region", 2);
		await browser.executeObsidian(async () => {
			const regions = Array.from(document.querySelectorAll(".mica-lp .mica-region")) as HTMLElement[];
			const mover = regions.find((r) => r.textContent?.includes("Mover")) as HTMLElement;
			const anchor = regions.find((r) => r.textContent?.includes("Anchor")) as HTMLElement;
			const grip = mover.querySelector(".mica-region-grip") as HTMLElement;
			const rm = mover.getBoundingClientRect();
			const ra = anchor.getBoundingClientRect();
			const opts = (x: number, y: number): PointerEventInit => ({
				bubbles: true,
				cancelable: true,
				clientX: x,
				clientY: y,
				button: 0,
				pointerId: 1,
			});
			grip.dispatchEvent(new PointerEvent("pointerdown", opts(rm.right - 10, rm.top + 6)));
			window.dispatchEvent(new PointerEvent("pointermove", opts(rm.left + 40, rm.top + 20)));
			await new Promise((r) => setTimeout(r, 30));
			// Leave home: below the anchor.
			window.dispatchEvent(new PointerEvent("pointermove", opts(ra.left + 40, ra.bottom + 4)));
			await new Promise((r) => setTimeout(r, 30));
			window.dispatchEvent(new PointerEvent("pointerup", opts(ra.left + 40, ra.bottom + 4)));
		});
		await browser.waitUntil(
			async () => {
				const v = await docContains("");
				return v.indexOf("[!tip] Anchor") < v.indexOf("[!note] Mover");
			},
			{ timeout: 8000, timeoutMsg: "leaving the home zone should still allow the move" },
		);
	});
});
