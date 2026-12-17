import { $, browser, expect } from "@wdio/globals";
import { seedAndOpenNote } from "../helpers";

type Point = { x: number; y: number };
const blockSelector = '[data-fixture="capped-cell-append"]';
const cellSelector = blockSelector + " > .mica-block-body > .mica-grid-wrap > .mica-grid > .mica-cell";
const gripSelector = blockSelector + ' [aria-label="Drag to move this tab group"]';
const group = ":::tabs\n:::tab Transfer Group\nGroup content marker.\n:::\n:::\n";
const leaf = "Capped content marker.\n";
const grid = (body: string) => ":::grid {cols=1}\n:::cell\n" + body + ":::\n:::\n";
const pointer = () => browser.action("pointer", { id: "capped-cell-group-pointer" });

function notes(id: string) {
	const preamble =
		'---\nmica-id: "' +
		crypto.randomUUID() +
		'"\n---\n\n' +
		"Outside guard, keep this text unchanged.\n\n```mica id=" +
		id +
		"\n";
	const suffix = "```\n\nOutside tail guard, keep this text unchanged.\n";
	const wrap = (body: string) => preamble + body + suffix;
	return {
		original: wrap(group + grid(leaf)),
		append: wrap(grid(leaf + group)),
		prepend: wrap(grid(group + leaf)),
	};
}

async function mount(path: string, source: string, capped: boolean): Promise<void> {
	await seedAndOpenNote(path, source, { mode: "live", overwriteExisting: true });
	await browser.waitUntil(
		() =>
			browser.executeObsidian(
				({ app, obsidian }, file, cap) => {
					const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
					const block =
						view?.file?.path === file ? view.containerEl.querySelector<HTMLElement>(".mica.mica-lp") : null;
					const cell = block?.querySelector<HTMLElement>(".mica-cell");
					// Size an actual rendered child without replacing the host's overflow, hit testing, or events.
					const child = cell?.querySelector<HTMLElement>(":scope > [data-mica-idx]");
					if (!cell || !child || !block) return false;
					block.dataset.fixture = "capped-cell-append";
					block.style.setProperty("--mica-content-max-height", cap + "px");
					child.style.minHeight = "238px";
					block.scrollIntoView({ block: "center", behavior: "instant" });
					return true;
				},
				path,
				capped ? 180 : 360,
			),
		{ timeout: 6000, timeoutMsg: "Dedicated capped-cell fixture did not mount a real region" },
	);
	await $(cellSelector).waitForStable();
}

async function positions(capped: boolean): Promise<{ start: Point; target: Point }> {
	return browser.executeObsidian(
		(_, cellQuery, gripQuery, isCapped) => {
			const cell = document.querySelector<HTMLElement>(cellQuery)!;
			const child = cell.querySelector<HTMLElement>(":scope > [data-mica-idx]")!;
			const grip = document.querySelector<HTMLElement>(gripQuery)!;
			const cr = cell.getBoundingClientRect();
			const rr = child.getBoundingClientRect();
			const gr = grip.getBoundingClientRect();
			const capBottom = cr.top + cell.clientTop + cell.clientHeight;
			const clippedTail = rr.bottom - capBottom;
			if (isCapped ? clippedTail < 30 || clippedTail > 112 : clippedTail > 0)
				throw new Error(`Wrong measured append precondition: capped=${isCapped}, tail=${clippedTail}`);
			const y = Math.round(Math.min(capBottom, rr.bottom) - 8);
			const x = Math.round(cr.left + cr.width / 2);
			if (y - rr.top < 90 || document.elementFromPoint(x, y)?.closest(".mica-cell") !== cell)
				throw new Error("The release point is not physically in the target cell's visible lower region");
			return {
				start: { x: Math.round(gr.left + gr.width / 2), y: Math.round(gr.top + gr.height / 2) },
				target: { x, y },
			};
		},
		cellSelector,
		gripSelector,
		capped,
	);
}

async function startHandleDrag(start: Point): Promise<void> {
	await pointer().move(start).perform(true);
	await browser.waitUntil(
		() =>
			browser.executeObsidian(
				(_, selector, p) => !!document.querySelector(selector)?.contains(document.elementFromPoint(p.x, p.y)),
				gripSelector,
				start,
			),
		{ timeout: 2000, timeoutMsg: "The real group grip did not own the pointer before down" },
	);
	await pointer()
		.down()
		.move({ x: start.x, y: start.y + 8, duration: 100 })
		.perform(true);
	await browser.waitUntil(() => browser.executeObsidian(() => document.body.hasClass("mica-dnd-active")));
}

async function upperTarget(): Promise<Point> {
	return browser.executeObsidian(async (_, selector) => {
		const cell = document.querySelector<HTMLElement>(selector)!;
		cell.scrollTop = 35;
		await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		const span = cell.getBoundingClientRect();
		return { x: Math.round(span.left + span.width / 2), y: Math.round(span.top + cell.clientTop + 8) };
	}, cellSelector);
}

