import { $, browser, expect } from "@wdio/globals";
import { obsidianPage } from "wdio-obsidian-service";
import { seedAndOpenNote, withMicaSettingsWindow } from "../helpers";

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

const card = (id: string) => $(".mica-theme-gallery .mica-theme-card.mica-theme-" + id);

async function withGallery(check: () => Promise<void>): Promise<void> {
	await withMicaSettingsWindow(".mica-theme-gallery", async () => {
		await browser.execute(() => document.querySelector(".mica-theme-gallery")!.scrollIntoView({ block: "center" }));
		await check();
	});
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
	density: "comfortable" | "compact";
	hiddenSectionActions: string[];
	toolbarLayout: string[];
	customTools: { id: string }[];
};
type TestPlugin = {
	releaseTestWrite?: () => void;
	saveData(data: unknown): Promise<void>;
	loadData(): Promise<TestSettings | null>;
	applyStyleVars(): void;
	settings: TestSettings;
};
type TestApp = {
	plugins: { getPlugin(id: string): TestPlugin };
	setting: { activeTab: { containerEl: HTMLElement } };
	settingsTestGate?: { started: boolean; release(): void };
	testRetiredSettings?: { afterUnload: boolean; lateEffects: number; oldChoice: HTMLButtonElement };
	testProjectionWrites?: { count: number; restore: () => void };
};

/** Hold the first actual persistence request before it can change disk. An
 * implementation that starts a second write early will still reach disk. */
async function holdSettingsWrite(reject = false) {
	await browser.executeObsidian(({ app }, fail) => {
		const host = app as unknown as TestApp;
		const plugin = host.plugins.getPlugin("mica");
		const save = plugin.saveData;
		let finish!: () => void;
		const gate = new Promise<void>((resolve) => {
			finish = resolve;
		});
		const state = {
			started: false,
			release: () => {
				plugin.saveData = save;
				finish();
			},
		};
		host.settingsTestGate = state;
		plugin.saveData = async (data) => {
			if (state.started) return save.call(plugin, data);
			state.started = true;
			await gate;
			if (fail) throw new Error("Test write failed");
			await save.call(plugin, data);
		};
	}, reject);
}

async function inSettingsTestMain<T>(main: string | undefined, run: () => Promise<T>): Promise<T> {
	const owner = await browser.getWindowHandle();
	if (!main || owner === main) return run();
	await browser.switchToWindow(main);
	try {
		return await run();
	} finally {
		await browser.switchToWindow(owner);
	}
}

async function releaseSettingsWrite(main?: string) {
	await inSettingsTestMain(main, () =>
		browser.executeObsidian(({ app }) => {
			const host = app as unknown as TestApp;
			host.settingsTestGate?.release();
			delete host.settingsTestGate;
		}),
	);
}

async function chooseDensity(main: string, density: TestSettings["density"]) {
	await inSettingsTestMain(main, () =>
		browser.executeObsidian(({ app }, target) => {
			const tab = (app as unknown as TestApp).setting.activeTab.containerEl;
			const label = Array.from(tab.querySelectorAll(".setting-item-name")).find(
				(el) => el.textContent === "Density",
			);
			const select = label?.closest(".setting-item")?.querySelector("select");
			if (!select || select.value === target) throw new Error("Expected a different native Density choice");
			select.value = target;
			select.dispatchEvent(new select.ownerDocument.defaultView!.Event("change", { bubbles: true }));
		}, density),
	);
}

async function waitForHeldSettingsWrite(main?: string) {
	await inSettingsTestMain(main, () =>
		browser.waitUntil(
			() => browser.executeObsidian(({ app }) => (app as unknown as TestApp).settingsTestGate?.started === true),
			{ timeoutMsg: "The first preference did not enter the real save boundary" },
		),
	);
}

