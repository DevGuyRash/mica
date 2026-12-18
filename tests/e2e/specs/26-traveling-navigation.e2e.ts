import { $, browser, expect } from "@wdio/globals";
import { obsidianPage } from "wdio-obsidian-service";
import { clickLatestMenuItem, seedAndOpenNote, withMicaSettingsWindow } from "../helpers";
import { expectNavigateGeometry } from "../navigatorJourney";

const picker = '.mica-tab-picker[aria-label="All tabs"]';
const directQuery = '[data-mica-action="navigate"]';
const overflowQuery = '[data-mica-responsive-role="overflow"]';
const side = ".mica-tabs.mica-side-index > .mica-tab-nav-outer";

function deck(id: string): string {
	const tabs = Array.from({ length: 24 }, (_, index) => [
		"tab: " + (index === 16 ? "Target" : "Page " + (index + 1)),
		...(index === 0
			? Array.from({ length: 65 }, (_, line) => [":::section", `Independent paragraph ${line}.`, ":::"]).flat()
			: index === 23
				? [
						":::tabs Example group",
						":::tab Start",
						"Nested default.",
						":::",
						":::tab Target",
						"Nested destination.",
						...Array.from({ length: 44 }, (_, index) => [
							"::::section",
							`Nested paragraph ${index}.`,
							"::::",
						]).flat(),
						":::",
						":::",
					]
				: ["Outer page " + (index + 1) + "."]),
		"",
	]).flat();

	return [
		"---",
		`mica-id: "${crypto.randomUUID()}"`,
		"---",
		"",
		"# Navigation",
		"",
		"```mica id=" + id,
		...tabs,
		"```",
		"",
		"# After the Mica block",
		...Array.from({ length: 48 }, (_, i) => `Outside the block ${i}.\n`),
	].join("\n");
}

const oldDefault = ["copy", "save", "undo", "redo", "history", "revert", "jump-top", "jump-bottom"];

type Preferences = { dockActionLayout?: string[]; dockActionLayoutDefaultEpoch?: number };
type HostSettings = {
	plugins: {
		getPlugin(id: string): {
			loadData(): Promise<Preferences | null>;
			saveData(data: Preferences): Promise<void>;
		};
	};
};

const savedLayout = () =>
	browser.executeObsidian(({ app }) => (app as unknown as HostSettings).plugins.getPlugin("mica").loadData());

async function reloadMica(): Promise<void> {
	await obsidianPage.disablePlugin("mica");
	await obsidianPage.enablePlugin("mica");
	await browser.waitUntil(() => browser.executeObsidian(() => Boolean(window.mica)));
}

async function simulateLegacyDefault(): Promise<void> {
	await browser.executeObsidian(async ({ app }, layout) => {
		const plugin = (app as unknown as HostSettings).plugins.getPlugin("mica");
		const legacy = { ...(await plugin.loadData()), dockActionLayout: layout };
		delete legacy.dockActionLayoutDefaultEpoch;
		await plugin.saveData(legacy);
	}, oldDefault);
	await reloadMica();
	expect(await savedLayout()).toMatchObject({
		dockActionLayout: [...oldDefault, "all-tabs", "navigator"],
		dockActionLayoutDefaultEpoch: 1,
	});
}

async function restoreDockLayout(previous: Preferences | null): Promise<void> {
	await browser.executeObsidian(async ({ app }, before) => {
		const plugin = (app as unknown as HostSettings).plugins.getPlugin("mica");
		const next = { ...(await plugin.loadData()) };
		if (before?.dockActionLayout) next.dockActionLayout = before.dockActionLayout;
		else delete next.dockActionLayout;
		if (before?.dockActionLayoutDefaultEpoch !== undefined)
			next.dockActionLayoutDefaultEpoch = before.dockActionLayoutDefaultEpoch;
		else delete next.dockActionLayoutDefaultEpoch;
		await plugin.saveData(next);
	}, previous);
	await reloadMica();
}

