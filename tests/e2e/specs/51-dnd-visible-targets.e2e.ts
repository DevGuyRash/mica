import { $, browser, expect } from "@wdio/globals";
import { seedAndOpenNote } from "../helpers";

const root = '[data-fixture="visible-drop"]';
const sourceGrid = root + " > .mica-block-body > .mica-grid-wrap > .mica-grid";
const targetGrid = root + " .mica-tab-panel.is-active .mica-tab-body > .mica-grid-wrap > .mica-grid";
const cell = (text: string): string => `:::cell\n${text}\n:::`;
const grid = (cells: string[], rows = ""): string => [`:::grid {cols=1${rows}}`, ...cells.map(cell), ":::"].join("\n");
const mover = "Transfer these exact bytes.";
const sourceNeighbor = "Leave this source cell where it is.";
const targetCells = ["Destination one.", "Destination two.", "Destination three."];
const section = (label: string, count: number): string =>
	Array.from({ length: count }, (_, index) => `${label} ${index + 1}.`).join("\n\n");

type Point = { x: number; y: number };
type Layout = "empty" | "populated" | "wheel";

function fixtureDocument(id: string, mode: Layout) {
	const route = crypto.randomUUID();
	function note(source: string[], target: string[]): string {
		return [
			"---",
			`mica-id: "${route}"`,
			"---",
			"",
			"Note-scroller wheel origin (outside the capped body).",
			"",
			"```mica id=" + id,
			grid(source),
			"",
			":::tabs",
			":::tab Capped target",
			section("Above the destination", 12),
			"",
			grid(target, mode === "empty" ? "" : " rowh=78,78,78"),
			"",
			section("Below the destination", 16),
			":::",
			":::",
			"```",
			"",
			section("Scrollable note after the block", 35),
			"",
		].join("\n");
	}
	const targets = mode === "empty" ? [] : targetCells;
	const original = note([mover, sourceNeighbor], targets);
	return {
		original,
		at(index: number): string {
			return note([sourceNeighbor], [...targets.slice(0, index), mover, ...targets.slice(index)]);
		},
	};
}

async function mount(path: string, mode: Layout, original: string): Promise<void> {
	await seedAndOpenNote(path, original, { mode: "live", overwriteExisting: true });
	await browser.waitUntil(
		() =>
			browser.executeObsidian(
				({ app, obsidian }, file, cap) => {
					const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
					if (view?.file?.path !== file) return false;
					const block = view.containerEl.querySelector<HTMLElement>(".mica.mica-lp");
					const target = block?.querySelector(".mica-tab-panel.is-active .mica-grid");
					if (!block || !target?.getClientRects().length) return false;
					block.dataset.fixture = "visible-drop";
					block.style.setProperty("--mica-content-max-height", cap + "px");
					block.scrollIntoView({ block: "center", behavior: "instant" });
					return true;
				},
				path,
				mode === "wheel" ? 320 : 180,
			),
		{ timeout: 6000, timeoutMsg: "The active note did not mount its capped target grid" },
	);
	await $(sourceGrid).waitForStable();
	await $(targetGrid).waitForStable();
}

const pointer = () => browser.action("pointer", { id: "visible-drop-pointer" });

async function startDrag(start: Point): Promise<void> {
	// The grip sits under hover-only chrome. Hover the actual grip before
	// pointerdown so this uses the same public path as a mouse drag.
	await pointer().move(start).perform(true);
	await browser.waitUntil(
		() =>
			browser.executeObsidian(
				(_, point, source) => {
					const grip = document.querySelector(source)?.querySelector('[aria-label="Drag to move this cell"]');
					return !!grip?.contains(document.elementFromPoint(point.x, point.y));
				},
				start,
				sourceGrid,
			),
		{ timeout: 1500, timeoutMsg: "The source cell's real drag handle wasn't hittable" },
	);
	await pointer()
		.down()
		.move({ x: start.x, y: start.y + 8, duration: 100 })
		.perform(true);
	await browser.waitUntil(() => browser.executeObsidian(() => document.body.hasClass("mica-dnd-active")));
}

