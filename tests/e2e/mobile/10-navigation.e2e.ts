import { $, browser, expect } from "@wdio/globals";
import { seedAndOpenNote } from "../helpers";
import { exerciseTravelingNavigator } from "../navigatorJourney";
import { assertPhoneViewport, tap, tapMenuItem, touchPoint, touchPointer } from "../touch";

const DECK = '[data-mobile-qualification="deck"]';
const PANEL = '.mica-navpop[aria-label="Block navigator"]';

describe("Touch qualification: startup and navigation", function () {
	before(assertPhoneViewport);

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
			expect(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), note)).toBe(source);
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
