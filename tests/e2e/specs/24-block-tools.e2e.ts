import { $, browser, expect } from "@wdio/globals";
import { clickLatestMenuItem, seedAndOpenNote } from "../helpers";

const appearance = ".mica-appearance";
const navigator = '.mica-navpop[aria-label="Block navigator"]';

async function showTool(id: string, title: string, selector: string, folded = false) {
	const file = "Tools-" + id + ".md";
	const block = '.mica-lp[data-mica-block-id="tool-' + id + '"]';
	const source = [
		"A short fixture.",
		"",
		"```mica id=tool-" + id + ' name="Plans"',
		"tab: North",
		"First.",
		"",
		"tab: South",
		"Second.",
		"```",
		"",
		"Next paragraph.",
	].join("\n");
	await seedAndOpenNote(file, source, { overwriteExisting: true });
	const head = block + " .mica-head";
	await $(head).waitForExist();
	await browser.executeObsidian((_, root) => {
		const card = document.querySelector<HTMLElement>(root)!;
		card.style.width = "320px";
		card.style.maxWidth = "100%";
	}, block);
	if (folded) {
		const strip = block + " .mica-tab-nav-sticky";
		await $(strip).moveTo();
		const fold = $(strip + ' [data-mica-action="fold"]');
		if (await fold.isDisplayed()) await fold.click();
		else {
			await $(strip + ' [data-mica-actions~="fold"]').click();
			await clickLatestMenuItem("Fold this tab group");
		}
		await $(block + " .mica-fold-bar").waitForDisplayed();
	}
	await $(head).moveTo();
	const direct = $(head + ' [data-mica-action="' + id + '"]');
	if (await direct.isDisplayed()) await direct.click();
	else {
		await $(head + ' [data-mica-responsive-role="overflow"]').click();
		await clickLatestMenuItem(title);
	}
	await $(selector).waitForDisplayed();
	return { source, file, block };
}

