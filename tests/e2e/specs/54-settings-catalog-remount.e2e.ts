import { $, browser, expect } from "@wdio/globals";
import { seedAndOpenNote, withMicaSettingsWindow } from "../helpers";

type CatalogTestHost = {
	plugins: {
		getPlugin(id: string): {
			settings: { customTools: { id: string }[]; toolbarLayout: string[] };
			loadData(): Promise<{ customTools: { id: string }[]; toolbarLayout: string[] } | null>;
			saveData(data: unknown): Promise<void>;
		};
	};
	catalogTestGate?: { started: boolean; writes: number; release(): void; close(): void };
};

async function holdCatalogWrite(reject: boolean): Promise<void> {
	await browser.executeObsidian(({ app }, fail) => {
		const host = app as unknown as CatalogTestHost;
		const plugin = host.plugins.getPlugin("mica");
		const save = plugin.saveData;
		let finish!: () => void;
		const gate = new Promise<void>((resolve) => {
			finish = resolve;
		});
		const observeWrite = async (data: unknown) => {
			state.writes += 1;
			await save.call(plugin, data);
		};
		const state = {
			started: false,
			writes: 0,
			release: () => {
				plugin.saveData = observeWrite;
				finish();
			},
			close: () => {
				plugin.saveData = save;
				finish();
			},
		};
		host.catalogTestGate = state;
		plugin.saveData = async (data) => {
			if (state.started) return observeWrite(data);
			state.started = true;
			await gate;
			if (fail) throw new Error("Test write failed");
			await observeWrite(data);
		};
	}, reject);
}

async function onCatalogMain<T>(main: string, run: () => Promise<T>): Promise<T> {
	const previous = await browser.getWindowHandle();
	if (previous === main) return run();
	await browser.switchToWindow(main);
	try {
		return await run();
	} finally {
		await browser.switchToWindow(previous);
	}
}

async function waitForCatalogWrite(main: string): Promise<void> {
	await onCatalogMain(main, () =>
		browser.waitUntil(
			() =>
				browser.executeObsidian(
					({ app }) => (app as unknown as CatalogTestHost).catalogTestGate?.started === true,
				),
			{ timeoutMsg: "The real catalog Delete did not enter the save boundary" },
		),
	);
}

async function releaseCatalogWrite(main: string): Promise<void> {
	await onCatalogMain(main, () =>
		browser.executeObsidian(({ app }) => {
			const host = app as unknown as CatalogTestHost;
			host.catalogTestGate?.release();
		}),
	);
}

async function closeCatalogWrite(main: string): Promise<void> {
	await onCatalogMain(main, () =>
		browser.executeObsidian(({ app }) => {
			const host = app as unknown as CatalogTestHost;
			host.catalogTestGate?.close();
			delete host.catalogTestGate;
		}),
	);
}