async function reloadMica() {
	await obsidianPage.disablePlugin("mica");
	await obsidianPage.enablePlugin("mica");
	await browser.waitUntil(() => browser.executeObsidian(() => Boolean(window.mica)));
}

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
			density: plugin.settings.density,
			toolbar: plugin.settings.toolbarLayout,
			savedDensity: saved?.density,
			savedToolbar: saved?.toolbarLayout,
			hidden: plugin.settings.hiddenSectionActions,
			savedTheme: saved?.theme,
			savedHidden: saved?.hiddenSectionActions,
		};
	});
}
describe("Mica appearance", function () {
	it("removes an existing separator as the first edit after loading", async function () {
		const editor = ".mica-toolbar-action-editor";
		const chosen = editor + ' [aria-label="Your toolbar (in order)"]';
		const labels = () =>
			browser.execute(
				(q) => [...document.querySelectorAll(q + " .mica-ribbon-item")].map((item) => item.textContent?.trim()),
				chosen,
			);
		await reloadMica();
		const original = (await preferences()).toolbar;
		const separator = original.indexOf("|");
		expect(separator).toBeGreaterThan(0);
		const expected = original.filter((_, index) => index !== separator);
		try {
			await withGallery(async () => {
				const initial = await labels();
				expect(initial[separator]).toBe("Separator");
				await $(chosen).$("button=Separator").click();
				await $(editor + ' button[aria-label="Remove selected"]').click();
				expect(await labels()).toEqual(initial.filter((_, index) => index !== separator));
			});
			await browser.waitUntil(async () => (await preferences()).savedToolbar?.length === expected.length, {
				timeoutMsg: "The fresh toolbar did not persist the selected separator removal",
			});
			expect((await preferences()).savedToolbar).toEqual(expected);
			await reloadMica();
			expect((await preferences()).toolbar).toEqual(expected);
		} finally {
			await withGallery(async () => {
				await $(editor + ' button[aria-label="Reset to the default layout"]').click();
			});
			await browser.waitUntil(async () => (await preferences()).savedToolbar?.length === original.length);
			expect((await preferences()).savedToolbar).toEqual(original);
		}
	});

	it("does not persist rejected Paper through an independent Density write", async function () {
		const main = await browser.getWindowHandle();
		const initial = await preferences();
		const next = initial.density === "comfortable" ? "compact" : "comfortable";
		await holdSettingsWrite(true);
		try {
			await withGallery(async () => {
				await card("paper").click();
				await chooseDensity(main, next);
			});
			await waitForHeldSettingsWrite();
			expect((await preferences()).density).toBe(next);
		} finally {
			await releaseSettingsWrite();
		}
		await browser.waitUntil(async () => (await preferences()).savedDensity === next);
		await reloadMica();
		const result = await preferences();
		expect(result.theme).toBe(initial.theme);
		expect(result.savedTheme).toBe(initial.theme);
		expect(result.density).toBe(next);
		await withGallery(() => chooseDensity(main, initial.density));
		await browser.waitUntil(async () => (await preferences()).savedDensity === initial.density);
	});

	it("drains actual replaced instances and fences their still-queued Settings effects", async function () {
		const main = await browser.getWindowHandle();
		const initial = await preferences();
		const next = initial.density === "comfortable" ? "compact" : "comfortable";
		await holdSettingsWrite();
		try {
			await withGallery(async () => {
				await card("graphite").click();
				await waitForHeldSettingsWrite(main);
				await card("paper").click();
				await chooseDensity(main, next);
				await inSettingsTestMain(main, () =>
					browser.executeObsidian(({ app }) => {
						const host = app as unknown as TestApp;
						const plugin = host.plugins.getPlugin("mica");
						const oldChoice = host.setting.activeTab.containerEl.querySelector<HTMLButtonElement>(
							".mica-theme-card.mica-theme-slate",
						);
						if (!oldChoice) throw new Error("Missing real Settings control");
						const state = { afterUnload: false, lateEffects: 0, oldChoice };
						host.testRetiredSettings = state;
						const applyStyle = plugin.applyStyleVars;
						plugin.applyStyleVars = () => {
							if (state.afterUnload) state.lateEffects += 1;
							applyStyle.call(plugin);
						};
					}),
				);
			});
			const pending = await preferences();
			expect(pending.density).toBe(next);
			expect(pending.savedDensity).toBe(initial.savedDensity);
			expect(pending.savedTheme).toBe(initial.savedTheme);
			await obsidianPage.disablePlugin("mica");
			await browser.executeObsidian(({ app }) => {
				const state = (app as unknown as TestApp).testRetiredSettings!;
				state.afterUnload = true;
				// An onClick already held by the retired host window can still
				// arrive. Use the actual Settings button, not a plugin-method stub.
				state.oldChoice.click();
			});
			await obsidianPage.enablePlugin("mica");
			expect(await browser.executeObsidian(() => Boolean(window.mica))).toBe(false);
		} finally {
			await releaseSettingsWrite();
		}
		await browser.waitUntil(() => browser.executeObsidian(() => Boolean(window.mica)));
		expect(
			await browser.executeObsidian(({ app }) => {
				const host = app as unknown as TestApp;
				const count = host.testRetiredSettings?.lateEffects;
				delete host.testRetiredSettings;
				return count;
			}),
		).toBe(0);
		const restarted = await preferences();
		expect(restarted.theme).toBe("paper");
		expect(restarted.savedTheme).toBe("paper");
		expect(restarted.density).toBe(next);
		expect(restarted.savedDensity).toBe(next);
		await withGallery(async () => {
			await card(initial.theme).click();
			await chooseDensity(main, initial.density);
		});
		await browser.waitUntil(async () => {
			const saved = await preferences();
			return saved.savedTheme === initial.theme && saved.savedDensity === initial.density;
		});
	});

	it("keeps one separator when the first of two Add clicks fails", async function () {
		const editor = ".mica-toolbar-action-editor";
		const main = await browser.getWindowHandle();
		const original = (await preferences()).toolbar;
		const expected = [...original, "|"];
		const visibleSeparators = () =>
			browser.execute(
				(q) =>
					Array.from(document.querySelectorAll(q + " .mica-ribbon-pane:last-child .mica-ribbon-item")).filter(
						(row) => row.textContent?.trim() === "Separator",
					).length,
				editor,
			);
		await holdSettingsWrite(true);
		try {
			await withGallery(async () => {
				await $(editor + " .mica-ribbon-pane:first-child .mica-ribbon-item").click();
				const add = $(editor + ' button[aria-label="Add selected"]');
				await add.click();
				await waitForHeldSettingsWrite(main);
				await add.click();
				expect(await visibleSeparators()).toBe(expected.filter((id) => id === "|").length + 1);
				await releaseSettingsWrite(main);
				await browser.waitUntil(
					async () => (await visibleSeparators()) === expected.filter((id) => id === "|").length,
					{ timeoutMsg: "The still-mounted toolbar composer kept the rejected separator" },
				);
			});
			await browser.waitUntil(async () => (await preferences()).savedToolbar?.length === expected.length, {
				timeoutMsg: "The accepted Add must not include the rejected separator",
			});
			expect((await preferences()).savedToolbar).toEqual(expected);
			await reloadMica();
			expect((await preferences()).toolbar).toEqual(expected);
		} finally {
			await releaseSettingsWrite();
			await withGallery(async () => {
				await $(editor + ' button[aria-label="Reset to the default layout"]').click();
			});
		}
	});
	it("does not redirect removal of a rejected separator to any accepted separator", async function () {
		const editor = ".mica-toolbar-action-editor";
		const main = await browser.getWindowHandle();
		const original = (await preferences()).toolbar;
		expect(original.filter((id) => id === "|").length).toBeGreaterThan(1);
		await holdSettingsWrite(true);
		try {
			await withGallery(async () => {
				await $(editor + " .mica-ribbon-pane:first-child .mica-ribbon-item").click();
				await $(editor + ' button[aria-label="Add selected"]').click();
				await waitForHeldSettingsWrite(main);
				const last = $(editor + " .mica-ribbon-pane:last-child .mica-ribbon-item:last-child");
				expect(await last.getText()).toBe("Separator");
				await last.click();
				await $(editor + ' button[aria-label="Remove selected"]').click();
				await releaseSettingsWrite(main);
			});
			await reloadMica();
			expect((await preferences()).toolbar).toEqual(original);
			expect((await preferences()).savedToolbar).toEqual(original);
		} finally {
			await releaseSettingsWrite();
		}
	});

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
			const initialDensity = (await preferences()).density;
			const otherDensity = initialDensity === "comfortable" ? "compact" : "comfortable";
			await holdSettingsWrite(true);
			try {
				await withGallery(async () => {
					await removeButton();
					await chooseDensity(main, otherDensity);
				});
				await waitForHeldSettingsWrite();
			} finally {
				await releaseSettingsWrite();
			}
			await browser.waitUntil(async () => (await preferences()).savedDensity === otherDensity);
			await reloadMica();
			expect(await read()).toEqual(actual);
			await withGallery(() => chooseDensity(main, initialDensity));
			await browser.waitUntil(async () => (await preferences()).savedDensity === initialDensity);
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

async function mountedDensity() {
	await browser.execute(() => {
		const name = [...document.querySelectorAll(".setting-item-name")].find(
			(item) => item.textContent === "Density",
		);
		const control = name?.closest(".setting-item")?.querySelector("select");
		if (!control) throw new Error("No native Density select in the Mica Settings window");
		control.dataset.micaDensityProbe = "selected";
	});
	return $('select[data-mica-density-probe="selected"]');
}

describe("Mica mounted rollback diagnostics", function () {
	it("restores the mounted Density label on rejection, then permits the same choice", async function () {
		const main = await browser.getWindowHandle();
		const initial = await preferences();
		const target = initial.density === "comfortable" ? "compact" : "comfortable";
		await browser.executeObsidian(({ app }) => {
			const host = app as unknown as TestApp;
			const plugin = host.plugins.getPlugin("mica");
			const save = plugin.saveData;
			const probe = { count: 0, restore: () => (plugin.saveData = save) };
			host.testProjectionWrites = probe;
			plugin.saveData = (data) => {
				probe.count += 1;
				return save.call(plugin, data);
			};
		});
		await holdSettingsWrite(true);
		try {
			await withGallery(async () => {
				await browser.execute(() => {
					const name = [...document.querySelectorAll(".setting-item-name")].find(
						(item) => item.textContent === "Storage folder",
					);
					const draft = name?.closest(".setting-item")?.querySelector("input");
					if (!draft) throw new Error("No Storage draft control");
					draft.dataset.micaDraftProbe = "active";
				});
				const draft = $('input[data-mica-draft-probe="active"]');
				await draft.setValue("unsubmitted-storage-draft");
				const control = await mountedDensity();
				expect(await control.getValue()).toBe(initial.density);
				await control.selectByAttribute("value", target);
				await waitForHeldSettingsWrite(main);
				expect(await control.getValue()).toBe(target);
				expect((await inSettingsTestMain(main, preferences)).density).toBe(target);
				await browser.execute(() => document.querySelector<HTMLElement>("[data-mica-density-probe]")!.focus());
				await releaseSettingsWrite(main);
				await inSettingsTestMain(main, () =>
					browser.waitUntil(async () => (await preferences()).density === initial.density),
				);
				expect((await inSettingsTestMain(main, preferences)).savedDensity).toBe(initial.savedDensity);
				expect(await control.getValue()).toBe(initial.density);
				expect(await draft.getValue()).toBe("unsubmitted-storage-draft");
				expect(await control.isFocused()).toBe(true);
				const writes = () =>
					inSettingsTestMain(main, () =>
						browser.executeObsidian(({ app }) => (app as unknown as TestApp).testProjectionWrites!.count),
					);
				expect(await writes()).toBe(0);
				await control.selectByAttribute("value", target);
				await inSettingsTestMain(main, () =>
					browser.waitUntil(async () => (await preferences()).savedDensity === target),
				);
				expect(await control.getValue()).toBe(target);
				expect(await writes()).toBe(1);
				await control.selectByAttribute("value", initial.density);
				await inSettingsTestMain(main, () =>
					browser.waitUntil(async () => (await preferences()).savedDensity === initial.density),
				);
			});
		} finally {
			await releaseSettingsWrite();
			await browser.executeObsidian(({ app }) => {
				const host = app as unknown as TestApp;
				host.testProjectionWrites?.restore();
				delete host.testProjectionWrites;
			});
		}
	});

	it("reconciles a newly mounted gallery when its pending Paper selection is rejected", async function () {
		const main = await browser.getWindowHandle();
		const initial = await preferences();
		const target = initial.theme === "paper" ? "graphite" : "paper";
		await holdSettingsWrite(true);
		try {
			await withGallery(async () => {
				await browser.execute(() => {
					document.querySelector<HTMLElement>(".mica-theme-gallery")!.dataset.micaGalleryProbe = "retired";
				});
				await card(target).click();
				await waitForHeldSettingsWrite(main);
			});
			await withGallery(async () => {
				if (
					await browser.execute(() => Boolean(document.querySelector('[data-mica-gallery-probe="retired"]')))
				) {
					await inSettingsTestMain(main, () =>
						browser.executeObsidian(({ app }) => {
							(
								app as unknown as { setting: { activeTab: { update(): void } } }
							).setting.activeTab.update();
						}),
					);
				}
				await browser.waitUntil(
					() =>
						browser.execute(
							() =>
								Boolean(document.querySelector(".mica-theme-gallery")) &&
								!document.querySelector('.mica-theme-gallery[data-mica-gallery-probe="retired"]'),
						),
					{ timeoutMsg: "Obsidian did not mount a fresh Settings gallery" },
				);
				expect(await card(target).getAttribute("aria-pressed")).toBe("true");
				await releaseSettingsWrite(main);
				await inSettingsTestMain(main, () =>
					browser.waitUntil(async () => (await preferences()).theme === initial.theme),
				);
				expect((await inSettingsTestMain(main, preferences)).savedTheme).toBe(initial.savedTheme);
				expect(await card(initial.theme).getAttribute("aria-pressed")).toBe("true");
			});
		} finally {
			await releaseSettingsWrite();
		}
	});

	it("keeps the actual mounted Density selection after the write is accepted", async function () {
		const main = await browser.getWindowHandle();
		const initial = await preferences();
		const target = initial.density === "comfortable" ? "compact" : "comfortable";
		await holdSettingsWrite();
		try {
			await withGallery(async () => {
				const control = await mountedDensity();
				await control.selectByAttribute("value", target);
				await waitForHeldSettingsWrite(main);
				expect(await control.getValue()).toBe(target);
				await releaseSettingsWrite(main);
				await inSettingsTestMain(main, () =>
					browser.waitUntil(async () => (await preferences()).savedDensity === target),
				);
				expect(await control.getValue()).toBe(target);
				await control.selectByAttribute("value", initial.density);
				await inSettingsTestMain(main, () =>
					browser.waitUntil(async () => (await preferences()).savedDensity === initial.density),
				);
			});
		} finally {
			await releaseSettingsWrite();
		}
	});
});
describe("Mica remounted composer rollback diagnostic", function () {
	it("reconciles a freshly mounted composer after its pending separator is rejected", async function () {
		const main = await browser.getWindowHandle();
		const editor = ".mica-toolbar-action-editor";
		const initial = await preferences();
		const count = initial.toolbar.filter((id) => id === "|").length;
		const visible = () =>
			browser.execute(
				(selector) =>
					Array.from(
						document.querySelectorAll(selector + " .mica-ribbon-pane:last-child .mica-ribbon-item"),
					).filter((row) => row.textContent?.trim() === "Separator").length,
				editor,
			);
		await holdSettingsWrite(true);
		try {
			await withGallery(async () => {
				await browser.execute((selector) => {
					document.querySelector<HTMLElement>(selector)!.dataset.micaComposerProbe = "retired";
				}, editor);
				await $(editor + " .mica-ribbon-pane:first-child .mica-ribbon-item").click();
				await $(editor + ' button[aria-label="Add selected"]').click();
				await waitForHeldSettingsWrite(main);
				expect(await visible()).toBe(count + 1);
			});
			await withGallery(async () => {
				if (
					await browser.execute(() => Boolean(document.querySelector('[data-mica-composer-probe="retired"]')))
				) {
					await inSettingsTestMain(main, () =>
						browser.executeObsidian(({ app }) => {
							(
								app as unknown as { setting: { activeTab: { update(): void } } }
							).setting.activeTab.update();
						}),
					);
				}
				await browser.waitUntil(
					() =>
						browser.execute(
							(selector) =>
								Boolean(document.querySelector(selector)) &&
								!document.querySelector('[data-mica-composer-probe="retired"]'),
							editor,
						),
					{ timeoutMsg: "Obsidian did not mount a fresh toolbar composer" },
				);
				expect(await visible()).toBe(count + 1);
				await releaseSettingsWrite(main);
				await inSettingsTestMain(main, () =>
					browser.waitUntil(async () => (await preferences()).toolbar.length === initial.toolbar.length),
				);
				const rollback = await inSettingsTestMain(main, preferences);
				expect(rollback.toolbar).toEqual(initial.toolbar);
				expect(rollback.savedToolbar).toEqual(initial.savedToolbar);
				expect(await visible()).toBe(count);
			});
		} finally {
			await releaseSettingsWrite();
		}
	});
});
