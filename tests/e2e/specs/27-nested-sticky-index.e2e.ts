import { $, browser, expect } from "@wdio/globals";
import { seedAndOpenNote } from "../helpers";

const block = '[data-nested-rail="active"]';
const rail = ".mica-tabs.mica-side-index > .mica-tab-nav-outer";

function nestedDeck(id: string, kind: "tab" | "cell"): string {
	return [
		"---",
		`mica-id: "${crypto.randomUUID()}"`,
		"---",
		"",
		"# Nested rails",
		"",
		"```mica id=" + id,
		...(kind === "tab" ? [":::tabs Parent", ":::tab Wrapper"] : [":::grid Parent {cols=1}", ":::cell Wrapper"]),
		":::tabs Nested",
		...Array.from({ length: 10 }, (_, index) => [
			":::tab Row " + (index + 1),
			...(index === 0
				? Array.from({ length: 60 }, (_, i) => [":::section", `Long nested body ${i}.`, ":::"]).flat()
				: ["Short nested panel."]),
			":::",
		]).flat(),
		":::",
		...Array.from({ length: 25 }, (_, i) => [":::section", `Outside the nested group ${i}.`, ":::"]).flat(),
		":::",
		":::",
		"```",
	].join("\n");
}

describe("Mica nested Side index scroll ownership", function () {
	for (const [kind, mode] of [
		["tab", "preview"],
		["cell", "live"],
	] as const) {
		it(`follows the note in an uncapped ${mode} ${kind}, then follows that inner scrollport when capped`, async function () {
			const id = `nested-rail-${kind}`;
			const file = `Nested rail ${kind}.md`;
			const source = nestedDeck(id, kind);
			type Host = { vault: { getConfig(key: string): unknown; setConfig(key: string, value: unknown): void } };
			const prefs = await browser.executeObsidian(({ app }) => {
				const vault = (app as unknown as Host).vault;
				const before = {
					left: app.workspace.leftSplit.collapsed,
					right: app.workspace.rightSplit.collapsed,
					line: vault.getConfig("readableLineLength"),
				};
				vault.setConfig("readableLineLength", false);
				app.workspace.leftSplit.collapse();
				app.workspace.rightSplit.collapse();
				return before;
			});
			try {
				await seedAndOpenNote(file, source, { mode, overwriteExisting: true });
				await browser.waitUntil(() =>
					browser.executeObsidian(
						({ app, obsidian }, path, reading) => {
							const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
							if (!view || view.file?.path !== path) return false;
							const card = view.containerEl.querySelector<HTMLElement>(
								reading ? ".markdown-reading-view .mica" : ".mica-lp",
							);
							if (!card || card.clientHeight < 1600) return false;
							card.dataset.nestedRail = "active";
							return true;
						},
						file,
						mode === "preview",
					),
				);
				// A single outer tab with descendants now has an index of its own.
				const scoped = kind === "tab" ? ".mica-tab-body" : ".mica-cell";
				const toggle = $(
					block + ` ${scoped} > .mica-tabs > .mica-tab-nav-outer [data-mica-action="tab-index"]`,
				);
				await toggle.waitForDisplayed();
				await toggle.click();
				await $(block + " " + rail).waitForExist();

				const scroll = (capped: boolean) =>
					browser.executeObsidian(
						(_, selector, index, cell, useCap) => {
							const card = document.querySelector<HTMLElement>(selector)!;
							const side = card.querySelector<HTMLElement>(index)!;
							const inner = side.closest<HTMLElement>(cell ? ".mica-cell" : ".mica-tab-body")!;
							const pane = card.closest<HTMLElement>(".cm-scroller, .markdown-preview-view")!;
							if (useCap) {
								card.style.setProperty("--mica-content-max-height", "280px");
								pane.scrollTop +=
									inner.getBoundingClientRect().top - pane.getBoundingClientRect().top - 80;
								// First test inside the sticky range. A capped group can
								// be only a few rows taller than its own rail.
								inner.scrollTop = 28;
							} else {
								pane.scrollTop +=
									side.parentElement!.getBoundingClientRect().top -
									pane.getBoundingClientRect().top +
									650;
							}
							pane.dispatchEvent(new Event("scroll"));
						},
						block,
						rail,
						kind === "cell",
						capped,
					);
				const measure = (capped: boolean) =>
					browser.executeObsidian(
						(_, selector, index, cell, useCap) => {
							const side = document.querySelector<HTMLElement>(selector + " " + index);
							const inner = side?.closest<HTMLElement>(cell ? ".mica-cell" : ".mica-tab-body");
							const pane = side?.closest(".cm-scroller, .markdown-preview-view");
							if (!side || !inner || !pane) return null;
							const r = side.getBoundingClientRect();
							const view = (useCap ? inner : pane).getBoundingClientRect();
							return {
								top: r.top - view.top,
								bottomGap: view.bottom - r.bottom,
								scroll: useCap ? inner.scrollTop : pane.scrollTop,
								railHeight: r.height,
								groupHeight: side.parentElement!.clientHeight,
								groupBottomGap: view.bottom - side.parentElement!.getBoundingClientRect().bottom,
								innerHeight: inner.clientHeight,
								innerScrollHeight: inner.scrollHeight,
								innerOverflow: getComputedStyle(inner).overflowY,
							};
						},
						block,
						rail,
						kind === "cell",
						capped,
					);
				await scroll(false);
				await browser.waitUntil(
					async () => {
						const geometry = await measure(false);
						return (
							!!geometry &&
							geometry.scroll > 550 &&
							geometry.top >= -1 &&
							geometry.top < 90 &&
							geometry.bottomGap >= -1
						);
					},
					{ timeoutMsg: "The uncapped wrapper captured the rail above the note viewport" },
				);
				await scroll(true);
				console.log("MICA_CAPPED_INDEX " + kind + " " + JSON.stringify(await measure(true)));
				await browser.waitUntil(
					async () => {
						const geometry = await measure(true);
						return (
							!!geometry &&
							geometry.scroll >= 20 &&
							geometry.top >= -1 &&
							geometry.top < 40 &&
							geometry.bottomGap >= -1
						);
					},
					{ timeoutMsg: "The capped wrapper did not keep its own rail reachable while scrolling" },
				);
				expect(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), file)).toBe(
					source,
				);
			} finally {
				await browser.executeObsidian(({ app }, before) => {
					(app as unknown as Host).vault.setConfig("readableLineLength", before.line);
					if (!before.left) app.workspace.leftSplit.expand();
					if (!before.right) app.workspace.rightSplit.expand();
				}, prefs);
			}
		});
	}
});
