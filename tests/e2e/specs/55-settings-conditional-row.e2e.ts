import { $, browser, expect } from "@wdio/globals";
import type { SettingDefinitionItem } from "obsidian";
import { clickLatestMenuItem, seedAndOpenNote, withMicaSettingsWindow } from "../helpers";

type Preferences = {
	limitContentHeight: boolean;
	copyIncludeLineNumbers: boolean;
	copyLineNumberScope: "content" | "output";
};

type Gate = {
	attempts: Preferences[];
	saves: Preferences[];
	release(index: number): void;
	close(): void;
};

type Host = {
	setting: { activeTab?: { settingItems: SettingDefinitionItem[] } };
	plugins: {
		getPlugin(id: string): {
			settings: Preferences & { autoSnapshotEnabled: boolean; snapshotDebounceMs: number };
			loadData(): Promise<(Preferences & { autoSnapshotEnabled?: boolean; snapshotDebounceMs?: number }) | null>;
			saveData(data: unknown): Promise<void>;
		};
	};
	micaConditionalGate?: Gate;
};

const cap = "Cap content height";
const copy = "Include line numbers";
const dependent = "Lines to number";
const height = "Content max height";
const draftText = "unsubmitted-conditional-storage-draft";
const row = (name: string) =>
	$(
		`//*[contains(concat(' ',normalize-space(@class),' '),' setting-item ')][.//*[contains(concat(' ',normalize-space(@class),' '),' setting-item-name ') and normalize-space(.)=${JSON.stringify(name)}]]`,
	);

async function mainWindow<T>(main: string, run: () => Promise<T>): Promise<T> {
	const previous = await browser.getWindowHandle();
	if (previous === main) return run();
	await browser.switchToWindow(main);
	try {
		return await run();
	} finally {
		await browser.switchToWindow(previous);
	}
}

async function holdBoth(rejectSecond: boolean): Promise<void> {
	await browser.executeObsidian(({ app }, reject) => {
		const host = app as unknown as Host;
		const plugin = host.plugins.getPlugin("mica");
		const save = plugin.saveData;
		const release: (() => void)[] = [];
		const holds = Array.from({ length: 2 }, () => new Promise<void>((done) => release.push(done)));
		const gate: Gate = {
			attempts: [],
			saves: [],
			release: (index) => release[index]?.(),
			close: () => {
				plugin.saveData = save;
				for (const done of release) done();
			},
		};
		host.micaConditionalGate = gate;
		plugin.saveData = async (value) => {
			const { limitContentHeight, copyIncludeLineNumbers, copyLineNumberScope } = value as Preferences;
			const intent = { limitContentHeight, copyIncludeLineNumbers, copyLineNumberScope };
			const index = gate.attempts.length;
			gate.attempts.push(intent);
			await holds[index];
			if (index === 1 && reject) throw new Error("Fixture rejected second Settings write");
			await save.call(plugin, value);
			gate.saves.push(intent);
		};
	}, rejectSecond);
}

function settingsState() {
	return browser.executeObsidian(async ({ app }) => {
		const host = app as unknown as Host;
		const plugin = host.plugins.getPlugin("mica");
		const pick = (data: Preferences | null) =>
			data && {
				limitContentHeight: data.limitContentHeight,
				copyIncludeLineNumbers: data.copyIncludeLineNumbers,
				copyLineNumberScope: data.copyLineNumberScope,
			};
		return {
			live: pick(plugin.settings)!,
			disk: pick(await plugin.loadData()),
			attempts: host.micaConditionalGate?.attempts.slice() ?? [],
			saves: host.micaConditionalGate?.saves.slice() ?? [],
		};
	});
}

function indexedDependent(main: string, name = dependent) {
	return mainWindow(main, () =>
		browser.executeObsidian(({ app }, title) => {
			const items = (app as unknown as Host).setting.activeTab?.settingItems;
			if (!Array.isArray(items)) throw new Error("No active native Settings definitions to index");
			return items.some(
				(group) => "items" in group && group.items?.some((item) => "name" in item && item.name === title),
			);
		}, name),
	);
}

