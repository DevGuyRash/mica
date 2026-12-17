import { $, browser, expect } from "@wdio/globals";
import { obsidianPage } from "wdio-obsidian-service";
import { clickLatestMenuItem, seedAndOpenNote, withMicaSettingsWindow } from "../helpers";

const picker = '.mica-tab-picker[aria-label="All tabs"]';
const directQuery = '[data-mica-action="all-tabs"]';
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
		dockActionLayout: [...oldDefault, "all-tabs"],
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
			const previousLayout = mode === "live" ? await savedLayout() : null;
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
							const list = rail?.querySelector<HTMLElement>('[role="tablist"]');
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
					const action = (await direct.isDisplayed()) ? direct : overflow;
					await action.click();
					if (action === overflow) await clickLatestMenuItem("All tabs");
					await $(picker).waitForDisplayed();
					return action;
				};
				const opener = await open();
				await browser.keys("Escape");
				await $(picker).waitForExist({ reverse: true });
				await browser.waitUntil(() => opener.isFocused());

				if (mode === "live") {
					const editor = ".mica-dock-action-editor";
					const chosen = () => $(editor + ' [aria-label="Your dock (in order)"]').$("button=All tabs");
					const available = () => $(editor + ' [aria-label="Available controls"]').$("button=All tabs");
					await withMicaSettingsWindow(editor, async () => {
						await chosen().click();
						await $(editor + ' button[aria-label="Remove selected control"]').click();
						await available().waitForDisplayed();
					});
					await browser.waitUntil(
						async () => (await savedLayout())?.dockActionLayout?.join() === oldDefault.join(),
					);
					await reloadMica();
					expect(await savedLayout()).toMatchObject({
						dockActionLayout: oldDefault,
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
					expect(await direct.isExisting()).toBe(false);
					await browser.executeObsidian((_, selector) => {
						document.querySelector<HTMLElement>(selector)!.style.width = "320px";
					}, block);
					await scrollMiddle();
					await overflow.waitForDisplayed();
					expect(await overflow.getAttribute("data-mica-overflow-actions")).not.toContain("all-tabs");
					await overflow.click();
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
					expect(await menuText()).not.toContain("All tabs");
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
				expect(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), file)).toBe(
					source,
				);
			} finally {
				await browser.releaseActions();
				if (mode === "live") await restoreDockLayout(previousLayout);
				await browser.executeObsidian(({ app }, previous) => {
					(app as unknown as Host).vault.setConfig("readableLineLength", previous.lineLength);
					if (!previous.left) app.workspace.leftSplit.expand();
					if (!previous.right) app.workspace.rightSplit.expand();
				}, original);
			}
		});
	}
});