describe("Mica traveling navigation", function () {
	for (const mode of ["preview", "live"] as const) {
		it(`keeps a filled side index and opens the correct nested tab from the ${mode} dock`, async function () {
			const id = "travel-tabs-" + mode;
			const file = `Travel tabs ${mode}.md`;
			const source = deck(id);
			const block = mode === "live" ? `.mica-lp[data-mica-block-id="${id}"]` : ".markdown-reading-view .mica";
			const dockRoot = mode === "live" ? `.mica-live-long-dock-portal[data-mica-long-for="${id}"]` : block;
			const dock = dockRoot + " .mica-long-dock > .mica-long-travel:not(.is-jumps-only)";
			const direct = $(dock + " " + directQuery);
			const overflow = $(dock + " " + overflowQuery);
			const previousLayout = await savedLayout();
			type Host = { vault: { getConfig(key: string): unknown; setConfig(key: string, value: unknown): void } };
			const original = await browser.executeObsidian(({ app }) => {
				const vault = (app as unknown as Host).vault;
				const result = {
					lineLength: vault.getConfig("readableLineLength"),
					left: app.workspace.leftSplit.collapsed,
					right: app.workspace.rightSplit.collapsed,
				};
				vault.setConfig("readableLineLength", false);
				app.workspace.leftSplit.collapse();
				app.workspace.rightSplit.collapse();
				return result;
			});
			try {
				if (mode === "live") await simulateLegacyDefault();
				else {
					const stock042 = [...oldDefault, "all-tabs"];
					await browser.executeObsidian(async ({ app }, layout) => {
						const plugin = (app as unknown as HostSettings).plugins.getPlugin("mica");
						await plugin.saveData({
							...(await plugin.loadData()),
							dockActionLayout: layout,
							dockActionLayoutDefaultEpoch: 1,
						});
					}, stock042);
					await reloadMica();
					expect(await savedLayout()).toMatchObject({
						dockActionLayout: stock042,
						dockActionLayoutDefaultEpoch: 1,
					});
				}
				await seedAndOpenNote(file, source, { mode, overwriteExisting: true });
				const toggle = $(block + ' [data-mica-action="tab-index"]');
				await toggle.waitForDisplayed();
				await toggle.click();
				await $(block + " " + side).waitForExist();
				const scrollMiddle = () =>
					browser.executeObsidian((_, selector) => {
						const card = document.querySelector<HTMLElement>(selector)!;
						const pane = card.closest<HTMLElement>(".cm-scroller, .markdown-preview-view")!;
						pane.scrollTop += card.getBoundingClientRect().top - pane.getBoundingClientRect().top + 900;
						pane.dispatchEvent(new Event("scroll"));
					}, block);
				const geometry = () =>
					browser.executeObsidian(
						(_, selector, railSelector, dockSelector) => {
							const card = document.querySelector<HTMLElement>(selector);
							const rail = card?.querySelector<HTMLElement>(railSelector);
							const list = rail?.querySelector<HTMLElement>('.mica-tab-nav[data-axis="y"]');
							const pane = card?.closest(".cm-scroller, .markdown-preview-view");
							const travel = document.querySelector<HTMLElement>(dockSelector);
							if (!card || !rail || !list || !pane || !travel) return null;
							const bounds = pane.getBoundingClientRect();
							const r = rail.getBoundingClientRect();
							const listBounds = list.getBoundingClientRect();
							return {
								scroll: pane.scrollTop,
								top: r.top - bounds.top,
								bottomGap: bounds.bottom - r.bottom,
								fraction: r.height / bounds.height,
								role: list.getAttribute("role"),
								label: list.getAttribute("aria-label"),
								overflow: list.scrollHeight > list.clientHeight,
								listScroll: list.scrollTop,
								wheel: {
									x: Math.round(listBounds.left + listBounds.width / 2),
									y: Math.round(listBounds.top + 25),
								},
								placement: card.dataset.micaLongPlacement,
								dock:
									Number(getComputedStyle(travel).opacity) === 1 &&
									getComputedStyle(travel).pointerEvents === "auto",
							};
						},
						block,
						side,
						dock,
					);
				await browser.action("pointer").move({ x: 12, y: 10, duration: 0 }).perform();
				await scrollMiddle();
				await browser.waitUntil(
					async () => {
						const g = await geometry();
						return (
							!!g &&
							g.scroll > 600 &&
							g.placement === "middle" &&
							g.dock &&
							g.top >= -1 &&
							g.bottomGap >= -1
						);
					},
					{ timeoutMsg: "Rail or dock stayed outside the pane after scrolling without hovering" },
				);
				const before = (await geometry())!;
				expect(before.role).toBe("group");
				expect(before.label).toBe("Side index");
				expect(before.fraction).toBeGreaterThan(0.82);
				expect(before.top).toBeLessThan(90);
				expect(before.overflow).toBe(true);
				await browser
					.action("wheel")
					.scroll({ ...before.wheel, deltaX: 0, deltaY: 120, duration: 100 })
					.perform();
				await browser.waitUntil(async () => ((await geometry())?.listScroll ?? 0) > before.listScroll, {
					timeoutMsg: "Wheeling the side index did not expose its later rows",
				});
				expect(Math.abs((await geometry())!.scroll - before.scroll)).toBeLessThanOrEqual(1);

				const open = async () => {
					await expectNavigateGeometry(dock);
					const action = direct;
					await action.click();
					await clickLatestMenuItem("Tab Navigator");
					await $(picker).waitForDisplayed();
					return action;
				};
				if (await overflow.isDisplayed()) {
					expect((await overflow.getAttribute("data-mica-overflow-actions"))?.split(" ")).not.toContain(
						"jump-bottom",
					);
				}
				await $(dock + ' [data-mica-action="jump-bottom"]').waitForDisplayed();
				const opener = await open();
				await browser.keys("Escape");
				await $(picker).waitForExist({ reverse: true });
				await browser.waitUntil(() => opener.isFocused());

				if (mode === "live") {
					const editor = ".mica-dock-action-editor";
					const chosen = () => $(editor + ' [aria-label="Your dock (in order)"]').$("button=Tab Navigator");
					const available = () => $(editor + ' [aria-label="Available controls"]').$("button=Tab Navigator");
					await withMicaSettingsWindow(editor, async () => {
						await chosen().click();
						await $(editor + ' button[aria-label="Remove selected control"]').click();
						await available().waitForDisplayed();
					});
					await browser.waitUntil(
						async () =>
							(await savedLayout())?.dockActionLayout?.join() === [...oldDefault, "navigator"].join(),
					);
					await reloadMica();
					expect(await savedLayout()).toMatchObject({
						dockActionLayout: [...oldDefault, "navigator"],
						dockActionLayoutDefaultEpoch: 1,
					});
					// Reloading a plugin does not replace the currently open CodeMirror
					// document. Open a different note, then exercise a fresh widget.
					await seedAndOpenNote("Travel dock restart anchor.md", "# Restart anchor", { mode: "preview" });
					await seedAndOpenNote(file, source, { mode });
					await $(block).waitForDisplayed();
					await scrollMiddle();
					await $(dock).waitForDisplayed();
					expect(await $(block).getAttribute("data-mica-long-placement")).toBe("middle");
					await direct.waitForDisplayed();
					await $(dock + ' [data-mica-action="jump-bottom"]').waitForDisplayed();
					expect((await overflow.getAttribute("data-mica-overflow-actions"))?.split(" ")).not.toContain(
						"jump-bottom",
					);
					await browser.executeObsidian((_, selector) => {
						document.querySelector<HTMLElement>(selector)!.style.width = "320px";
					}, block);
					await scrollMiddle();
					if (await overflow.isDisplayed())
						expect(await overflow.getAttribute("data-mica-overflow-actions")).not.toContain("all-tabs");
					await direct.click();
					const menuText = () =>
						browser.executeObsidian(() => {
							const menu = [...document.querySelectorAll("body > .menu")]
								.filter((item) => item.getClientRects().length > 0)
								.at(-1);
							return menu?.querySelector(".menu-item-title") ? menu.textContent : null;
						});
					await browser.waitUntil(async () => !!(await menuText()), {
						timeoutMsg: "The crowded dock menu did not open",
					});
					expect(await menuText()).not.toContain("Tab Navigator");
					expect(await menuText()).toContain("Object Navigator");
					await browser.keys("Escape");

					await withMicaSettingsWindow(editor, async () => {
						await available().click();
						await $(editor + ' button[aria-label="Add selected control"]').click();
						await chosen().waitForDisplayed();
					});
					await browser.waitUntil(
						async () => (await savedLayout())?.dockActionLayout?.includes("all-tabs") === true,
					);
					await seedAndOpenNote("Travel dock restart anchor.md", "# Restart anchor", { mode: "preview" });
					await seedAndOpenNote(file, source, { mode });
					await $(block).waitForDisplayed();
					await scrollMiddle();
					await browser.waitUntil(() =>
						browser.executeObsidian(
							(_, dockQuery, buttonQuery, moreQuery) => {
								const owner = document.querySelector(dockQuery);
								const direct = owner?.querySelector(buttonQuery);
								const more = owner?.querySelector<HTMLElement>(moreQuery);
								return (
									Boolean(direct?.getClientRects().length) ||
									more?.dataset.micaOverflowActions?.split(" ").includes("all-tabs") === true
								);
							},
							dock,
							directQuery,
							overflowQuery,
						),
					);
				}
				const copy = $(dock + " .mica-long-scope");
				const copySearch = $(".modal-container .prompt-input");
				await browser.executeObsidian(() => {
					Reflect.set(window, "__dockOriginalClipboard", navigator.clipboard.writeText);
					Reflect.set(window, "__dockClipboardWrites", []);
					navigator.clipboard.writeText = async (value) => {
						(Reflect.get(window, "__dockClipboardWrites") as string[]).push(value);
					};
				});
				await copy.click();
				await copySearch.waitForDisplayed();
				await copySearch.setValue("Target");
				const outerScope = async () =>
					browser.executeObsidian(() => {
						const label = [
							...document.querySelectorAll<HTMLElement>(".mica-dock-scope-suggestion-label"),
						].find(
							(item) =>
								item.textContent?.includes("Target") && !item.textContent.includes("Example group"),
						);
						if (!label?.getClientRects().length) return false;
						label.click();
						return true;
					});
				await browser.waitUntil(outerScope);
				await copySearch.waitForDisplayed({ reverse: true });
				await expect(copy).toHaveAttribute("aria-label", expect.stringContaining("Pinned"));

				await open();
				await $(picker + " input").setValue("Target");
				const outer = $(picker + ' [data-position="17"]');
				const nested = $(picker + ' [data-position="26"]');
				await nested.waitForDisplayed();
				expect(await outer.getText()).toContain("Group 1");
				expect(await nested.getText()).toContain("Group 2 · Example group");
				await nested.click();
				await $(picker).waitForExist({ reverse: true });
				await browser.waitUntil(() =>
					browser.executeObsidian((_, selector) => {
						const card = document.querySelector<HTMLElement>(selector)!;
						const panel = card.querySelector<HTMLElement>(
							".mica-tab-panel.is-active .mica-tab-panel.is-active",
						);
						return panel?.getClientRects().length && panel.textContent?.includes("Nested destination.");
					}, block),
				);
				await scrollMiddle();
				await copy.waitForDisplayed();
				await expect(copy).toHaveAttribute("aria-label", expect.stringContaining("Pinned"));
				const clipboardWrites = () =>
					browser.executeObsidian(() => Reflect.get(window, "__dockClipboardWrites") as string[]);
				expect(await clipboardWrites()).toEqual([]);
				await copy.click();
				await copySearch.waitForDisplayed();
				await copySearch.setValue("Copy this tab");
				await browser.keys("Enter");
				await browser.waitUntil(async () => (await clipboardWrites()).length === 1);
				expect((await clipboardWrites())[0]!.trim()).toBe("Outer page 17.");
				expect(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), file)).toBe(
					source,
				);
			} finally {
				await browser.executeObsidian(() => {
					const previous = Reflect.get(window, "__dockOriginalClipboard");
					if (previous) navigator.clipboard.writeText = previous;
					Reflect.deleteProperty(window, "__dockOriginalClipboard");
					Reflect.deleteProperty(window, "__dockClipboardWrites");
				});
				await browser.releaseActions();
				await restoreDockLayout(previousLayout);
				await browser.executeObsidian(({ app }, previous) => {
					(app as unknown as Host).vault.setConfig("readableLineLength", previous.lineLength);
					if (!previous.left) app.workspace.leftSplit.expand();
					if (!previous.right) app.workspace.rightSplit.expand();
				}, original);
			}
		});
	}
	it("offers only Object Navigator in a tabless dock and hides Navigate when both destinations are off", async function () {
		const previous = await savedLayout();
		try {
			for (const enabled of [true, false]) {
				await browser.executeObsidian(async ({ app }, showObject) => {
					const plugin = (app as unknown as HostSettings).plugins.getPlugin("mica");
					await plugin.saveData({
						...(await plugin.loadData()),
						dockActionLayout: showObject ? ["copy", "navigator"] : ["copy"],
					});
				}, enabled);
				await reloadMica();
				const file = `Tabless dock ${enabled}.md`;
				const text = [
					"---",
					`mica-id: "${crypto.randomUUID()}"`,
					"---",
					"",
					`\`\`\`mica id=tabless-${enabled}`,
					...Array.from({ length: 110 }, (_, i) => `Tabless paragraph ${i}.\n`),
					"\`\`\`",
					...Array.from({ length: 25 }, (_, i) => `Trailing paragraph ${i}.\n`),
				].join("\n");
				await seedAndOpenNote(file, text, { mode: "preview", overwriteExisting: true });
				const root = ".workspace-leaf.mod-active .markdown-reading-view .mica";
				await $(root).waitForDisplayed();
				await browser.waitUntil(() =>
					browser.executeObsidian((_, selector) => {
						const block = document.querySelector<HTMLElement>(selector);
						const scroll = block?.closest<HTMLElement>(".markdown-preview-view");
						if (!block || !scroll || block.clientHeight < 1200) return false;
						if (block.dataset.micaLongPlacement === "middle") return true;
						scroll.scrollTop +=
							block.getBoundingClientRect().top - scroll.getBoundingClientRect().top + 700;
						scroll.dispatchEvent(new Event("scroll"));
						return false;
					}, root),
				);
				const dock = root + " .mica-long-dock > .mica-long-travel:not(.is-jumps-only)";
				await $(dock + " .mica-long-scope").waitForDisplayed();
				const navigate = $(dock + ' [aria-label="Navigate"]');
				if (enabled) {
					await navigate.click();
					const labels = await browser.executeObsidian(
						() =>
							[...document.querySelectorAll("body > .menu")]
								.filter((node) => node.getClientRects().length)
								.at(-1)?.textContent ?? "",
					);
					expect(labels).not.toContain("Tab Navigator");
					await clickLatestMenuItem("Object Navigator");
					await $(".mica-navpop").waitForDisplayed();
					await browser.keys("Escape");
					await $(".mica-navpop").waitForExist({ reverse: true });
					await browser.waitUntil(() => navigate.isFocused());
				} else {
					expect(await navigate.isDisplayed()).toBe(false);
				}
				expect(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), file)).toBe(text);
			}
		} finally {
			await restoreDockLayout(previous);
		}
	});
});