async function observe(target: Point) {
	return browser.executeObsidian(
		async (_, selector, p) => {
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
			const cell = document.querySelector<HTMLElement>(selector)!;
			const marker = document.querySelector<HTMLElement>("body > .mica-drop-indicator");
			const rect = marker?.getBoundingClientRect();
			const markerCentre = rect?.width && rect.height ? rect.top + rect.height / 2 : null;
			const cellBox = cell.getBoundingClientRect();
			const capTop = cellBox.top + cell.clientTop;
			const capBottom = capTop + cell.clientHeight;
			const capLeft = cellBox.left + cell.clientLeft;
			const capRight = capLeft + cell.clientWidth;
			const child = cell.querySelector<HTMLElement>(":scope > [data-mica-idx]")!;
			const childBox = child.getBoundingClientRect();
			const hit = document.elementFromPoint(p.x, p.y);
			return {
				realHitInCell: hit?.closest(".mica-cell") === cell,
				realHitInChild: !!hit && child.contains(hit),
				scrollTop: cell.scrollTop,
				childTop: childBox.top,
				childBottom: childBox.bottom,
				markerTop: markerCentre === null ? null : rect!.top,
				markerBottom: markerCentre === null ? null : rect!.bottom,
				markerCentre,
				markerWithinCellClient:
					markerCentre !== null &&
					!!rect &&
					rect.top >= capTop - 1 &&
					rect.bottom <= capBottom + 1 &&
					rect.left >= capLeft - 1 &&
					rect.right <= capRight + 1,
				capTop,
				capBottom,
				pointerY: p.y,
			};
		},
		cellSelector,
		target,
	);
}

async function settledBytes(path: string): Promise<string> {
	let bytes = "";
	await browser.waitUntil(
		async () => {
			const match = await browser.executeObsidian(async ({ app, obsidian }, file) => {
				const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
				if (view?.file?.path !== file || document.body.hasClass("mica-dnd-active")) return null;
				const editor = view.editor.getValue();
				return editor === (await app.vault.read(view.file)) ? editor : null;
			}, path);
			if (match === null) return false;
			bytes = match;
			return true;
		},
		{ timeout: 5500, timeoutMsg: "Release did not settle to exact common editor/disk bytes" },
	);
	return bytes;
}

describe("group drop near a visible edge of a capped cell", function () {
	afterEach(async () => browser.releaseActions());
	for (const probe of ["uncapped-tail", "capped-tail", "capped-head"] as const) {
		const expectations = {
			"uncapped-tail": "appends to the same physical cell below an uncapped child",
			"capped-tail": "appends at the visible capped cell tail",
			"capped-head": "prepends at the visible head when the child spans both client edges",
		};
		it(expectations[probe], async () => {
			const capped = probe !== "uncapped-tail";
			const head = probe === "capped-head";
			const name = head ? "z-cell-head-comparison" : capped ? "z-cell-cap-append" : "z-cell-tail-append-control";
			const path = name + ".md";
			const { original, append, prepend } = notes(name);
			await mount(path, original, capped);
			const { start, target: tail } = await positions(capped);
			await startHandleDrag(start);
			const target = head ? await upperTarget() : tail;
			await pointer()
				.move({ ...target, duration: 180 })
				.perform(true);
			const shown = await observe(target);
			if (head) {
				const physicallyValid =
					shown.realHitInCell &&
					shown.realHitInChild &&
					Math.abs(shown.scrollTop - 35) < 1 &&
					shown.childTop < shown.capTop - 5 &&
					shown.childBottom > shown.capBottom + 5 &&
					Math.abs(shown.pointerY - shown.capTop - 8) <= 1;
				if (!physicallyValid) {
					await browser.keys(["Escape"]);
					await pointer().up().perform();
					throw new Error("Paired head pointer precondition did not hold: " + JSON.stringify(shown));
				}
			} else expect(shown.realHitInCell).toBe(true);
			await pointer().up().perform();
			const disk = await settledBytes(path);
			const outcome =
				disk === append
					? "appended"
					: disk === prepend
						? "prepended"
						: disk === original
							? "unchanged"
							: "other";
			console.log(JSON.stringify({ probe, ...shown, outcome, exactEditorAndVaultMatch: true }));
			const markerAtExpectedEdge =
				!capped ||
				(shown.markerCentre !== null &&
					(head ? shown.markerCentre - shown.capTop : shown.capBottom - shown.markerCentre) < 5);
			expect({ outcome, markerWithinCellClient: shown.markerWithinCellClient, markerAtExpectedEdge }).toEqual({
				outcome: head ? "prepended" : "appended",
				markerWithinCellClient: true,
				markerAtExpectedEdge: true,
			});
		});
	}
});
