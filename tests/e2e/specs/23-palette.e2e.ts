import { $, browser, expect } from "@wdio/globals";
import { seedAndOpenNote } from "../helpers";

const fixture = () =>
	[
		"---",
		`mica-id: "${crypto.randomUUID()}"`,
		"---",
		"",
		"Introduction.",
		"",
		"```mica id=palette-main",
		"tab: Overview",
		"Reference notes.",
		"",
		"tab: Detail",
		"Scope, lighting, and materials.",
		"```",
		"",
		"Between blocks.",
		"",
		"```mica id=palette-local accent=#ab3456 density=compact tabstyle=pill radius=8",
		"tab: Custom",
		"Keep my local colors and layout.",
		"```",
	].join("\n");

type SettingsHost = {
	setting: { open(): void; openTabById(id: string): void; close(): void; activeTab?: { containerEl: HTMLElement } };
};
const card = (id: string) => $(".mica-theme-gallery .mica-theme-card.mica-theme-" + id);

// Some Obsidian versions render Settings in the editor window. Other versions
// have a dedicated one. Scope interaction to the window that owns Mica.
async function withGallery(check: () => Promise<void>): Promise<void> {
	const original = await browser.getWindowHandle();
	const existing = new Set(await browser.getWindowHandles());
	await browser.executeObsidian(({ app }) => {
		const settings = (app as unknown as SettingsHost).setting;
		settings.open();
		settings.openTabById("mica");
	});
	try {
		await browser.waitUntil(
			() =>
				browser.executeObsidian(
					({ app }) =>
						!!(app as unknown as SettingsHost).setting.activeTab?.containerEl.querySelector(
							".mica-theme-gallery",
						),
				),
			{ timeoutMsg: "Native Mica Settings did not render its theme controls" },
		);
		const owner = (await browser.getWindowHandles()).find((handle) => !existing.has(handle));
		if (owner) await browser.switchToWindow(owner);
		await browser.execute(() => document.querySelector(".mica-theme-gallery")!.scrollIntoView({ block: "center" }));
		await check();
	} finally {
		if ((await browser.getWindowHandle()) !== original) await browser.switchToWindow(original);
		await browser.executeObsidian(({ app }) => (app as unknown as SettingsHost).setting.close());
	}
}

function state() {
	return browser.executeObsidian(async ({ app, obsidian }) => {
		const block = document.querySelector<HTMLElement>('.mica-lp[data-mica-block-id="palette-main"]')!;
		const local = document.querySelector<HTMLElement>('.mica-lp[data-mica-block-id="palette-local"]')!;
		const nav = block.querySelector<HTMLElement>(".mica-tab-nav-outer")!;
		const body = getComputedStyle(document.body);
		const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
		if (!view?.file) throw new Error("Lost active note");
		const config = (
			app as unknown as {
				plugins: { getPlugin(id: string): { settings: { theme: string; accentColor: string } } };
			}
		).plugins.getPlugin("mica").settings;
		return {
			theme: config.theme,
			override: config.accentColor,
			dark: document.body.classList.contains("theme-dark"),
			host: [
				body.getPropertyValue("--background-primary"),
				body.getPropertyValue("--text-normal"),
				body.getPropertyValue("--interactive-accent"),
			],
			accent: getComputedStyle(block).getPropertyValue("--mica-accent").trim(),
			color: getComputedStyle(nav).backgroundColor,
			local: [
				getComputedStyle(local).getPropertyValue("--mica-accent").trim(),
				local.dataset.micaDensity,
				local.dataset.micaTabstyle,
				getComputedStyle(local).getPropertyValue("--mica-radius").trim(),
			],
			text: [await app.vault.read(view.file), view.getViewData()],
		};
	});
}

async function toggleMode() {
	const wasDark = (await state()).dark;
	await browser.executeObsidian(({ app }) =>
		(app as unknown as { commands: { executeCommandById(id: string): void } }).commands.executeCommandById(
			"theme:toggle-light-dark",
		),
	);
	await browser.waitUntil(async () => (await state()).dark !== wasDark);
}