describe("Mica mounted custom catalog rollback", function () {
	const editor = ".mica-toolbar-action-editor";
	const chosen = editor + ' [aria-label="Your toolbar (in order)"]';
	const available = editor + ' [aria-label="Available"]';
	const dialog = '.modal:has(textarea[placeholder*="{selection}"])';

	async function model() {
		return browser.executeObsidian(async ({ app }) => {
			const plugin = (app as unknown as CatalogTestHost).plugins.getPlugin("mica");
			const disk = await plugin.loadData();
			return {
				liveTools: plugin.settings.customTools.map(({ id }) => id),
				diskTools: disk?.customTools.map(({ id }) => id),
				liveLayout: plugin.settings.toolbarLayout,
				diskLayout: disk?.toolbarLayout,
			};
		});
	}

	async function view(name: string) {
		return browser.execute(
			(selectors, title) => {
				const root = document.querySelector<HTMLElement>(selectors.editor);
				const shown = root?.querySelector('[aria-label="Your toolbar (in order)"]');
				const available = root?.querySelector('[aria-label="Available"]');
				if (!root?.isConnected || !shown || !available) throw new Error("Live toolbar composer missing");
				const labels = (pane: Element) =>
					[...pane.querySelectorAll(".mica-ribbon-item")].map((row) => row.textContent?.trim());
				const catalogRow = [...document.querySelectorAll(".setting-item-name")].find(
					(row) => row.textContent === title,
				);
				return {
					oldMount: root.dataset.micaCatalogProbe === "retired",
					catalog: Boolean(catalogRow?.closest(".setting-item")?.querySelector('[aria-label="Delete"]')),
					availableCustom: labels(available).filter((label) => label === title).length,
					chosen: labels(shown),
				};
			},
			{ editor },
			name,
		);
	}

	async function addFromAvailable(title: string) {
		await $(available)
			.$("button=" + title)
			.click();
		await $(editor + ' button[aria-label="Add selected"]').click();
	}

	async function createTool(name: string, main: string, leaveWritePending = false) {
		const owner = await browser.getWindowHandle();
		await $("button=New custom button…").click();
		if (!(await $(dialog).isExisting()) && owner !== main) await browser.switchToWindow(main);
		try {
			await $(dialog).waitForDisplayed();
			await $(dialog + " input[type=text]").setValue(name);
			await $(dialog + " textarea.mica-settings-wide").setValue("Fixture insertion {cursor}");
			await $(dialog + " button.mod-cta").click();
			if (leaveWritePending) {
				await waitForCatalogWrite(main);
				await $(dialog).$("button=Cancel").click();
			}
			await $(dialog).waitForExist({ reverse: true });
		} finally {
			if ((await browser.getWindowHandle()) !== owner) await browser.switchToWindow(owner);
		}
	}

	async function deleteFromCatalog(name: string, required = true) {
		const found = await browser.execute((title) => {
			const row = [...document.querySelectorAll(".setting-item-name")].find((node) => node.textContent === title);
			const remove = row?.closest(".setting-item")?.querySelector<HTMLElement>('[aria-label="Delete"]');
			if (!remove) return false;
			remove.dataset.micaCatalogDelete = "yes";
			return true;
		}, name);
		if (!found && required) throw new Error("The existing custom catalog Delete button is missing");
		if (found) await $('[data-mica-catalog-delete="yes"]').click();
	}

	const cases = [
		{
			slug: "accept",
			reject: false,
			append: true,
			title: "accepts deletion and a queued append in a replacement settings view",
		},
		{
			slug: "restore",
			reject: true,
			append: false,
			title: "restores the catalog and chosen placement in a replacement settings view",
		},
		{
			slug: "queued-append",
			reject: true,
			append: true,
			title: "keeps the existing custom slot when a replacement composer appends before rejection",
		},
	] as const;

	for (const test of cases) {
		it(test.title, async function () {
			const main = await browser.getWindowHandle();
			const name = "Catalog fixture " + test.slug;
			const id = "catalog-fixture-" + test.slug;
			const custom = "custom:" + id;
			const blockId = "catalog-probe-" + test.slug;
			const note = "Catalog Probe " + test.slug + ".md";
			const root = '.mica-lp[data-mica-block-id="' + blockId + '"]';
			const start = ["bold", custom, "italic"];
			const initial = await model();
			const runtime = () =>
				browser.execute((q) => {
					const mount = document.querySelector<HTMLElement>(q + " .mica-toolbar-mount");
					const toolbar = mount?.querySelector(".mica-toolbar");
					return {
						sameMount: mount?.dataset.micaCatalogRuntime === "original",
						items: [...(toolbar?.children ?? [])]
							.filter((node) => !node.classList.contains("mica-toolbar-more"))
							.map((node) =>
								node.classList.contains("mica-tool-sep") ? "|" : node.getAttribute("aria-label"),
							),
					};
				}, root);

			try {
				await withMicaSettingsWindow(editor, async () => {
					await $(editor + ' button[aria-label="Empty the toolbar"]').click();
					await addFromAvailable("Bold");
					await createTool(name, main);
					await $(chosen)
						.$("button=" + name)
						.waitForExist();
					await addFromAvailable("Italic");
				});
				await browser.waitUntil(
					async () => JSON.stringify((await model()).diskLayout) === JSON.stringify(start),
					{
						timeoutMsg: "The real composer did not save the exact [Bold, custom, Italic] setup",
					},
				);
				const before = await model();
				expect(before.liveTools).toEqual([...initial.liveTools, id]);
				expect(before.diskTools).toEqual(before.liveTools);
				expect(before.liveLayout).toEqual(start);

				await seedAndOpenNote(
					note,
					'---\nmica-id: "' +
						crypto.randomUUID() +
						'"\n---\n\n' +
						"```mica id=" +
						blockId +
						"\ntab: Main\nFixture body.\n```\n",
					{ mode: "live", overwriteExisting: true },
				);
				await $(root + " .mica-region.is-editable").click();
				await $(root + ' .mica-toolbar button[aria-label="' + name + '"]').waitForDisplayed();
				await browser.execute((q) => {
					document.querySelector<HTMLElement>(q + " .mica-toolbar-mount")!.dataset.micaCatalogRuntime =
						"original";
				}, root);
				expect(await runtime()).toEqual({ sameMount: true, items: ["Bold", name, "Italic"] });

				await holdCatalogWrite(test.reject);
				await withMicaSettingsWindow(editor, async () => {
					expect(await view(name)).toEqual({
						oldMount: false,
						catalog: true,
						availableCustom: 0,
						chosen: ["Bold", name, "Italic"],
					});
					await browser.execute((q) => {
						document.querySelector<HTMLElement>(q)!.dataset.micaCatalogProbe = "retired";
					}, editor);
					await deleteFromCatalog(name);
					await waitForCatalogWrite(main);
					const held = await onCatalogMain(main, model);
					expect(held.liveTools).toEqual(initial.liveTools);
					expect(held.liveLayout).toEqual(["bold", "italic"]);
					expect(held.diskTools).toEqual(before.diskTools);
					expect(held.diskLayout).toEqual(start);
					expect(await onCatalogMain(main, runtime)).toEqual({
						sameMount: true,
						items: ["Bold", "Italic"],
					});
				});

				await withMicaSettingsWindow(editor, async () => {
					if ((await view(name)).oldMount) {
						// Some hosts reuse the open tab's DOM across windows. Ask the
						// real Settings tab to display fresh definitions, never fake its rows.
						await onCatalogMain(main, () =>
							browser.executeObsidian(({ app }) => {
								(
									app as unknown as { setting: { activeTab: { update(): void } } }
								).setting.activeTab.update();
							}),
						);
						console.log("Mica matched catalog " + test.slug + ": host refresh needed after close/reopen");
					}
					await browser.waitUntil(async () => !(await view(name)).oldMount, {
						timeout: 3000,
						timeoutMsg: "Closing and reopening native Settings did not replace the composer",
					});
					const pendingView = await view(name);
					console.log("Mica matched catalog " + test.slug + " while held: " + JSON.stringify(pendingView));
					// Rebuilding the composer can optimistically remove the tool.
					// The indexed catalog must still allow it to return on rejection.
					expect(pendingView).toEqual({
						catalog: true,
						oldMount: false,
						availableCustom: 0,
						chosen: ["Bold", "Italic"],
					});
					if (test.append) {
						await addFromAvailable("Separator (repeatable)");
						expect((await view(name)).chosen).toEqual(["Bold", "Italic", "Separator"]);
						expect((await onCatalogMain(main, model)).diskLayout).toEqual(start);
					}
					await releaseCatalogWrite(main);
					await onCatalogMain(main, () =>
						browser.waitUntil(
							async () => {
								const after = await model();
								return (
									after.liveTools.includes(id) === test.reject &&
									(after.diskLayout?.includes("|") ?? false) === test.append
								);
							},
							{ timeoutMsg: "The held write/rejection or queued append did not settle" },
						),
					);

					const tools = test.reject ? before.liveTools : initial.liveTools;
					const observed = {
						onDiskAndLive: await onCatalogMain(main, model),
						settings: await view(name),
						runtime: await onCatalogMain(main, runtime),
						writes: await onCatalogMain(main, () =>
							browser.executeObsidian(
								({ app }) => (app as unknown as CatalogTestHost).catalogTestGate!.writes,
							),
						),
					};
					console.log("Mica matched catalog " + test.slug + ": " + JSON.stringify(observed));
					const expectedItems = [
						...(test.reject ? start : ["bold", "italic"]),
						...(test.append ? ["|"] : []),
					];
					const savedLayout = observed.onDiskAndLive.diskLayout;
					if (!savedLayout) throw new Error("No accepted toolbar layout was read back");
					expect(savedLayout).toEqual(expectedItems);
					const labels: Record<string, string> = {
						bold: "Bold",
						italic: "Italic",
						[custom]: name,
						"|": "Separator",
					};
					const settingsLabels = expectedItems.map((item) => labels[item]);
					const runtimeLayout = expectedItems.at(-1) === "|" ? expectedItems.slice(0, -1) : expectedItems;
					expect(observed).toEqual({
						onDiskAndLive: {
							liveTools: tools,
							diskTools: tools,
							liveLayout: savedLayout,
							diskLayout: savedLayout,
						},
						settings: { oldMount: false, catalog: test.reject, availableCustom: 0, chosen: settingsLabels },
						runtime: {
							sameMount: true,
							items: runtimeLayout.map((item) => (item === "|" ? "|" : labels[item])),
						},
						writes: Number(!test.reject) + Number(test.append),
					});
				});
			} finally {
				await closeCatalogWrite(main);
				await withMicaSettingsWindow(editor, async () => {
					await deleteFromCatalog(name, false);
					await $(editor + ' button[aria-label="Reset to the default layout"]').click();
				});
				await browser.waitUntil(
					async () => {
						const cleaned = await model();
						return (
							!cleaned.liveTools.includes(id) &&
							JSON.stringify(cleaned.diskLayout) === JSON.stringify(initial.liveLayout)
						);
					},
					{ timeoutMsg: "Disposable fixture tool/config cleanup did not settle" },
				);
			}
		});
	}

	it("keeps an unseen genuinely new tool placed after a queued append", async function () {
		const main = await browser.getWindowHandle();
		const name = "Catalog fixture genuinely new";
		const id = "catalog-fixture-genuinely-new";
		const initial = await model();
		const start = ["bold", "italic"];
		try {
			await withMicaSettingsWindow(editor, async () => {
				await $(editor + ' button[aria-label="Empty the toolbar"]').click();
				await addFromAvailable("Bold");
				await addFromAvailable("Italic");
			});
			await browser.waitUntil(async () => JSON.stringify((await model()).diskLayout) === JSON.stringify(start));
			await holdCatalogWrite(false);
			await withMicaSettingsWindow(editor, async () => {
				expect((await view(name)).chosen).toEqual(["Bold", "Italic"]);
				await createTool(name, main, true);
				const held = await onCatalogMain(main, model);
				expect(held.liveTools).toContain(id);
				expect(held.diskTools).not.toContain(id);
				expect(held.diskLayout).toEqual(start);
				expect((await view(name)).chosen).toEqual(["Bold", "Italic"]);
				await addFromAvailable("Separator (repeatable)");
				expect((await view(name)).chosen).toEqual(["Bold", "Italic", "Separator"]);
				expect((await onCatalogMain(main, model)).diskLayout).toEqual(start);
				await releaseCatalogWrite(main);
				await onCatalogMain(main, () =>
					browser.waitUntil(async () => (await model()).diskLayout?.includes("|") === true),
				);
				const after = await onCatalogMain(main, model);
				const expected = [...start, "|", "custom:" + id];
				expect(after.liveLayout).toEqual(expected);
				expect(after.diskLayout).toEqual(expected);
				expect(after.diskTools).toEqual([...initial.liveTools, id]);
				expect(
					await onCatalogMain(main, () =>
						browser.executeObsidian(
							({ app }) => (app as unknown as CatalogTestHost).catalogTestGate!.writes,
						),
					),
				).toBe(2);
			});
		} finally {
			await closeCatalogWrite(main);
			await withMicaSettingsWindow(editor, async () => {
				await deleteFromCatalog(name, false);
				await $(editor + ' button[aria-label="Reset to the default layout"]').click();
			});
			await browser.waitUntil(
				async () => {
					const cleaned = await model();
					return (
						!cleaned.liveTools.includes(id) &&
						JSON.stringify(cleaned.diskLayout) === JSON.stringify(initial.liveLayout)
					);
				},
				{ timeoutMsg: "New tool fixture cleanup did not settle" },
			);
		}
	});
});
