import { $, browser, expect } from "@wdio/globals";
import { clickLatestMenuItem, seedAndOpenNote } from "../helpers";

const root = ".workspace-leaf.mod-active .markdown-reading-view .mica";
const dock = root + '[data-mica-long-placement="middle"] .mica-long-dock > .mica-long-travel:not(.is-jumps-only)';
const selector = dock + " .mica-long-scope";

function anonymousDeck(): string {
	return [
		"# Synthetic navigation",
		"",
		"```mica",
		":::tabs Reference group",
		...Array.from({ length: 12 }, (_, i) => [
			":::tab Reference " + (i + 1),
			...Array.from({ length: i < 2 ? 70 : 1 }, (_, j) => "Source marker " + (i + 1) + " paragraph " + j + ".\n"),
			":::",
		]).flat(),
		":::",
		"",
		"Standalone block-only appendix.",
		"```",
	].join("\n");
}

describe("Mica scope dock", function () {
	it("observes existing auto-ID preparation without activating the dock", async function () {
		const fileName = "Scope dock no-click control.md";
		await seedAndOpenNote(fileName, "# Identity control", { mode: "preview", overwriteExisting: true });
		await browser.executeObsidian(
			async ({ app, obsidian }, filename, source) => {
				const file = app.vault.getAbstractFileByPath(filename);
				if (!(file instanceof obsidian.TFile)) throw new Error("missing identity control");
				await app.vault.process(file, () => source);
			},
			fileName,
			anonymousDeck(),
		);
		await browser.waitUntil(() =>
			browser.executeObsidian((_, selector) => {
				const card = document.querySelector<HTMLElement>(selector);
				const pane = card?.closest<HTMLElement>(".markdown-preview-view");
				if (!card || !pane || pane.scrollHeight <= pane.clientHeight) return false;
				pane.scrollTop = 600;
				return pane.scrollTop > 0;
			}, root),
		);
		await browser.waitUntil(
			async () =>
				/```mica id=[0-9a-f-]+/.test(
					await browser.executeObsidian(({ app }, filename) => app.vault.adapter.read(filename), fileName),
				),
			{ timeoutMsg: "Default automatic identity preparation did not run without any dock click" },
		);
	});

	it("exposes the Reading dock and side index without claiming history identity", async function () {
		const setAutoIds = (value: boolean) =>
			browser.executeObsidian(({ app }, enabled) => {
				const host = app as unknown as {
					plugins: { getPlugin(id: string): { settings: { autoAddIds: boolean } } };
				};
				const settings = host.plugins.getPlugin("mica").settings;
				const previous = settings.autoAddIds;
				settings.autoAddIds = enabled;
				return previous;
			}, value);
		// Prevent the independent file-change identity engine from preparing this synthetic anonymous fixture.
		const previousAutoIds = await setAutoIds(false);
		try {
			const name = "Anonymous scope deck.md";
			const source = anonymousDeck();
			await seedAndOpenNote(name, source, { mode: "preview", overwriteExisting: true });
			await $(root + " .mica-tab-btn").waitForDisplayed();
			const side = $(root + ' [data-mica-action="tab-index"]');
			await side.waitForDisplayed();
			const dockTabs = $(dock + ' [data-mica-action="all-tabs"]');
			const more = $(dock + ' [data-mica-responsive-role="overflow"]');
			await side.click();
			await $(root + " .mica-side-index").waitForDisplayed();
			await $(root + ' button[role="tab"][data-position="2"]').click();
			const move = (amount: number) =>
				browser.executeObsidian(
					(_, selector, offset) => {
						const card = document.querySelector<HTMLElement>(selector);
						const scroller = card?.closest<HTMLElement>(".markdown-preview-view");
						if (!card || !scroller) return false;
						scroller.scrollTop +=
							card.getBoundingClientRect().top - scroller.getBoundingClientRect().top + offset;
						return true;
					},
					root,
					amount,
				);
			expect(await move(550)).toBe(true);
			await $(selector).waitForDisplayed();
			await expect($(selector)).toHaveAttribute("aria-label", expect.stringContaining("Reference 2"));
			expect(await move(850)).toBe(true);
			await expect($(selector)).toHaveAttribute("aria-label", expect.stringContaining("Reference 2"));
			expect(await $(dock + ' [data-mica-dock-action="history"]').isExisting()).toBe(false);
			await $(selector).click();
			const search = $(".modal-container .prompt-input");
			await search.waitForDisplayed();
			for (const label of ["Copy this tab", "Copy tab group", "Copy whole block"]) {
				await expect($(".modal-container .prompt-results")).toHaveText(expect.stringContaining(label));
			}
			await browser.keys("Escape");
			await search.waitForDisplayed({ reverse: true });
			await browser.waitUntil(() =>
				browser.executeObsidian((_, s) => document.activeElement?.matches(s), selector),
			);
			// Clipboard capture is local to the synthetic Obsidian renderer.
			const copied: string[] = [];
			for (const label of ["Copy this tab", "Copy tab group", "Copy whole block"]) {
				await browser.executeObsidian(() => {
					Reflect.set(window, "__scopeClipboard", "");
					Reflect.set(
						window,
						"__originalScopeWrite",
						Reflect.get(window, "__originalScopeWrite") ?? navigator.clipboard.writeText,
					);
					navigator.clipboard.writeText = async (text) => {
						Reflect.set(window, "__scopeClipboard", text);
					};
				});
				await $(selector).click();
				await search.waitForDisplayed();
				await search.setValue(label);
				await browser.keys("Enter");
				await search.waitForDisplayed({ reverse: true });
				await browser.waitUntil(() =>
					browser.executeObsidian(() => Boolean(Reflect.get(window, "__scopeClipboard"))),
				);
				copied.push(await browser.executeObsidian(() => String(Reflect.get(window, "__scopeClipboard"))));
			}
			expect(copied[0]).toContain("Source marker 2 paragraph");
			expect(copied[0]).not.toContain("Source marker 1 paragraph");
			expect(copied[1]).toContain("Source marker 1 paragraph");
			expect(copied[1]).toContain("Source marker 12 paragraph");
			expect(copied[1]).not.toContain("Standalone block-only appendix");
			expect(copied[2]).toContain("Standalone block-only appendix");
			expect(copied[2]).toContain("Source marker 2 paragraph");
			await browser.executeObsidian(() => {
				navigator.clipboard.writeText = Reflect.get(window, "__originalScopeWrite");
				Reflect.deleteProperty(window, "__scopeClipboard");
				Reflect.deleteProperty(window, "__originalScopeWrite");
			});
			await browser.action("pointer").move({ x: 12, y: 10, duration: 0 }).perform();
			if (await dockTabs.isDisplayed()) await dockTabs.click();
			else {
				await more.click();
				await clickLatestMenuItem("All tabs");
			}
			await $(".mica-tab-picker").waitForDisplayed();
			await $('.mica-tab-picker [data-position="3"]').click();
			await expect($(root + ' button[role="tab"][data-position="3"]')).toHaveAttribute("aria-selected", "true");
			const actual = await browser.executeObsidian(({ app }, fileName) => app.vault.adapter.read(fileName), name);
			expect(actual).toBe(source);
		} finally {
			await setAutoIds(previousAutoIds);
		}
	});
});