describe("Mica block tools", function () {
	it("keeps the last appearance control reachable on a short card and restores the keyboard on Escape", async function () {
		const { block, source, file } = await showTool("appearance", "Block appearance…", appearance);
		const geometry = await browser.executeObsidian(
			(_, pop, root) => {
				const host = document.querySelector<HTMLElement>(root)!;
				const panel = host.querySelector<HTMLElement>(pop)!;
				const bounds = panel.getBoundingClientRect();
				const radius = panel.querySelector<HTMLInputElement>('input[type="range"]')!;
				radius.scrollIntoView({ block: "nearest" });
				const r = radius.getBoundingClientRect();
				return {
					hit: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === radius,
					fits:
						bounds.left >= 0 &&
						bounds.right <= innerWidth &&
						bounds.top >= 0 &&
						bounds.bottom <= innerHeight &&
						panel.scrollWidth <= panel.clientWidth + 1,
					names: Array.from(panel.querySelectorAll("input"), (input) => input.getAttribute("aria-label")),
					panel: panel.getAttribute("role"),
					focused: panel.contains(document.activeElement),
				};
			},
			appearance,
			block,
		);
		expect(geometry.hit).toBe(true);
		expect(geometry.fits).toBe(true);
		expect(geometry.names).toEqual(["Block accent", "Corner radius"]);
		expect(geometry.panel).toBe("dialog");
		expect(geometry.focused).toBe(true);
		await browser.keys("Escape");
		await $(appearance).waitForExist({ reverse: true });
		await browser.waitUntil(
			() =>
				browser.executeObsidian(
					(_, root) =>
						document.querySelector(root + " .mica-head")?.contains(document.activeElement) === true,
					block,
				),
			{ timeout: 2000, timeoutMsg: "Escape did not restore block controls" },
		);
		const current = await browser.executeObsidian(async ({ app, obsidian }, name) => {
			const note = app.vault.getAbstractFileByPath(name);
			return note instanceof obsidian.TFile ? app.vault.read(note) : null;
		}, file);
		expect(current).toBe(source);
	});
	it("navigates with the keyboard and has a visible dismissal target", async function () {
		const { block } = await showTool("navigator", "Block navigator", navigator, true);
		await $(navigator + " .mica-nav-row:focus").waitForExist();
		await browser.keys("End");
		await browser.keys("Enter");
		await browser.waitUntil(
			() =>
				browser.executeObsidian(
					(_, root) =>
						!!document.querySelector(root + " .mica-tab-panel.is-active")?.textContent?.includes("Second."),
					block,
				),
			{ timeout: 3000, timeoutMsg: "The final navigator item was not revealed" },
		);
		const close = $(navigator + ' button[aria-label="Close navigator"]');
		expect(await close.isDisplayed()).toBe(true);
		await close.click();
		await $(navigator).waitForExist({ reverse: true });
		await browser.waitUntil(
			() =>
				browser.executeObsidian(
					(_, root) =>
						!!document.activeElement?.closest(root + " .mica-head") &&
						!!document.activeElement?.getClientRects().length,
					block,
				),
			{ timeout: 1800, timeoutMsg: "Navigator must return focus to the rebuilt toolbar after unfolding" },
		);
	});
	it("returns to More tools after keyboard navigation into a nested picker", async function () {
		const file = "Nested picker.md";
		const source = "Intro.\n\n```mica id=nested-picker\ntab: Main\nUntouched text\n```\n";
		await seedAndOpenNote(file, source, { mode: "live", overwriteExisting: true });
		const root = '.mica-lp[data-mica-block-id="nested-picker"]';
		const more = root + " .mica-toolbar-more";
		await $(root + " .mica-region.is-editable").click();
		await $(root + " .mica-toolbar").waitForDisplayed();
		await browser.executeObsidian((_, q) => {
			const bar = document.querySelector<HTMLElement>(q + " .mica-toolbar")!;
			bar.style.width = "120px";
			window.dispatchEvent(new Event("resize"));
		}, root);
		await $(more).waitForDisplayed();
		const focus = async (selector: string) =>
			browser.executeObsidian((_, q) => {
				document.querySelector<HTMLElement>(q)!.focus();
			}, selector);
		await focus(more);
		await browser.keys("Enter");
		const table = '.mica-overflow-panel button[aria-label="Table…"]';
		await $(table).waitForDisplayed();
		await focus(table);
		await browser.keys("Enter");
		await $(".mica-table-picker").waitForDisplayed();
		const entered = await $(".mica-table-cell").isFocused();
		await browser.keys("Escape");
		await $(".mica-table-picker").waitForExist({ reverse: true });
		expect({
			entered,
			restored: await $(more).isFocused(),
			expanded: await $(more).getAttribute("aria-expanded"),
		}).toEqual({ entered: true, restored: true, expanded: "false" });
	});

	it("distinguishes a first snapshot from a saved version and does not offer a nonexistent restore", async function () {
		type Host = { plugins: { getPlugin(id: string): { settings: { autoSnapshotEnabled: boolean } } } };
		const before = await browser.executeObsidian(({ app }) => {
			const settings = (app as unknown as Host).plugins.getPlugin("mica").settings;
			const previous = settings.autoSnapshotEnabled;
			settings.autoSnapshotEnabled = false;
			return previous;
		});
		try {
			const id = "tool-state-" + Date.now();
			const file = "VersionState-" + id + ".md";
			const block = '.mica-lp[data-mica-block-id="' + id + '"]';
			const source = [
				"---",
				`mica-id: "${crypto.randomUUID()}"`,
				"---",
				"",
				"Version status",
				"",
				"```mica id=" + id,
				"The keeper.",
				"```",
				"",
				"After.",
			].join("\n");
			await seedAndOpenNote(file, source);
			const chip = block + " .mica-chip";
			await $(chip).waitForExist();
			await browser.waitUntil(async () => (await $(chip + " .mica-chip-count").getText()) === "0");
			expect(await $(block + " .mica-revert-head").isDisplayed()).toBe(false);
			const status = () =>
				browser.executeObsidian((_, q) => document.querySelector(q + " .mica-chip-state")?.textContent, chip);
			expect(await status()).toBe("No snapshot yet");
			await $(block + " .mica-save-now").click();
			await browser.waitUntil(async () => (await status()) === "Up to date", {
				timeout: 5000,
				timeoutMsg: "The visible state never acknowledged the snapshot",
			});
			expect(await $(chip + " .mica-chip-count").getText()).toBe("1");
			expect(await $(block + " .mica-revert-head").isDisplayed()).toBe(false);
			expect(
				await browser.executeObsidian(async ({ app, obsidian }, path) => {
					const note = app.vault.getAbstractFileByPath(path);
					return note instanceof obsidian.TFile ? app.vault.read(note) : null;
				}, file),
			).toBe(source);
		} finally {
			await browser.executeObsidian(({ app }, value) => {
				(app as unknown as Host).plugins.getPlugin("mica").settings.autoSnapshotEnabled = value;
			}, before);
		}
	});
});