// Interrupt just one real plugin write, leaving Settings and the entire UI
// intact. In particular the second click must cross the persistence boundary.
type TestSettings = {
	theme: string;
	hiddenSectionActions: string[];
	toolbarLayout: string[];
	customTools: { id: string }[];
};
type TestPlugin = {
	releaseTestWrite?: () => void;
	saveData(data: unknown): Promise<void>;
	loadData(): Promise<TestSettings | null>;
	settings: TestSettings;
};
type TestApp = { plugins: { getPlugin(id: string): TestPlugin } };
async function rejectNextWrite() {
	await browser.executeObsidian(({ app }) => {
		const plugin = (app as unknown as TestApp).plugins.getPlugin("mica");
		const original = plugin.saveData;
		plugin.saveData = async () => {
			plugin.saveData = original;
			throw new Error("Test write failed");
		};
	});
}
async function preferences() {
	return browser.executeObsidian(async ({ app }) => {
		const plugin = (app as unknown as TestApp).plugins.getPlugin("mica");
		const saved = await plugin.loadData();
		return {
			theme: plugin.settings.theme,
			hidden: plugin.settings.hiddenSectionActions,
			savedTheme: saved?.theme,
			savedHidden: saved?.hiddenSectionActions,
		};
	});
}
describe("Mica appearance", function () {
	it("previews each palette in native Settings and switches without rewriting the note or host", async function () {
		const source = fixture();
		await seedAndOpenNote("Palettes.md", source, { mode: "live", overwriteExisting: true });
		await $('.mica-lp[data-mica-block-id="palette-local"] .mica-tab-btn').waitForExist();
		const initial = await state();
		expect(initial.theme).toBe("default");
		expect(initial.accent).toBe(initial.host[2].trim());
		expect(initial.local).toEqual(["#ab3456", "compact", "pill", "8px"]);
		await withGallery(async () => {
			const previews = await browser.execute(() =>
				Array.from(document.querySelectorAll<HTMLElement>(".mica-theme-card")).map((element) => {
					const mini = element.querySelector<HTMLElement>(".mica-theme-mini")!;
					const sample = mini.querySelector<HTMLElement>(".is-active")!;
					return {
						color: getComputedStyle(sample).backgroundColor,
						width: mini.getBoundingClientRect().width,
					};
				}),
			);
			expect(previews.every((preview) => preview.width >= 56)).toBe(true);
			expect(new Set(previews.map((p) => p.color)).size).toBeGreaterThan(8);
		});
		for (const id of ["graphite", "paper", "default"]) {
			await withGallery(async () => {
				await card(id).click();
				await browser.waitUntil(async () => (await card(id).getAttribute("aria-pressed")) === "true");
				expect(await card(id).isFocused()).toBe(true);
				expect(
					await browser.execute(
						() => document.querySelectorAll('.mica-theme-card[aria-pressed="true"]').length,
					),
				).toBe(1);
			});
			const selected = await state();
			expect(selected.theme).toBe(id);
			expect(selected.override).toBe("");
			expect(selected.host).toEqual(initial.host);
			expect(selected.local).toEqual(initial.local);
			expect(selected.text).toEqual([source, source]);
			if (id === "default") {
				expect(selected.color).toBe(initial.color);
				expect(selected.accent).toBe(initial.accent);
			} else {
				expect(selected.color).not.toBe(initial.color);
				await toggleMode();
				const other = await state();
				expect(other.theme).toBe(id);
				expect(other.accent).not.toBe(selected.accent);
				expect(other.color).not.toBe(selected.color);
				expect(other.local).toEqual(initial.local);
				await toggleMode();
			}
		}
	});
	it("keeps a manual accent through palette changes until the user resets it", async function () {
		const source = fixture();
		await seedAndOpenNote("Accent.md", source, { mode: "live", overwriteExisting: true });
		await $('.mica-lp[data-mica-block-id="palette-local"] .mica-tab-btn').waitForExist();
		await withGallery(async () => {
			await browser.execute(() => {
				const input = Array.from(document.querySelectorAll<HTMLElement>(".setting-item"))
					.find((item) => item.querySelector(".setting-item-name")?.textContent?.trim() === "Accent color")
					?.querySelector<HTMLInputElement>('input[type="color"]');
				if (!input) throw new Error("No accent control");
				input.value = "#da621a";
				input.dispatchEvent(new Event("input", { bubbles: true }));
				input.dispatchEvent(new Event("change", { bubbles: true }));
			});
			await card("paper").click();
			await browser.waitUntil(async () => (await card("paper").getAttribute("aria-pressed")) === "true");
		});
		expect((await state()).override).toBe("#da621a");
		expect((await state()).accent).toBe("#da621a");
		await withGallery(async () => {
			await $('[aria-label="Follow the theme\'s accent"]').click();
			await card("default").click();
			await browser.waitUntil(async () => (await card("default").getAttribute("aria-pressed")) === "true");
		});
		const restored = await state();
		expect(restored.override).toBe("");
		expect(restored.accent).toBe(restored.host[2].trim());
		expect(restored.text).toEqual([source, source]);
	});

	it("keeps action selection focused and supports moving a row with a double click", async function () {
		const editor = ".mica-section-action-editor";
		const current = editor + " .mica-ribbon-pane:last-child .mica-ribbon-item";
		const hidden = editor + " .mica-ribbon-pane:first-child .mica-ribbon-item";
		await withGallery(async () => {
			await browser.execute((q) => {
				document.querySelector<HTMLElement>(q)!.scrollIntoView({ block: "center" });
				document.querySelector<HTMLElement>(q)!.focus();
			}, current);
			const name = await $(current).getText();
			await browser.keys("Enter");
			expect(await $(current).isFocused()).toBe(true);
			expect(await $(current).getAttribute("aria-pressed")).toBe("true");
			await $(current).doubleClick();
			await $(hidden).waitForExist();
			expect(await $(hidden).getText()).toBe(name);
		});
		await withGallery(async () => {
			expect(await $(hidden).isExisting()).toBe(true);
			await $(hidden).click();
			await $(editor + ' button[aria-label="Show selected action"]').click();
			await $(hidden).waitForExist({ reverse: true });
		});
	});

	it("restores the selected palette after a rejected write and accepts the same choice again", async function () {
		await rejectNextWrite();
		await withGallery(async () => {
			await card("graphite").click();
			await browser.waitUntil(async () => (await card("default").getAttribute("aria-pressed")) === "true", {
				timeout: 2000,
				timeoutMsg: "A rejected theme still appears selected",
			});
			await card("graphite").click();
		});
		await browser.waitUntil(async () => (await preferences()).savedTheme === "graphite", {
			timeout: 2500,
			timeoutMsg: "Retrying the same choice must persist it",
		});
		expect((await preferences()).theme).toBe("graphite");
		await withGallery(async () => {
			await card("default").click();
		});
	});
	it("restores an action after a rejected write and can retry the move", async function () {
		const editor = ".mica-section-action-editor";
		const current = editor + " .mica-ribbon-pane:last-child .mica-ribbon-item";
		const hidden = editor + " .mica-ribbon-pane:first-child .mica-ribbon-item";
		await rejectNextWrite();
		await withGallery(async () => {
			await browser.execute((q) => {
				document.querySelector<HTMLElement>(q)!.scrollIntoView({ block: "center" });
			}, current);
			const name = await $(current).getText();
			await $(current).doubleClick();
			await $(hidden).waitForExist({
				reverse: true,
				timeout: 2000,
				timeoutMsg: "A rejected move still appears saved",
			});
			expect(await $(current).getText()).toBe(name);
			await $(current).doubleClick();
			await $(hidden).waitForExist();
			expect(await $(hidden).getText()).toBe(name);
		});
		await browser.waitUntil(async () => (await preferences()).savedHidden?.length === 1, {
			timeout: 2500,
			timeoutMsg: "Retried action move was not saved",
		});
		const after = await preferences();
		expect(after.hidden).toEqual(after.savedHidden);
		await withGallery(async () => {
			await $(hidden).click();
			await $(editor + ' button[aria-label="Show selected action"]').click();
		});
	});

	it("keeps a newly created button placed and a deleted button removed across overlapping toolbar saves", async function () {
		const toolbar = ".mica-toolbar-action-editor";
		const expected = "custom:queued-insert";
		const main = await browser.getWindowHandle();
		const read = () =>
			browser.executeObsidian(async ({ app }) => {
				const plugin = (app as unknown as TestApp).plugins.getPlugin("mica");
				const saved = await plugin.loadData();
				return {
					layout: plugin.settings.toolbarLayout,
					tools: plugin.settings.customTools.map((tool) => tool.id),
					savedLayout: saved?.toolbarLayout,
					savedTools: saved?.customTools.map((tool) => tool.id),
				};
			});
		const original = await read();
		const release = async () => {
			if ((await browser.getWindowHandle()) !== main) await browser.switchToWindow(main);
			await browser.executeObsidian(({ app }) => {
				const plugin = (app as unknown as TestApp).plugins.getPlugin("mica");
				plugin.releaseTestWrite?.();
				delete plugin.releaseTestWrite;
			});
		};
		// Hold an actual successful write just before the caller sees it
		// finish. Exercise both orderings without racing a clock.
		const holdWrite = () =>
			browser.executeObsidian(({ app }) => {
				const plugin = (app as unknown as TestApp).plugins.getPlugin("mica");
				const save = plugin.saveData;
				const gate = new Promise<void>((resolve) => {
					plugin.releaseTestWrite = () => {
						plugin.saveData = save;
						resolve();
					};
				});
				plugin.saveData = async (data) => {
					plugin.saveData = save;
					await save.call(plugin, data);
					await gate;
				};
			});
		const removeButton = (required = true) =>
			browser.execute((expectRow) => {
				const row = Array.from(document.querySelectorAll(".setting-item-name")).find(
					(el) => el.textContent === "Queued insert",
				);
				const remove = row?.closest(".setting-item")?.querySelector<HTMLElement>('[aria-label="Delete"]');
				if (!remove && expectRow) throw Error("Custom button delete control missing");
				remove?.click();
			}, required);
		await holdWrite();
		try {
			await withGallery(async () => {
				const settings = await browser.getWindowHandle();
				await $(toolbar + " .mica-ribbon-pane:first-child .mica-ribbon-item").click();
				const add = $(toolbar + ' button[aria-label="Add selected"]');
				await add.click();
				await add.click();
				await $("button=New custom button…").click();
				const dialog = '.modal:has(textarea[placeholder*="{selection}"])';
				if (!(await $(dialog).isExisting()) && settings !== main) await browser.switchToWindow(main);
				await $(dialog + " input[type=text]").setValue("Queued insert");
				await $(dialog + " textarea.mica-settings-wide").setValue("markdown");
				await $(dialog + " button.mod-cta").click();
				await release();
				if (settings !== main) await browser.switchToWindow(settings);
				await browser.waitUntil(async () => !(await $(dialog).isExisting()), {
					timeoutMsg: "Custom button did not finish saving",
				});
			});
			const layout = [...original.layout, "|", "|", expected];
			await browser.waitUntil(async () => (await read()).savedTools?.includes("queued-insert") === true);
			const actual = await read();
			expect(actual.tools).toEqual([...original.tools, "queued-insert"]);
			expect(actual.savedTools).toEqual(actual.tools);
			expect(actual.layout).toEqual(layout);
			expect(actual.savedLayout).toEqual(layout);

			// A failed delete must roll the definition and placement back
			// together. Retry with an edit made from the still-visible list.
			await rejectNextWrite();
			await withGallery(removeButton);
			expect(await read()).toEqual(actual);
			await holdWrite();
			await withGallery(async () => {
				await removeButton();
				await $(toolbar + " .mica-ribbon-pane:first-child .mica-ribbon-item").click();
				await $(toolbar + ' button[aria-label="Add selected"]').click();
				await release();
			});
			const finalLayout = [...original.layout, "|", "|", "|"];
			await browser.waitUntil(
				async () => {
					const result = await read();
					return (
						result.savedLayout?.length === finalLayout.length &&
						!result.savedTools?.includes("queued-insert")
					);
				},
				{ timeoutMsg: "Saving the toolbar after removal lost the pending action" },
			);
			expect(await read()).toEqual({
				layout: finalLayout,
				savedLayout: finalLayout,
				tools: original.tools,
				savedTools: original.tools,
			});
		} finally {
			await release();
			await withGallery(async () => {
				await removeButton(false);
				await $(toolbar + ' button[aria-label="Reset to the default layout"]').click();
			});
		}
	});
	it("moves dock controls and only repeats separators in the editor toolbar", async function () {
		const dock = ".mica-dock-action-editor";
		const toolbar = ".mica-toolbar-action-editor";
		const shown = " .mica-ribbon-pane:last-child .mica-ribbon-item";
		const available = " .mica-ribbon-pane:first-child .mica-ribbon-item";
		const labels = (selector: string) =>
			browser.execute(
				(q) => Array.from(document.querySelectorAll(q), (row) => row.textContent),
				selector + shown,
			);
		const action = (selector: string, label: string) => $(selector + ' button[aria-label="' + label + '"]');
		await withGallery(async () => {
			const initial = await labels(dock);
			await $(dock + shown).click();
			expect(await action(dock, "Move selected control up").isEnabled()).toBe(false);
			await action(dock, "Move selected control down").click();
			expect((await labels(dock)).slice(0, 2)).toEqual([initial[1], initial[0]]);
			await action(dock, "Reset dock controls").click();
			expect(await labels(dock)).toEqual(initial);

			const original = await labels(toolbar);
			await action(toolbar, "Empty the toolbar").click();
			expect(await labels(toolbar)).toEqual([]);
			await $(toolbar + available + ":nth-child(2)").click();
			await action(toolbar, "Add selected").click();
			expect(await action(toolbar, "Add selected").isEnabled()).toBe(false);
			await $(toolbar + available).click();
			await action(toolbar, "Add selected").click();
			await action(toolbar, "Add selected").click();
			expect(await labels(toolbar)).toEqual([original[0], "Separator", "Separator"]);
			await action(toolbar, "Reset to the default layout").click();
			expect(await labels(toolbar)).toEqual(original);
		});
	});
});
