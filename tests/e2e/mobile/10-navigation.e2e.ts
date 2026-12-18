import { $, browser, expect } from "@wdio/globals";
import { captureClipboardWrites, seedAndOpenNote } from "../helpers";
import { exerciseTravelingNavigator } from "../navigatorJourney";
import { assertPhoneViewport, tap, tapMenuItem, touchPoint, touchPointer } from "../touch";

const DECK = '[data-mobile-qualification="deck"]';
const PANEL = '.mica-navpop[aria-label="Block navigator"]';

describe("Touch qualification: startup and navigation", function () {
	before(assertPhoneViewport);

	it("reaches a real dirty-block action through the traveling More menu by trusted touch", async function () {
		const note = "Mobile More restores a dirty block.md";
		const id = crypto.randomUUID();
		const source = [
			"---",
			'mica-id: "' + crypto.randomUUID() + '"',
			"---",
			"",
			"```mica id=" + id,
			...Array.from({ length: 110 }, (_, i) => "Original passage " + i + ".\n"),
			"```",
			"",
			...Array.from({ length: 20 }, (_, i) => "After the block " + i + ".\n"),
		].join("\n");
		await browser.executeObsidian(
			async ({ app }, path, text) => {
				const host = app as unknown as {
					plugins: { getPlugin(id: string): { settings: { autoSnapshotEnabled: boolean } } };
				};
				host.plugins.getPlugin("mica").settings.autoSnapshotEnabled = false;
				const file = await app.vault.create(path, text);
				await window.mica.versionsSnapshot(path);
				await app.vault.modify(file, text.replace("Original passage 0.", "Changed passage 0."));
			},
			note,
			source,
		);
		await seedAndOpenNote(note, source, { mode: "preview" });
		const selector = '[data-mobile-qualification="dirty-more"]';
		await browser.waitUntil(() =>
			browser.executeObsidian(({ app, obsidian }, path) => {
				const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
				const card = view?.containerEl.querySelector<HTMLElement>(".markdown-reading-view .mica");
				const pane = card?.closest<HTMLElement>(".markdown-preview-view");
				if (view?.file?.path !== path || !card || !pane || card.clientHeight < 1600) return false;
				card.dataset.mobileQualification = "dirty-more";
				pane.scrollTop += card.getBoundingClientRect().top - pane.getBoundingClientRect().top + 900;
				pane.dispatchEvent(new Event("scroll"));
				return true;
			}, note),
		);
		const dock = selector + " .mica-long-dock";
		const more = $(dock + ' .mica-long-responsive-actions [data-mica-responsive-role="overflow"]');
		await browser.executeObsidian((_, root) => {
			document.querySelector<HTMLElement>(root)!.style.inlineSize = "245px";
		}, dock);
		await browser.waitUntil(
			async () =>
				(await more.isDisplayed()) &&
				Boolean((await more.getAttribute("data-mica-overflow-actions"))?.split(" ").includes("revert")),
		);
		await browser.execute(
			(button) => {
				button.addEventListener(
					"pointerdown",
					(event) => {
						button.dataset.micaTestTrustedTouch = String(event.isTrusted && event.pointerType === "touch");
					},
					{ once: true },
				);
			},
			await more.getElement(),
		);
		await tap(more, "More on the dirty block", true);
		expect(await more.getAttribute("data-mica-test-trusted-touch")).toBe("true");
		await tapMenuItem("Revert all block changes to HEAD");
		await browser.waitUntil(
			async () =>
				(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), note)) === source,
		);
		await browser.executeObsidian(({ app }) => {
			const host = app as unknown as {
				plugins: { getPlugin(id: string): { settings: { autoSnapshotEnabled: boolean } } };
			};
			host.plugins.getPlugin("mica").settings.autoSnapshotEnabled = true;
		});
	});

	for (const mode of ["preview", "live"] as const) {
		it(`renders real ${mode} and reaches an overflowed tab with touch`, async function () {
			const note = `Mobile-deck-${mode}.md`;
			const titles = Array.from({ length: 14 }, (_, index) =>
				index === 8 || index === 13 ? "Lighting" : `Challenge ${index + 1}`,
			);
			const body = titles.map((title, i) => `tab: ${title}\nResult ${i + 1} on this tab.`).join("\n\n");
			const source = `# Mobile deck\n\n\`\`\`mica id=mobile-deck-${mode}\n${body}\n\`\`\`\n`;
			await seedAndOpenNote(note, source);
			await seedAndOpenNote(note, source, { mode });
			await browser.waitUntil(
				() =>
					browser.executeObsidian(
						({ app, obsidian }, path, viewMode, tabs) => {
							const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
							if (view?.file?.path !== path || view.getMode() !== viewMode) return false;
							const root = view.containerEl.querySelector<HTMLElement>(
								viewMode === "preview" ? ".markdown-preview-section .mica" : ".mica.mica-lp",
							);
							if (root?.querySelectorAll('[role="tab"]').length !== tabs || !root.getClientRects().length)
								return false;
							root.dataset.mobileQualification = "deck";
							return /^\d+\.\d+\.\d+$/.test(window.mica?.version());
						},
						note,
						mode === "preview" ? "preview" : "source",
						titles.length,
					),
				{ timeoutMsg: "Mica did not render the active phone note after startup" },
			);
			const switcher = $(DECK + ' .mica-tab-nav-sticky button[aria-label^="All tabs"]');
			await touchPoint(await switcher, "All tabs in narrow deck", true);
			const before = await browser.execute(
				(button, selector) => {
					const nav = button.closest(selector)?.querySelector<HTMLElement>('[role="tablist"]');
					const rect = button.getBoundingClientRect();
					return {
						overflow: nav ? nav.scrollWidth > nav.clientWidth : false,
						width: rect.width,
						height: rect.height,
					};
				},
				await switcher,
				DECK,
			);
			expect(before.overflow).toBe(true);
			expect(Math.min(before.width, before.height)).toBeGreaterThanOrEqual(40);
			if (mode === "live") {
				const rail = $(DECK + ' [role="tablist"]');
				const swipe = await browser.execute(
					(list) => {
						const bounds = list.getBoundingClientRect();
						const labels = Array.from(list.querySelectorAll<HTMLElement>(".mica-tab-title"));
						for (const label of labels.reverse()) {
							const box = label.getBoundingClientRect();
							const x = Math.round(box.x + box.width / 2),
								y = Math.round(box.y + box.height / 2);
							const edge = Math.ceil(bounds.left + 10);
							if (
								x - edge > 45 &&
								x < bounds.right - 4 &&
								label.contains(document.elementFromPoint(x, y))
							) {
								return { start: { x, y }, end: { x: edge, y }, initial: list.scrollLeft };
							}
						}
						return null;
					},
					await rail.getElement(),
				);
				if (!swipe) throw new Error("No visible tab label for a normal scroll gesture");
				await touchPointer("scroll-overflowed-tab-label")
					.move(swipe.start)
					.down()
					.move({ ...swipe.end, duration: 260 })
					.up()
					.perform();
				await browser.waitUntil(
					async () =>
						(await browser.execute((list) => list.scrollLeft, await rail.getElement())) >
						swipe.initial + 20,
					{ timeoutMsg: "A touch swipe on the label should scroll the rail, not drag a tab" },
				);
			}
			expect(await $(DECK + " .mica-tab-panel.is-active").getText()).toContain("Result 1 on this tab.");

			// The W3C action must actually arrive as trusted touch at the product.
			await browser.execute(
				(button) => {
					button.addEventListener(
						"pointerdown",
						(event: PointerEvent) => {
							button.dataset.mobileTouchProof = String(event.isTrusted && event.pointerType === "touch");
						},
						{ once: true },
					);
				},
				await switcher,
			);
			await tap(await switcher, "All tabs");
			expect(await switcher.getAttribute("data-mobile-touch-proof")).toBe("true");

			const picker = $('.mica-tab-picker input[aria-label="Find a tab by title or position"]');
			await picker.waitForDisplayed();
			await picker.setValue("Lighting");
			const last = $('.mica-tab-picker .mica-tab-choice[data-position="14"]');
			await last.waitForDisplayed();
			expect(await last.getText()).toContain("Lighting");
			expect(await $('.mica-tab-picker .mica-tab-choice[data-position="9"]').isDisplayed()).toBe(true);
			await tap(await last, "later Lighting tab");
			await $(".mica-tab-picker").waitForExist({ reverse: true });
			await browser.waitUntil(
				async () => (await $(DECK + " .mica-tab-panel.is-active").getText()).includes("Result 14 on this tab."),
				{ timeoutMsg: "The touch selection did not navigate to the duplicate at position 14" },
			);
			const active = await browser.execute(
				(root) => {
					const strip = root.querySelector<HTMLElement>('[role="tablist"]')!;
					const tab = strip.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')!;
					const panel = root.querySelector<HTMLElement>(".mica-tab-panel.is-active")!;
					const clip = strip.getBoundingClientRect();
					const selected = tab.getBoundingClientRect();
					return {
						paired:
							tab.getAttribute("aria-controls") === panel.id &&
							panel.getAttribute("aria-labelledby") === tab.id,
						revealed: selected.left >= clip.left - 1 && selected.right <= clip.right + 1,
					};
				},
				await $(DECK),
			);
			expect(active).toEqual({ paired: true, revealed: true });
			if (mode === "preview") {
				const group = DECK + " .mica-tab-nav-sticky";
				const trigger = $(group + ' button[data-mica-action="copy-tabs"]');
				await trigger.waitForDisplayed();
				expect(await trigger.getAttribute("aria-label")).toBe("Copy tab or tab group…");
				const size = await trigger.getSize();
				expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(40);
				const copied = await captureClipboardWrites(async () => {
					await tap(trigger, "Copy tab or tab group");
					await tapMenuItem("Copy tab “Lighting” contents");
				});
				expect(copied.map((text) => text.trimEnd())).toEqual(["Result 14 on this tab."]);
			}
			expect(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), note)).toBe(source);
		});
	}

	it("copies one tab from menu-only tab group actions with true touch", async function () {
		const file = "Touch menu-only tab copy.md";
		const source = "Intro.\n\n```mica id=touch-copy-chooser\ntab: First\nOne.\n\ntab: Second\nTwo.\n```\n";
		const block = '.mica-lp[data-mica-block-id="touch-copy-chooser"]';
		type Layout = "responsive" | "menu-only";
		type Host = { plugins: { getPlugin(id: string): { settings: { entityActionLayout: Layout } } } };
		const setLayout = (layout: Layout) =>
			browser.executeObsidian(({ app }, value) => {
				const settings = (app as unknown as Host).plugins.getPlugin("mica").settings;
				const previous = settings.entityActionLayout;
				settings.entityActionLayout = value;
				return previous;
			}, layout);
		const previous = await setLayout("menu-only");
		try {
			await seedAndOpenNote(file, source, { overwriteExisting: true });
			const activeTabMenu = $(block + ' .mica-tab-chip button[aria-label="Tab actions"]');
			await tap(activeTabMenu, "Visible active tab actions");
			await tapMenuItem("Rename");
			await $(block + " .mica-rename").waitForDisplayed();
			await browser.keys("Escape");
			await $(block + " .mica-rename").waitForExist({ reverse: true });
			const group = block + " .mica-tab-nav-sticky";
			const more = $(group + ' button[aria-label="Tab group actions"][data-mica-overflow-actions~="copy-tabs"]');
			await more.waitForDisplayed();
			const copied = await captureClipboardWrites(async () => {
				await tap(more, "Menu-only tab group actions");
				await tapMenuItem("Copy tab or tab group…");
				await tapMenuItem("Copy tab “First” contents");
			});
			expect(copied.map((text) => text.trimEnd())).toEqual(["One."]);
			expect(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), file)).toBe(source);

			await tap(more, "Menu-only tab group actions");
			await tapMenuItem("Copy tab or tab group…");
			const childVisible = () =>
				browser.executeObsidian(() =>
					Array.from(document.querySelectorAll<HTMLElement>("body > .menu .menu-item-title")).some(
						(item) =>
							item.textContent?.trim() === "Copy tab “First” contents" &&
							item.getClientRects().length > 0 &&
							getComputedStyle(item).visibility !== "hidden",
					),
				);
			await browser.waitUntil(childVisible, { timeoutMsg: "The child copy menu never appeared" });
			// Remove the rendered block through the real editor without an outside
			// pointer click, which would itself dismiss an unmanaged native menu.
			await browser.executeObsidian(({ app, obsidian }, path) => {
				const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
				if (view?.file?.path !== path) throw new Error("The active synthetic note unexpectedly changed");
				view.editor.setValue("The tab group was replaced.");
			}, file);
			await $(block).waitForExist({ reverse: true });
			await browser.waitUntil(async () => !(await childVisible()), {
				timeoutMsg: "The native child copy menu survived teardown of the tab group",
			});
		} finally {
			await setLayout(previous);
		}
	});

	for (const identified of [true, false]) {
		it(`opens All tabs from an ${identified ? "identified" : "identity-free"} traveling Reading dock with true touch`, async function () {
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
				const note = `Mobile traveling tabs in Reading ${identified}.md`;
				const marker = '[data-mobile-qualification="reading-dock-tabs"]';
				const source = [
					"---",
					`mica-id: "${crypto.randomUUID()}"`,
					"---",
					"",
					identified ? "```mica id=touch-reading-dock-tabs" : "```mica",
					"tab: Start",
					...Array.from({ length: 60 }, (_, index) => [
						":::section",
						`Reading section ${index}.`,
						":::",
					]).flat(),
					"",
					"tab: Finish",
					":::tabs Detail",
					":::tab Open",
					"An unselected nested tab.",
					":::",
					":::tab Destination",
					"Arrived at the final tab.",
					":::",
					":::",
					"```",
					...Array.from({ length: 24 }, (_, index) => `Outside this block ${index}.\n`),
				].join("\n");
				await seedAndOpenNote(note, source, { mode: "preview", overwriteExisting: true });
				await browser.waitUntil(() =>
					browser.executeObsidian(({ app, obsidian }, filename) => {
						const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
						if (view?.file?.path !== filename || view.getMode() !== "preview") return false;
						const card = view.containerEl.querySelector<HTMLElement>(".markdown-reading-view .mica");
						const pane = card?.closest<HTMLElement>(".markdown-preview-view");
						if (!card || !pane || card.clientHeight < 1600) return false;
						card.dataset.mobileQualification = "reading-dock-tabs";
						pane.scrollTop += card.getBoundingClientRect().top - pane.getBoundingClientRect().top + 900;
						pane.dispatchEvent(new Event("scroll"));
						return true;
					}, note),
				);
				const dock = marker + " .mica-long-dock .mica-long-travel:not(.is-jumps-only)";
				if (!identified) expect(await $(dock + ' [data-mica-dock-action="history"]').isExisting()).toBe(false);
				const direct = $(dock + ' [data-mica-action="navigate"]');
				await browser.waitUntil(
					async () =>
						(await $(marker).getAttribute("data-mica-long-placement")) === "middle" &&
						(await direct.isDisplayed()),
				);
				if (identified) {
					const overflow = $(dock + ' [data-mica-responsive-role="overflow"]');
					const top = $(dock + ' [data-mica-action="jump-top"]');
					if (await top.isDisplayed()) await touchPoint(await top, "Jump to block top", true);
					else
						expect((await overflow.getAttribute("data-mica-overflow-actions"))?.split(" ")).toContain(
							"jump-top",
						);
					const bottom = $(dock + ' [data-mica-action="jump-bottom"]');
					if (await bottom.isDisplayed()) await tap(await bottom, "Jump to block bottom", true);
					else {
						await tap(await overflow, "Traveling dock actions", true);
						await tapMenuItem("Jump to bottom of block");
					}
					await browser.waitUntil(
						() =>
							browser.executeObsidian((_, selector) => {
								const block = document.querySelector<HTMLElement>(selector);
								const pane = block?.closest<HTMLElement>(".markdown-preview-view");
								return Boolean(
									block?.dataset.micaLongPlacement === "bottom" &&
									pane &&
									Math.abs(
										block.getBoundingClientRect().bottom - pane.getBoundingClientRect().bottom,
									) < 8 &&
									pane.scrollHeight - pane.clientHeight - pane.scrollTop > 40,
								);
							}, marker),
						{ timeoutMsg: "Trusted touch did not align the block bottom before the end of the note" },
					);
					await browser.executeObsidian((_, selector) => {
						const block = document.querySelector<HTMLElement>(selector)!;
						const pane = block.closest<HTMLElement>(".markdown-preview-view")!;
						pane.scrollTop += block.getBoundingClientRect().top - pane.getBoundingClientRect().top + 900;
						pane.dispatchEvent(new Event("scroll"));
					}, marker);
					await browser.waitUntil(
						async () => (await $(marker).getAttribute("data-mica-long-placement")) === "middle",
					);
				}
				await tap(await direct, "Reading dock Navigate");
				await tapMenuItem("Tab Navigator");
				await tap(await $('.mica-tab-picker [data-position="4"]'), "Nested destination");
				await $(".mica-tab-picker").waitForExist({ reverse: true });
				await browser.waitUntil(async () =>
					(await $(marker + " .mica-tab-panel.is-active").getText()).includes("Arrived at the final tab."),
				);
				expect(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), note)).toBe(
					source,
				);
			} finally {
				await setAutoIds(previousAutoIds);
			}
		});
	}

	it("keeps the sticky Navigator reachable around native phone chrome", async function () {
		await exerciseTravelingNavigator("direct-touch");
	});

	it("opens the packed traveling Navigator and changes all branches with touch", async function () {
		await exerciseTravelingNavigator("packed-touch");
	});

	it("keeps the block and tab group fold controls under the next touch", async function () {
		const note = "Mobile long heading for fold controls.md";
		const block = '.mica-lp[data-mica-block-id="mobile-fold-toggle"]';
		const source =
			"# Anchors\n\n```mica id=mobile-fold-toggle\n:::tabs\ntab: First\nFirst body.\n\ntab: Other\nSecond body.\n:::\n```\n";
		await seedAndOpenNote(note, source);

		for (const [collapse, expand] of [
			[' [aria-label="Collapse block"]', ' [aria-label="Expand block"]'],
			[' .mica-tabs [data-mica-action="fold"]', ' .mica-fold-bar [data-mica-action="unfold"]'],
		] as const) {
			const before = $(block + collapse);
			const folded = $(block + expand);
			const point = await tap(await before, collapse, true);
			await folded.waitForDisplayed();
			const settled = await touchPoint(await folded, expand);
			const same = await browser.execute(
				(button, start) => {
					const rect = button.getBoundingClientRect();
					return {
						hit: button.contains(document.elementFromPoint(start.x, start.y)),
						width: rect.width,
						height: rect.height,
						box: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
					};
				},
				await folded.getElement(),
				point,
			);
			if (!same.hit || Math.min(same.width, same.height) < 39.99)
				throw new Error(
					"Fold control moved out from under a repeat tap: " +
						JSON.stringify({ collapse, point, settled, same }),
				);
			await touchPointer("repeat-fold").move(point).down().pause(34).up().perform();
			await before.waitForDisplayed();
		}
		expect(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), note)).toBe(source);
	});

	it("reveals a folded target from the narrow header without editing its source", async function () {
		const note = "Mobile-folded-target.md";
		const block = '.mica-lp[data-mica-block-id="mobile-folded-target"]';
		const source =
			"# Folded target\n\n```mica id=mobile-folded-target\n" +
			"tab: Before\nFirst body.\n\ntab: Target\nThis is the folded destination.\n```\n\nAfter.\n";
		await seedAndOpenNote(note, source);
		const fold = $(block + ' [aria-label="Collapse block"]');
		await tap(await fold, "Collapse block", true);
		const expand = $(block + ' [aria-label="Expand block"]');
		await expand.waitForDisplayed();
		expect(await $(block + " .mica-tab-panel.is-active").isDisplayed()).toBe(false);
		const direct = $(block + ' .mica-head [data-mica-action="navigator"]');
		if (await direct.isDisplayed()) {
			await tap(await direct, "Block navigator");
		} else {
			const more = $(block + ' .mica-head [data-mica-responsive-role="overflow"][aria-label="Block actions"]');
			await tap(await more, "Block actions");
			await tapMenuItem("Block navigator");
		}
		const destination = $(PANEL + ' .mica-nav-row[title="This is the folded destination."]');
		await tap(await destination, "folded destination in Navigator");
		await browser.waitUntil(
			async () =>
				(await $(block + " .mica-tab-panel.is-active").getText()).includes("This is the folded destination."),
			{ timeoutMsg: "The trusted Navigator tap did not activate the previously folded tab" },
		);
		await tap(await $(PANEL + ' [aria-label="Close navigator"]'), "Close navigator");
		await $(PANEL).waitForExist({ reverse: true });
		await browser.waitUntil(
			() =>
				browser.execute(
					(root, selected) => {
						const active = document
							.querySelector(root)
							?.querySelector<HTMLElement>(".mica-tab-panel.is-active");
						const element = Array.from(active?.querySelectorAll<HTMLElement>("p") ?? []).find(
							(paragraph) => paragraph.textContent === selected,
						);
						const rect = element?.getBoundingClientRect();
						if (!element || !rect || rect.top < 0 || rect.bottom > innerHeight) return false;
						return element.contains(
							document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
						);
					},
					block,
					"This is the folded destination.",
				),
			{ timeoutMsg: "Navigator did not uncover the folded paragraph within reachable phone space" },
		);
		expect(await $(block + ' [aria-label="Collapse block"]').isDisplayed()).toBe(true);
		expect(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), note)).toBe(source);
	});
});