async function setupGeometry(mode: Layout, behind: boolean) {
	return browser.executeObsidian(
		(_, sourceSelector, targetSelector, layout, hidden) => {
			const source = document.querySelector<HTMLElement>(sourceSelector)!;
			const sourceCell = source.querySelector<HTMLElement>(".mica-cell")!;
			const grip = sourceCell.querySelector<HTMLElement>('[aria-label="Drag to move this cell"]')!;
			const target = document.querySelector<HTMLElement>(targetSelector)!;
			const body = target.closest<HTMLElement>(".mica-tab-body")!;
			const clipBorder = body.getBoundingClientRect();
			const clipTop = clipBorder.top + body.clientTop;
			const clipBottom = clipTop + body.clientHeight;
			const first = target.querySelector<HTMLElement>(".mica-cell") ?? target;
			const initial = first.getBoundingClientRect();
			if (layout === "wheel") body.scrollTop += initial.top - (clipTop + 22);
			else body.scrollTop += initial.bottom - clipBottom - (layout === "empty" ? 20 : 12);
			const clipChild = first.getBoundingClientRect();
			const gripRect = grip.getBoundingClientRect();
			const start = {
				x: Math.round(gripRect.left + gripRect.width / 2),
				y: Math.round(gripRect.top + gripRect.height / 2),
			};
			const targetPoint = {
				x: Math.round(clipChild.left + clipChild.width / 2),
				y: Math.round(layout === "wheel" ? clipChild.bottom - 5 : clipBottom + (hidden ? 5 : -5)),
			};
			if (layout !== "wheel" && !(clipChild.top < clipBottom - 7 && clipChild.bottom > clipBottom + 7))
				throw new Error("The cap must cut through the designated grid/cell, not just its margin");
			return { start, target: targetPoint };
		},
		sourceGrid,
		targetGrid,
		mode,
		behind,
	);
}

async function observe(point: Point) {
	return browser.executeObsidian(
		async (_, selector, p) => {
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
			const target = document.querySelector<HTMLElement>(selector)!;
			const body = target.closest<HTMLElement>(".mica-tab-body")!;
			const note = target.closest<HTMLElement>(".cm-scroller")!;
			const bodyBounds = body.getBoundingClientRect();
			const cellBounds = [...target.querySelectorAll(".mica-cell")].map((element) =>
				element.getBoundingClientRect(),
			);
			const bar = document.querySelector<HTMLElement>("body > .mica-drop-indicator");
			const rect = bar?.getBoundingClientRect();
			return {
				dragging: document.body.hasClass("mica-dnd-active"),
				hittable: document.elementFromPoint(p.x, p.y)?.closest(".mica-grid") === target,
				clipBottom: bodyBounds.top + body.clientTop + body.clientHeight,
				noteScroll: note.scrollTop,
				gridBottom: target.getBoundingClientRect().bottom,
				gaps: cellBounds.slice(1).map((below, index) => (cellBounds[index].bottom + below.top) / 2),
				marker:
					bar && rect?.width && rect.height
						? {
								top: rect.top,
								bottom: rect.bottom,
								centre: rect.top + rect.height / 2,
								into: bar.classList.contains("is-into"),
							}
						: null,
			};
		},
		targetGrid,
		point,
	);
}

async function releaseAndRead(path: string): Promise<string> {
	await pointer().up().perform();
	let content = "";
	await browser.waitUntil(
		async () => {
			const value = await browser.executeObsidian(async ({ app, obsidian }, file) => {
				const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
				if (view?.file?.path !== file || document.body.hasClass("mica-dnd-active")) return null;
				const editor = view.editor.getValue();
				return editor === (await app.vault.read(view.file)) ? editor : null;
			}, path);
			if (value === null) return false;
			content = value;
			return true;
		},
		{ timeout: 5500, timeoutMsg: "The release did not settle to the same editor and on-disk bytes" },
	);
	return content;
}