function viewState() {
	return browser.execute(
		(capTitle, copyTitle, dependentTitle, heightTitle) => {
			const setting = (title: string) =>
				[...document.querySelectorAll(".setting-item-name")]
					.find((name) => name.textContent === title)
					?.closest(".setting-item");
			const checked = (title: string) => {
				const el = setting(title)?.querySelector(".checkbox-container");
				if (!el) return null;
				return el.hasAttribute("aria-checked")
					? el.getAttribute("aria-checked") === "true"
					: el.classList.contains("is-enabled");
			};
			const lines = setting(dependentTitle)?.querySelector("select");
			return {
				cap: checked(capTitle),
				copy: checked(copyTitle),
				height: Boolean(setting(heightTitle)?.querySelector('input[type="range"]')),
				dependent: Boolean(lines?.isConnected && lines.getClientRects().length),
				lineScope: lines?.value ?? null,
			};
		},
		cap,
		copy,
		dependent,
		height,
	);
}

async function release(main: string, index: number): Promise<void> {
	await mainWindow(main, () =>
		browser.executeObsidian(({ app }, target) => {
			(app as unknown as Host).micaConditionalGate?.release(target);
		}, index),
	);
}

async function markDraft() {
	const draft = await row("Storage folder").$("input");
	await draft.setValue(draftText);
	await draft.click();
	expect(await draft.isFocused()).toBe(true);
	await browser.execute((input) => {
		if (input.localName !== "input" || input.ownerDocument.activeElement !== input) {
			throw new Error("The native Storage draft is not the focused input in its owning document");
		}
		input.dataset.micaConditionalDraftProbe = "true";
	}, draft);
	return draft;
}

async function resetSettings(main: string) {
	await browser.executeObsidian(({ app }) => {
		const host = app as unknown as Host;
		host.micaConditionalGate?.close();
		delete host.micaConditionalGate;
	});
	await withMicaSettingsWindow(".mica-theme-gallery", async () => {
		const auto = row("Auto-save versions").$(".checkbox-container");
		if (!(await auto.getAttribute("class"))?.includes("is-enabled")) {
			await auto.click();
			await row("Idle before saving").waitForExist();
		}
		const { live } = await mainWindow(main, settingsState);
		if (live.copyIncludeLineNumbers) {
			if (live.copyLineNumberScope !== "content") {
				await row(dependent).$("select").selectByAttribute("value", "content");
			}
			await row(copy).$(".checkbox-container").click();
		}
		if (live.limitContentHeight) await row(cap).$(".checkbox-container").click();
	});
	await browser.waitUntil(
		async () => {
			const { live, disk } = await settingsState();
			const reset = (value: Preferences) =>
				!value.limitContentHeight && !value.copyIncludeLineNumbers && value.copyLineNumberScope === "content";
			if (!reset(live) || (disk !== null && !reset(disk))) return false;
			return browser.executeObsidian(async ({ app }) => {
				const plugin = (app as unknown as Host).plugins.getPlugin("mica");
				return plugin.settings.autoSnapshotEnabled && (await plugin.loadData())?.autoSnapshotEnabled !== false;
			});
		},
		{ timeoutMsg: "Conditional Settings fixture values were not restored" },
	);
}

