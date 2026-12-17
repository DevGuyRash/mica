import { $, browser, expect } from "@wdio/globals";
import { seedAndOpenNote } from "../helpers";

const root = '[data-fixture="reachable-trailing-gap"]';
const rail = root + " .mica-tab-nav";
const itemCount = 32;
const targetIndex = 18;

function noteFixture(key: string) {
	const route = crypto.randomUUID();
	const ids = Array.from({ length: itemCount }, (_, i) => String(i + 1).padStart(2, "0"));
	const content = (order: string[]): string =>
		[
			"---",
			`mica-id: "${route}"`,
			"---",
			"",
			"Before.",
			"",
			"```mica id=" + key,
			":::tabs",
			...order.map((id) => `:::tab Structure ${id}\nUnchanged panel ${id}.\n:::`),
			":::",
			"```",
			"",
			"After.",
			"",
		].join("\n");
	const at = (index: number): string => content([...ids.slice(1, index), ids[0], ...ids.slice(index)]);
	return { source: content(ids), expected: at(targetIndex), previousGap: at(targetIndex - 1) };
}

async function mount(file: string, direction: "ltr" | "rtl"): Promise<void> {
	await browser.waitUntil(() =>
		browser.executeObsidian(
			({ app, obsidian }, path, dir, count) => {
				const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
				if (view?.file?.path !== path) return false;
				const block = view.containerEl.querySelector<HTMLElement>(".mica.mica-lp");
				const nav = block?.querySelector<HTMLElement>(".mica-tab-nav");
				if (!block || !nav || nav.querySelectorAll(".mica-tab-chip").length !== count) return false;
				block.dataset.fixture = "reachable-trailing-gap";
				block.style.setProperty("--mica-tab-gap", "24px");
				block.style.width = "750px";
				block.style.maxWidth = "100%";
				block.dir = dir;
				nav.scrollIntoView({ block: "center", behavior: "instant" });
				return true;
			},
			file,
			direction,
			itemCount,
		),
	);
	await $(rail).waitForStable();
}

describe("reachable trailing tab spacing", function () {
	afterEach(async () => browser.releaseActions());

	for (const dir of ["ltr", "rtl"] as const) {
		for (const mode of ["gap", "clipped-chip"] as const) {
			it(`preserves the advertised trailing index in ${dir} at a ${mode}`, async () => {
				const key = `trailing-gap-${dir}-${mode}`;
				const file = key + ".md";
				const fixture = noteFixture(key);
				await seedAndOpenNote(file, fixture.source, { mode: "live", overwriteExisting: true });
				await mount(file, dir);
				const start = await browser.executeObsidian((_, selector) => {
					const chip = document.querySelector(selector + " .mica-tab-chip")!;
					const box = chip.getBoundingClientRect();
					return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
				}, rail);
				const pointer = () => browser.action("pointer", { id: "clipped-gap-pointer" });
				await pointer()
					.move(start)
					.down()
					.move({ x: start.x + (dir === "rtl" ? -14 : 14), y: start.y, duration: 100 })
					.perform(true);
				await browser.waitUntil(() => browser.executeObsidian(() => document.body.hasClass("mica-dnd-active")));

				const placement = await browser.executeObsidian(
					(_, selector, logical, clipped, index) => {
						const nav = document.querySelector<HTMLElement>(selector)!;
						const chips = nav.querySelectorAll(".mica-tab-chip");
						const bounds = nav.getBoundingClientRect();
						const left = bounds.left + nav.clientLeft;
						const right = left + nav.clientWidth;
						const rtl = logical === "rtl";
						const sign = rtl ? -1 : 1;
						const edge = rtl ? left : right;
						const tail = (box: DOMRect): number => (rtl ? box.left : box.right);
						const head = (box: DOMRect): number => (rtl ? box.right : box.left);
						const before = () => chips[index - 1].getBoundingClientRect();
						const after = () => chips[index].getBoundingClientRect();
						nav.scrollLeft += tail(before()) - (edge + sign * (clipped ? 9 : -3));
						const trailing = tail(before());
						const leading = head(after());
						const reachable = (edge - trailing) * sign;
						const midpointPast = ((trailing + leading) / 2 - edge) * sign;
						// The last LTR gap pixel was not rail-owned in the native
						// fixture. Point at the real chip's trailing pixels instead.
						const chipEdge = !clipped && !rtl;
						const point = {
							x: Math.round(chipEdge ? trailing - 2 : edge - sign * 1.25),
							y: Math.round(bounds.top + nav.clientTop + nav.clientHeight / 2),
						};
						const hit = document.elementFromPoint(point.x, point.y);
						const onChip = hit?.closest(".mica-tab-chip");
						const wantedHit = clipped || chipEdge ? chips[index - 1] : null;
						if (
							Math.abs((leading - trailing) * sign - 24) > 1 ||
							(leading - edge) * sign < 7 ||
							midpointPast <= 6 ||
							(clipped ? reachable >= -6 : reachable <= 1) ||
							onChip !== wantedHit ||
							!hit ||
							!nav.contains(hit)
						)
							throw new Error(
								"The pointer is not on the intended real rail boundary: " +
									JSON.stringify({
										logical,
										clipped,
										chipEdge,
										edge,
										trailing,
										leading,
										reachable,
										midpointPast,
										hit:
											onChip?.textContent?.trim() ??
											hit?.getAttribute("class") ??
											hit?.tagName ??
											null,
									}),
							);
						return { point, edge };
					},
					rail,
					dir,
					mode === "clipped-chip",
					targetIndex,
				);
				await pointer()
					.move({ ...placement.point, duration: 75 })
					.perform(true);
				const marker = await browser.executeObsidian((_, reverse) => {
					const box = document.querySelector("body > .mica-drop-indicator")?.getBoundingClientRect();
					return box?.height ? (reverse ? box.left : box.right) : null;
				}, dir === "rtl");
				await pointer().up().perform();
				let content = "";
				await browser.waitUntil(
					async () => {
						const actual = await browser.executeObsidian(async ({ app, obsidian }, path) => {
							const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
							if (view?.file?.path !== path || document.body.hasClass("mica-dnd-active")) return null;
							const editor = view.editor.getValue();
							return editor === (await app.vault.read(view.file)) ? editor : null;
						}, file);
						if (actual === null) return false;
						content = actual;
						return true;
					},
					{ timeout: 5500, timeoutMsg: "Marker release did not settle to the same editor and vault bytes" },
				);
				const distance = marker === null ? Infinity : (placement.edge - marker) * (dir === "rtl" ? -1 : 1);
				expect({
					markerAtVisibleEdge: distance >= -1 && distance < 4 ? true : distance,
					exactMovedBytes: content === fixture.expected,
					persistedPreviousGap: content === fixture.previousGap,
				}).toEqual({ markerAtVisibleEdge: true, exactMovedBytes: true, persistedPreviousGap: false });
			});
		}
	}
});