describe("drag targets at the actual visible boundary", function () {
	afterEach(async () => browser.releaseActions());

	for (const mode of ["empty", "populated"] as const) {
		for (const behind of [false, true]) {
			const id = `capped-${mode}-${behind ? "behind" : "inside"}`;
			it(`${behind ? "does not offer" : "offers"} the ${mode} target ${behind ? "behind" : "inside"} the cap`, async () => {
				const file = id + ".md";
				const { original, at } = fixtureDocument(id, mode);
				await mount(file, mode, original);
				const geometry = await setupGeometry(mode, behind);
				await startDrag(geometry.start);
				await pointer()
					.move({ ...geometry.target, duration: 170 })
					.perform(true);
				const shown = await observe(geometry.target);
				const disk = await releaseAndRead(file);
				expect(shown.dragging).toBe(true);
				expect(shown.hittable).toBe(!behind);
				if (behind) {
					expect({ marker: shown.marker, originalBytes: disk === original }).toEqual({
						marker: null,
						originalBytes: true,
					});
				} else {
					const bottom = shown.marker ? shown.marker.bottom - shown.clipBottom : Infinity;
					expect({
						into: shown.marker?.into,
						markerOutsideClip: bottom > 1 ? bottom : 0,
						markerAtClip: bottom > -(mode === "empty" ? 9 : 4),
						exactMovedBytes: disk === at(mode === "empty" ? 0 : 1),
					}).toEqual({
						into: mode === "empty",
						markerOutsideClip: 0,
						markerAtClip: true,
						exactMovedBytes: true,
					});
				}
			});
		}
	}

	for (const direction of ["advances", "leaves"] as const) {
		it(`keeps the held-cell preview and release in agreement when the note wheel ${direction}`, async () => {
			const id = "parent-wheel-" + direction;
			const file = id + ".md";
			const { original, at } = fixtureDocument(id, "wheel");
			await mount(file, "wheel", original);
			const geometry = await setupGeometry("wheel", false);
			await startDrag(geometry.start);
			await pointer()
				.move({ ...geometry.target, duration: 170 })
				.perform(true);
			const before = await observe(geometry.target);
			expect(before.dragging && before.hittable).toBe(true);
			expect(Math.abs((before.marker?.centre ?? Infinity) - before.gaps[0])).toBeLessThan(2);
			const delta =
				direction === "advances"
					? Math.round(before.gaps[1] - before.gaps[0])
					: Math.ceil(before.gridBottom - geometry.target.y + 28);
			const wheel = await browser.executeObsidian((_, selector) => {
				const grid = document.querySelector<HTMLElement>(selector)!;
				const note = grid.closest<HTMLElement>(".cm-scroller")!;
				const rect = note.getBoundingClientRect();
				const point = { x: Math.ceil(rect.left + 8), y: Math.round(rect.top + rect.height / 2) };
				const hit = document.elementFromPoint(point.x, point.y);
				if (hit?.closest(".cm-scroller") !== note || hit.closest(".mica-tab-body, .mica-cell"))
					throw new Error("The wheel origin must hit the note scroller, outside capped Mica children");
				const held = grid.closest<HTMLElement>(".mica")!;
				held.setAttribute("data-visible-drop-wheel-moves", "0");
				const recorder = new AbortController();
				(window as Window & { visibleDropRecorder?: AbortController }).visibleDropRecorder = recorder;
				window.addEventListener(
					"pointermove",
					() => {
						held.setAttribute(
							"data-visible-drop-wheel-moves",
							String(Number(held.getAttribute("data-visible-drop-wheel-moves")) + 1),
						);
					},
					{ capture: true, signal: recorder.signal },
				);
				return point;
			}, targetGrid);
			try {
				await browser
					.action("wheel")
					.scroll({ ...wheel, deltaX: 0, deltaY: delta, duration: 0 })
					.perform(true);
				await browser.waitUntil(
					async () => {
						const now = await observe(geometry.target);
						return (
							now.noteScroll >= before.noteScroll + delta - 1 &&
							(direction === "advances"
								? Math.abs(now.gaps[1] - before.gaps[0]) <= 2
								: now.gridBottom < geometry.target.y - 12)
						);
					},
					{
						timeout: 3500,
						timeoutMsg: "The note wheel did not move the target under the stationary pointer",
					},
				);
				const after = await observe(geometry.target);
				const moves = await $(root).getAttribute("data-visible-drop-wheel-moves");
				const disk = await releaseAndRead(file);
				expect(moves).toBe("0");
				expect(after.dragging).toBe(true);
				expect(after.hittable).toBe(direction === "advances");
				if (direction === "advances") {
					const distance = Math.abs((after.marker?.centre ?? Infinity) - after.gaps[1]);
					expect({ markerDrift: distance < 2 ? 0 : distance, exactMovedBytes: disk === at(2) }).toEqual({
						markerDrift: 0,
						exactMovedBytes: true,
					});
				} else {
					expect({ marker: after.marker, originalBytes: disk === original }).toEqual({
						marker: null,
						originalBytes: true,
					});
				}
			} finally {
				await browser.executeObsidian(() => {
					const state = window as Window & { visibleDropRecorder?: AbortController };
					state.visibleDropRecorder?.abort();
					delete state.visibleDropRecorder;
				});
			}
		});
	}
});