describe("Mica dependent Settings definitions", function () {
	it("refreshes the idle row when a pending History chip toggle succeeds", async function () {
		const main = await browser.getWindowHandle();
		const idle = "Idle before saving";
		await seedAndOpenNote("History-toggle.md", "Intro.\n\n```mica id=history-toggle\nRecord.\n```\n");
		const rendered = '.mica-lp[data-mica-block-id="history-toggle"]';
		const chip = $(rendered + " .mica-chip");
		const save = $(rendered + " .mica-save-now");
		await chip.waitForDisplayed();
		expect(await save.isExisting()).toBe(false);
		await holdBoth(false);
		try {
			await chip.click({ button: "right" });
			await clickLatestMenuItem("Switch to manual saving");
			await browser.waitUntil(async () => (await settingsState()).attempts.length === 1);
			await withMicaSettingsWindow(".mica-theme-gallery", async () => {
				expect(await indexedDependent(main, idle)).toBe(true);
				const draft = await markDraft();
				await browser.execute(
					(input) => (input as HTMLInputElement).setSelectionRange(3, 9, "backward"),
					draft,
				);
				await release(main, 0);
				await mainWindow(main, () => browser.waitUntil(async () => (await settingsState()).saves.length === 1));
				await row(idle).waitForExist({ reverse: true, timeoutMsg: "Stale Idle row after History save" });
				expect(await indexedDependent(main, idle)).toBe(false);
				const current = await row("Storage folder").$("input");
				expect(await current.getValue()).toBe(draftText);
				expect(await current.isFocused()).toBe(true);
				expect(
					await browser.execute((el) => {
						if (el.localName !== "input" || el.ownerDocument.activeElement !== el) {
							throw new Error("Rebuilt Storage draft is not the active native text input");
						}
						const input = el as HTMLInputElement;
						return [input.selectionStart, input.selectionEnd, input.selectionDirection];
					}, current),
				).toEqual([3, 9, "backward"]);
			});
			await save.waitForExist({
				timeout: 4500,
				timeoutMsg: "Manual mode did not add Save version to the open block",
			});
		} finally {
			await resetSettings(main);
		}
		await save.waitForExist({
			reverse: true,
			timeoutMsg: "Auto mode did not remove Save version from the open block",
		});
	});

	it("updates and rolls back manual Save version on the same open Source dock", async function () {
		const main = await browser.getWindowHandle();
		const file = "History-raw-toggle.md";
		const body = Array.from({ length: 70 }, (_, i) => `History sample ${i + 1}.`).join("\n");
		const source = 'Intro.\n\n```mica id=history-raw-toggle name="History Source"\n' + body + "\n```\n";
		await seedAndOpenNote(file, source, { overwriteExisting: true });
		await browser.executeObsidian(async ({ app, obsidian }, path) => {
			const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
			if (view?.file?.path !== path) throw new Error("The Source fixture is not active");
			await view.setState({ mode: "source", source: true }, { history: false });
			view.editor.setCursor({ line: 5, ch: 2 });
			view.editor.focus();
			const scroller = view.containerEl.querySelector<HTMLElement>(".cm-scroller");
			if (!scroller) throw new Error("Missing the Source scrollport");
			scroller.scrollTop = 0;
			scroller.dispatchEvent(new Event("scroll"));
		}, file);
		const dock = ".mica-source-dock";
		const save = () => $(dock + ' [data-mica-dock-action="save"]');
		await $(dock + ' [aria-label="Version history"]').waitForExist();
		expect(await save().isExisting()).toBe(false);
		const openNote = () =>
			mainWindow(main, () =>
				browser.executeObsidian(({ app, obsidian }) => {
					const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
					return [view?.file?.path, view?.editor.getCursor(), view?.editor.getValue()];
				}),
			);
		const savingMode = () =>
			mainWindow(main, () =>
				browser.executeObsidian(async ({ app }) => {
					const plugin = (app as unknown as Host).plugins.getPlugin("mica");
					return [plugin.settings.autoSnapshotEnabled, (await plugin.loadData())?.autoSnapshotEnabled];
				}),
			);
		const sameNote = [file, { line: 5, ch: 2 }, source];
		expect(await openNote()).toEqual(sameNote);
		await holdBoth(true);
		try {
			await withMicaSettingsWindow(".mica-theme-gallery", async () => {
				const mode = () => row("Auto-save versions").$(".checkbox-container");
				await mode().click();
				await mainWindow(main, () =>
					browser.waitUntil(async () => (await settingsState()).attempts.length === 1),
				);
				await release(main, 0);
				await mainWindow(main, () => browser.waitUntil(async () => (await settingsState()).saves.length === 1));
				expect(await savingMode()).toEqual([false, false]);
				await mainWindow(main, () =>
					save().waitForExist({
						timeout: 4500,
						timeoutMsg: "The open Source dock did not show Save version after Manual mode was saved",
					}),
				);
				expect(await openNote()).toEqual(sameNote);

				await mode().click();
				await mainWindow(main, () =>
					browser.waitUntil(async () => (await settingsState()).attempts.length === 2),
				);
				expect(await savingMode()).toEqual([true, false]);
				await mainWindow(main, () =>
					save().waitForExist({
						reverse: true,
						timeoutMsg: "Optimistic Auto mode left a stale Save version action",
					}),
				);
				await release(main, 1);
				await browser.waitUntil(async () => (await savingMode())[0] === false);
				expect(await savingMode()).toEqual([false, false]);
				await mainWindow(main, () =>
					save().waitForExist({
						timeoutMsg: "Rejecting Auto mode did not restore manual Save version",
					}),
				);
				expect(await openNote()).toEqual(sameNote);
			});
			const direct = $(dock + ' [data-mica-action="save"][aria-label="Save version"]');
			const overflow = $(dock + ' [data-mica-responsive-role="overflow"][data-mica-overflow-actions~="save"]');
			await browser.waitUntil(async () => (await direct.isDisplayed()) || (await overflow.isDisplayed()), {
				timeoutMsg: "Manual Save version is neither visible nor available in the Source dock overflow",
			});
			if (await direct.isDisplayed()) expect(await direct.isEnabled()).toBe(true);
			else {
				await overflow.click();
				try {
					await browser.waitUntil(
						() =>
							browser.executeObsidian(() => {
								const menu = [...document.querySelectorAll<HTMLElement>("body > .menu")]
									.filter(
										(item) =>
											item.getClientRects().length &&
											getComputedStyle(item).visibility !== "hidden",
									)
									.at(-1);
								return [
									...(menu?.querySelectorAll<HTMLElement>(".menu-item:not(.is-disabled)") ?? []),
								].some(
									(item) =>
										item.getClientRects().length &&
										item.querySelector(".menu-item-title")?.textContent?.trim() === "Save version",
								);
							}),
						{ timeoutMsg: "Source dock overflow did not render an enabled Save version option" },
					);
				} finally {
					await browser.keys("Escape");
				}
			}
		} finally {
			await resetSettings(main);
		}
	});

	it("shows the full History delay in Settings and rolls back a rejected replacement", async function () {
		const main = await browser.getWindowHandle();
		await seedAndOpenNote("History-delay.md", "Intro.\n\n```mica id=history-delay\nRecord.\n```\n");
		const choose = async (seconds: number) => {
			const chip = $('.mica-lp[data-mica-block-id="history-delay"] .mica-chip');
			await chip.waitForDisplayed();
			await chip.click({ button: "right" });
			await clickLatestMenuItem(`Auto-save after ${seconds}s idle`);
		};
		const delay = () =>
			mainWindow(main, () =>
				browser.executeObsidian(async ({ app }) => {
					const plugin = (app as unknown as Host).plugins.getPlugin("mica");
					return [plugin.settings.snapshotDebounceMs, (await plugin.loadData())?.snapshotDebounceMs];
				}),
			);
		const slider = () => row("Idle before saving").$('input[type="range"]');
		const [initial] = await delay();
		expect(initial).toBe(5000);
		await holdBoth(true);
		try {
			await choose(30);
			await browser.waitUntil(async () => (await settingsState()).attempts.length === 1);
			await release(main, 0);
			await browser.waitUntil(async () => (await settingsState()).saves.length === 1);
			expect(await delay()).toEqual([30000, 30000]);
			await withMicaSettingsWindow(".mica-theme-gallery", async () => {
				expect(await slider().getValue()).toBe("30");
			});
			await choose(10);
			await browser.waitUntil(async () => (await settingsState()).attempts.length === 2);
			await withMicaSettingsWindow(".mica-theme-gallery", async () => {
				expect(await slider().getValue()).toBe("10");
				await release(main, 1);
				await browser.waitUntil(async () => (await slider().getValue()) === "30", {
					timeoutMsg: "Rejected History delay did not restore the 30s slider",
				});
				expect(await delay()).toEqual([30000, 30000]);
			});
		} finally {
			await resetSettings(main);
			if ((await delay())[0] !== initial) await choose(5);
			await browser.waitUntil(async () => (await delay()).every((value) => value === initial), {
				timeoutMsg: "History delay was not restored",
			});
		}
	});

	for (const test of [
		{ setting: "Auto-save versions", child: "Idle before saving", initiallyVisible: true, toggle: true },
		{ setting: "Floating dock surface", child: "Custom dock colors", initiallyVisible: false, toggle: false },
	]) {
		it(`keeps ${test.child} consistent when a queued ${test.setting} change fails`, async function () {
			const main = await browser.getWindowHandle();
			await holdBoth(true);
			try {
				await withMicaSettingsWindow(".mica-theme-gallery", async () => {
					const changed = async () => {
						const control = row(test.setting);
						if (!test.toggle) return (await control.$("select").getValue()) === "custom";
						const classes = await control.$(".checkbox-container").getAttribute("class");
						return !classes?.includes("is-enabled");
					};
					expect(await indexedDependent(main, test.child)).toBe(test.initiallyVisible);
					expect(await changed()).toBe(false);
					await row(cap).$(".checkbox-container").click();
					await mainWindow(main, () =>
						browser.waitUntil(async () => (await settingsState()).attempts.length === 1),
					);
					if (test.toggle) await row(test.setting).$(".checkbox-container").click();
					else await row(test.setting).$("select").selectByAttribute("value", "custom");
					expect(await changed()).toBe(true);
					await release(main, 0);
					await mainWindow(main, () =>
						browser.waitUntil(async () => (await settingsState()).attempts.length === 2),
					);
					await browser.waitUntil(async () => (await viewState()).height);
					await release(main, 1);
					await browser.waitUntil(async () => !(await changed()), {
						timeoutMsg: `${test.setting} did not roll back`,
					});
					expect(await indexedDependent(main, test.child)).toBe(test.initiallyVisible);
					expect(await row(test.child).isExisting()).toBe(test.initiallyVisible);
				});
			} finally {
				await resetSettings(main);
			}
		});
	}

	for (const rejectSecond of [false, true]) {
		it(
			(rejectSecond ? "rejects" : "accepts") +
				" copying line numbers after another write refreshed the real Settings definitions",
			async function () {
				const main = await browser.getWindowHandle();
				const initial = await settingsState();
				const defaults: Preferences = {
					limitContentHeight: false,
					copyIncludeLineNumbers: false,
					copyLineNumberScope: "content",
				};
				expect(initial.live).toEqual(defaults);
				const first = { ...defaults, limitContentHeight: true };
				const second = { ...first, copyIncludeLineNumbers: true };
				const view = (capOn: boolean, copyOn: boolean, showScope: boolean) => ({
					cap: capOn,
					copy: copyOn,
					height: capOn,
					dependent: showScope,
					lineScope: showScope ? "content" : null,
				});
				await holdBoth(rejectSecond);
				try {
					await withMicaSettingsWindow(".mica-theme-gallery", async () => {
						expect(await viewState()).toEqual(view(false, false, false));
						expect(await indexedDependent(main)).toBe(false);
						await row(cap).$(".checkbox-container").click();
						await mainWindow(main, () =>
							browser.waitUntil(async () => (await settingsState()).attempts.length === 1, {
								timeoutMsg: "The first real Cap content height write never reached the hold",
							}),
						);
						await row(copy).$(".checkbox-container").click();
						expect(await mainWindow(main, settingsState)).toEqual({
							live: second,
							disk: initial.disk,
							attempts: [first],
							saves: [],
						});
						expect((await viewState()).dependent).toBe(false);
						await release(main, 0);
						await mainWindow(main, () =>
							browser.waitUntil(
								async () => {
									const { attempts, saves } = await settingsState();
									return attempts.length === 2 && saves.length === 1;
								},
								{ timeoutMsg: "First save did not complete while the second write was held" },
							),
						);
						await browser.waitUntil(async () => (await viewState()).height, {
							timeoutMsg: "The first save did not refresh the real Settings definitions",
						});
						expect(await mainWindow(main, settingsState)).toEqual({
							live: second,
							disk: first,
							attempts: [first, second],
							saves: [first],
						});
						expect(await viewState()).toEqual(view(true, true, false));
						expect(await indexedDependent(main)).toBe(false);

						const originalDraft = rejectSecond ? await markDraft() : null;
						await release(main, 1);
						await mainWindow(main, () =>
							browser.waitUntil(
								async () => {
									const { live, disk, saves } = await settingsState();
									return rejectSecond
										? !live.copyIncludeLineNumbers
										: !!disk?.copyIncludeLineNumbers && saves.length === 2;
								},
								{ timeoutMsg: "The second setting did not settle" },
							),
						);
						if (!rejectSecond) {
							await browser.waitUntil(
								async () => (await viewState()).dependent && (await indexedDependent(main)),
								{
									timeoutMsg:
										"An accepted Include line numbers choice did not expose an indexed scope",
								},
							);
						}
						expect(await mainWindow(main, settingsState)).toEqual({
							live: rejectSecond ? first : second,
							disk: rejectSecond ? first : second,
							attempts: [first, second],
							saves: rejectSecond ? [first] : [first, second],
						});
						expect(await viewState()).toEqual(view(true, !rejectSecond, !rejectSecond));
						expect(await indexedDependent(main)).toBe(!rejectSecond);
						if (originalDraft) {
							const sameDraft = await $('input[data-mica-conditional-draft-probe="true"]');
							expect(sameDraft.elementId).toBe(originalDraft.elementId);
							expect(await sameDraft.getValue()).toBe(draftText);
							expect(await sameDraft.isFocused()).toBe(true);
						} else {
							await row(dependent).$("select").selectByAttribute("value", "output");
							const third = { ...second, copyLineNumberScope: "output" };
							await mainWindow(main, () =>
								browser.waitUntil(
									async () => {
										const { disk, saves } = await settingsState();
										return disk?.copyLineNumberScope === "output" && saves.length === 3;
									},
									{ timeoutMsg: "The real scope control did not persist its newly selected option" },
								),
							);
							expect(await mainWindow(main, settingsState)).toEqual({
								live: third,
								disk: third,
								attempts: [first, second, third],
								saves: [first, second, third],
							});
						}
					});
				} finally {
					await resetSettings(main);
				}
			},
		);
	}
});
