import { $, $$, browser, expect } from "@wdio/globals";
import { Key } from "webdriverio";
import { captureClipboardWrites, clickLatestMenuItem, seedAndOpenNote, type NoteViewMode } from "../helpers";

const root = '[data-fixture="tab-navigation"]';
const picker = ".mica-tab-picker";
const control = root + ' .mica-tab-nav-sticky button[aria-label^="All tabs"]';
const labels = ["Overview", "Asset families", "Style and presentation", "Rig patterns", "Cross-cutting requirements"];

function deck(id: string, count: number): string {
	const tabs = Array.from({ length: count }, (_, k) => {
		const name = labels[k] ?? (k === 8 || k === count - 1 ? "Lighting" : "Challenge " + (k + 1));
		return "tab: " + name + "\nPanel " + (k + 1) + " content";
	});
	return [
		"---",
		`mica-id: "${crypto.randomUUID()}"`,
		"---",
		"",
		"Introduction.",
		"",
		"```mica id=" + id,
		tabs.join("\n\n"),
		"```",
		"",
		"End.",
	].join("\n");
}

async function mount(path: string, mode: NoteViewMode, count: number, width: number): Promise<void> {
	await browser.waitUntil(
		() =>
			browser.executeObsidian(
				({ app, obsidian }, file, viewMode, n, w) => {
					const active = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
					if (
						active?.file?.path !== file ||
						active.getMode() !== (viewMode === "preview" ? "preview" : "source")
					)
						return false;
					const block = active.containerEl.querySelector<HTMLElement>(
						viewMode === "preview" ? ".markdown-preview-section .mica" : ".mica-lp.mica",
					);
					if (!block || block.querySelectorAll('[role="tab"]').length !== n || !block.getClientRects().length)
						return false;
					document
						.querySelectorAll<HTMLElement>('[data-fixture="tab-navigation"]')
						.forEach((prior) => delete prior.dataset.fixture);
					block.dataset.fixture = "tab-navigation";
					block.style.width = w + "px";
					block.style.maxWidth = "100%";
					return true;
				},
				path,
				mode,
				count,
				width,
			),
		{ timeout: 6000, timeoutMsg: "The active note did not display its owned " + mode + " deck" },
	);
}

async function geometry() {
	return browser.executeObsidian((_, selector) => {
		const block = document.querySelector<HTMLElement>(selector)!;
		const strip = block.querySelector<HTMLElement>('[role="tablist"]')!;
		const selected = strip.querySelector<HTMLButtonElement>('[aria-selected="true"]')!;
		const panel = block.querySelector<HTMLElement>(".mica-tab-panel.is-active")!;
		const trigger = block.querySelector<HTMLButtonElement>('.mica-tab-nav-sticky button[aria-label^="All tabs"]');
		const r = trigger?.getBoundingClientRect();
		const bounds = strip.getBoundingClientRect();
		const active = selected.getBoundingClientRect();
		const label = selected.querySelector<HTMLElement>(".mica-tab-title")!;
		return {
			overflow: strip.scrollWidth > strip.clientWidth,
			readable: label.clientWidth >= Math.min(label.scrollWidth, 70),
			number: trigger?.textContent,
			hit: !!r && trigger?.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
			visible: active.left >= bounds.left - 1 && active.right <= bounds.right + 1,
			paired:
				!!selected.id &&
				!!panel.id &&
				selected.getAttribute("aria-controls") === panel.id &&
				panel.getAttribute("aria-labelledby") === selected.id,
			panel: panel.textContent,
			focus:
				document.activeElement === selected ? "tab" : document.activeElement === trigger ? "picker" : "other",
		};
	}, root);
}

const nav = root + ' [role="tablist"]';
const toggle = root + ' [data-mica-action="tab-index"]';
async function withDeckPane(check: (wide: boolean) => Promise<void>) {
	const { wide, reopen } = await browser.executeObsidian(({ app }) => {
		const left = app.workspace.leftSplit;
		const wide = innerWidth >= 800;
		const reopen = wide && !left.collapsed;
		if (reopen) left.collapse();
		return { wide, reopen };
	});
	try {
		await check(wide);
	} finally {
		await browser.releaseActions();
		if (reopen) await browser.executeObsidian(({ app }) => app.workspace.leftSplit.expand());
	}
}
async function showIndex() {
	await $(toggle).waitForDisplayed();
	await $(toggle).waitForStable();
	await $(toggle).click();
	await browser.waitUntil(async () => (await $(nav).getAttribute("aria-orientation")) === "vertical");
}
async function showClippedIndex() {
	await showIndex();
	// This fixture needs room for an actual hit outside the rail. The shipped
	// layout fills the pane instead of ending above the visible drop boundary.
	await browser.executeObsidian((_, selector) => {
		const rail = document.querySelector<HTMLElement>(selector)?.closest<HTMLElement>(".mica-tab-nav-outer");
		if (!rail) throw new Error("Missing side index for the clipped-drop fixture");
		rail.style.maxBlockSize = "400px";
	}, nav);
}
async function centerList() {
	await browser.executeObsidian((_, selector) => {
		document.querySelector(selector)!.scrollIntoView({ block: "center" });
	}, nav);
}

function visibleTabMenuTitles(): Promise<string[]> {
	return browser.executeObsidian(() => {
		const menu = Array.from(document.querySelectorAll<HTMLElement>("body > .menu"))
			.filter(
				(element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden",
			)
			.at(-1);
		return Array.from(menu?.querySelectorAll(".menu-item-title") ?? [], (item) => item.textContent?.trim() ?? "");
	});
}

async function tabMenuTitles(copyLabel: string): Promise<string[]> {
	await browser.waitUntil(async () => (await visibleTabMenuTitles()).includes(copyLabel), {
		timeoutMsg: "The current native menu never exposed " + copyLabel,
	});
	return visibleTabMenuTitles();
}

async function dismissTabMenu(copyLabel: string): Promise<void> {
	await browser.keys(Key.Escape);
	await browser.waitUntil(async () => !(await visibleTabMenuTitles()).includes(copyLabel), {
		timeoutMsg: "Escape did not dismiss the tab actions",
	});
}

describe("Mica tab navigation", function () {
	for (const mode of ["preview", "live"] as const) {
		it("opens the same per-tab actions through right-click, dots and keyboard in " + mode, async function () {
			const file = "Tab context actions " + mode + ".md";
			await seedAndOpenNote(file, deck("tab-context-" + mode, 3), { mode, overwriteExisting: true });
			await mount(file, mode, 3, 620);
			const tab = $(nav + ' [role="tab"][data-position="2"]');
			const dots = $(nav + ' .mica-tab-chip[data-mica-idx="1"] button[aria-label="Tab actions"]');
			const copyLabel = "Copy tab “Asset families” contents";
			await tab.moveTo();
			await dots.click();
			const expected = await tabMenuTitles(copyLabel);
			expect(expected.includes("Rename")).toBe(mode === "live");
			await dismissTabMenu(copyLabel);

			await tab.click({ button: "right" });
			expect(await tabMenuTitles(copyLabel)).toEqual(expected);
			expect(await tab.getAttribute("aria-selected")).toBe("false");
			await dismissTabMenu(copyLabel);
			expect(await tab.isFocused()).toBe(true);

			await tab.click();
			await browser.execute(
				(button) => {
					button.focus({ preventScroll: true });
					button.addEventListener("keydown", function recordTabShortcut(event: KeyboardEvent) {
						if (event.key !== "F10" || !event.shiftKey) return;
						button.dataset.fixtureTabShortcut = String(event.isTrusted && event.defaultPrevented);
						button.removeEventListener("keydown", recordTabShortcut);
					});
				},
				await tab.getElement(),
			);
			expect(await tab.isFocused()).toBe(true);
			await browser.keys([Key.Shift, Key.F10]);
			expect(await tab.getAttribute("data-fixture-tab-shortcut")).toBe("true");
			expect(await tabMenuTitles(copyLabel)).toEqual(expected);
			await dismissTabMenu(copyLabel);
		});

		it("copies the current tab from the group actions without changing the note in " + mode, async function () {
			const file = "Tab copy scopes " + mode + ".md";
			const source = [
				"Outside the block.",
				"",
				"```mica id=tab-copy-" + mode,
				"Top-level context.",
				"",
				":::tabs Copy scopes",
				":::tab Start",
				"First **payload**.",
				":::",
				":::tab Destination",
				"Second \`payload\`.",
				"  Keep authored spacing.",
				":::",
				":::",
				"```",
				"",
			].join("\n");
			await seedAndOpenNote(file, source, { mode, overwriteExisting: true });
			await mount(file, mode, 2, 620);
			const group = root + " .mica-tab-nav-sticky";
			const chooserLabel = "Copy tab or tab group…";
			const chooser = $(group + ' button[data-mica-action="copy-tabs"]');
			const overflow = $(group + ' button[data-mica-overflow-actions~="copy-tabs"]');
			const showCopyChoices = async (withKeyboard = false): Promise<void> => {
				await $(group).moveTo();
				const isDirect = await chooser.isDisplayed();
				const trigger = isDirect ? chooser : overflow;
				if (withKeyboard) {
					await browser.execute((button) => button.focus(), await trigger.getElement());
					expect(await trigger.isFocused()).toBe(true);
					await browser.keys(Key.Enter);
				} else await trigger.click();
				if (!isDirect) await clickLatestMenuItem(chooserLabel);
			};
			const head = root + " .mica-head";
			const copyExisting = async (selector: string, id: string, label: string) => {
				const direct = $(selector + ' button[data-mica-action="' + id + '"]');
				await $(selector).moveTo();
				if (await direct.isDisplayed()) {
					await browser.execute((button) => button.focus(), await direct.getElement());
					await browser.keys(Key.Enter);
				} else {
					await $(selector + ' button[data-mica-overflow-actions~="' + id + '"]').click();
					await clickLatestMenuItem(label);
				}
			};
			const copied = await captureClipboardWrites(async () => {
				await showCopyChoices();
				await clickLatestMenuItem("Copy tab “Start” contents");
				await $(nav + ' [role="tab"][data-position="2"]').click();
				await showCopyChoices(true);
				await clickLatestMenuItem("Copy tab “Destination” contents");
				await showCopyChoices();
				await clickLatestMenuItem("Copy tab group contents");
				await copyExisting(head, "copy-block", "Copy block contents");
			});
			const [start, destination, groupCopy, blockCopy] = copied;
			expect(copied).toHaveLength(4);
			expect(start).toBe("First **payload**.\n");
			expect(destination).toBe("Second `payload`.\n  Keep authored spacing.\n");
			expect(groupCopy).toBe(start + destination);
			expect(blockCopy).toBe("Top-level context.\n\n" + groupCopy);
			for (const button of await $$(root + ' button[data-mica-action="copy-tab"]')) {
				expect(await button.isDisplayed()).toBe(false);
			}
			expect(await $(nav + ' [role="tab"][aria-selected="true"]').getText()).toBe("Destination");
			expect(await browser.executeObsidian(({ app }, filePath) => app.vault.adapter.read(filePath), file)).toBe(
				source,
			);
		});
	}
	for (const mode of ["preview", "live"] as const) {
		it("reaches a late duplicate by title and position in " + mode, async function () {
			const file = "TabDeck-" + mode + ".md";
			const source = deck("nav-" + mode, 14);
			await seedAndOpenNote(file, source, { mode, overwriteExisting: true });
			await mount(file, mode, 14, 620);
			const start = await geometry();
			expect(start.overflow).toBe(true);
			expect(start.hit).toBe(true);
			expect(start.number).toContain("14");
			expect(start.paired).toBe(true);
			await $(control).click();
			await $(picker + " input").waitForDisplayed();
			await browser.keys("lighting");
			await browser.waitUntil(() =>
				browser.executeObsidian(
					(_, modal) =>
						Array.from(document.querySelectorAll(modal + " .mica-tab-choice"))
							.map((el) => el.getAttribute("data-position"))
							.join() === "9,14",
					picker,
				),
			);
			expect((await geometry()).panel).toContain("Panel 1 content");
			await browser.keys("ArrowDown");
			await browser.keys("Enter");
			await $(picker).waitForExist({ reverse: true });
			await browser.waitUntil(
				async () => {
					const state = await geometry();
					return state.visible && state.focus === "tab" && state.panel?.includes("Panel 14 content");
				},
				{ timeoutMsg: "Selection did not reveal the last label and focus its tab" },
			);
			expect((await geometry()).paired).toBe(true);
			await browser.executeObsidian((_, selector) => {
				document.querySelector<HTMLElement>(selector)!.style.width = "360px";
			}, root);
			await browser.waitUntil(async () => (await geometry()).visible);
			await $(control).click();
			await $(picker + " input").waitForDisplayed();
			await browser.keys("no such title");
			await browser.keys("Escape");
			await $(picker).waitForExist({ reverse: true });
			await browser.waitUntil(async () => (await geometry()).focus === "picker");
			expect((await geometry()).panel).toContain("Panel 14 content");
			const after = await browser.executeObsidian(async ({ app, obsidian }, path) => {
				const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
				if (view?.file?.path !== path) throw new Error("Lost the original note");
				return [await app.vault.read(view.file), view.getViewData()];
			}, file);
			expect(after).toEqual([source, source]);
		});
	}

	it("can browse beyond a full page, jump directly by number, and navigate the strip without a mouse", async function () {
		const file = "TabMany.md";
		await seedAndOpenNote(file, deck("nav-many", 125), { mode: "preview", overwriteExisting: true });
		await mount(file, "preview", 125, 390);
		await browser.executeObsidian(
			(_, selector) =>
				document.querySelector<HTMLElement>(selector + ' [role="tab"][aria-selected="true"]')!.focus(),
			root,
		);
		await browser.keys("Tab");
		expect((await geometry()).focus).toBe("picker");
		await browser.keys("Enter");
		const next = picker + ' [data-mica-page="next"]';
		const previous = picker + ' [data-mica-page="previous"]';
		await $(next).click();
		await $(picker + ' [data-position="61"]').waitForDisplayed();
		await $(next).click();
		await $(picker + ' [data-position="125"]').waitForDisplayed();
		await $(previous).click();
		await $(picker + ' [data-position="61"]').waitForDisplayed();
		await $(picker + " input").setValue("#104");
		await $(picker + ' [data-position="104"]').waitForDisplayed();
		await browser.keys("Enter");
		await $(picker).waitForExist({ reverse: true });
		expect((await geometry()).panel).toContain("Panel 104 content");
		for (const [key, position] of [
			["End", 125],
			["ArrowRight", 1],
			["ArrowLeft", 125],
			["Home", 1],
		] as const) {
			await browser.keys(key);
			const state = await geometry();
			expect(state.panel).toContain("Panel " + position + " content");
			expect(state.focus).toBe("tab");
			expect(state.visible).toBe(true);
		}
	});

	it("keeps one active panel when switching to a side index or narrowing the pane", async function () {
		const file = "TabIndex.md";
		const source = deck("nav-index", 14);
		await seedAndOpenNote(file, source, { mode: "live", overwriteExisting: true });
		await withDeckPane(async (wide) => {
			await mount(file, "live", 14, 750);

			if (!wide) {
				expect(await $(toggle).isDisplayed()).toBe(false);
				expect((await geometry()).hit).toBe(true);
				return;
			}
			await showIndex();
			const fronts = () =>
				browser.executeObsidian((_, selector) => {
					const group = document.querySelector<HTMLElement>(selector)!;
					const column = group.querySelector<HTMLElement>('[role="tablist"]')!;
					const active = group.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')!;
					const panel = group.querySelector<HTMLElement>(".mica-tab-panel.is-active")!;
					const box = column.getBoundingClientRect(),
						item = active.getBoundingClientRect();
					return {
						beside: box.right <= panel.getBoundingClientRect().left + 1,
						visible: item.top >= box.top - 1 && item.bottom <= box.bottom + 1,
						count: group.querySelectorAll('[role="tablist"]').length,
						axis: column.dataset.axis,
					};
				}, root);
			expect(await fronts()).toEqual({ beside: true, visible: true, count: 1, axis: "y" });
			await $(nav + ' [aria-selected="true"]').click();
			await browser.executeObsidian(
				(_, selector) =>
					document.querySelector<HTMLButtonElement>(selector + ' [aria-selected="true"]')!.focus(),
				nav,
			);
			await browser.keys("End");
			expect((await geometry()).panel).toContain("Panel 14 content");
			expect((await fronts()).visible).toBe(true);
			await browser.keys("ArrowUp");
			expect((await geometry()).panel).toContain("Panel 13 content");
			await mount(file, "live", 14, 330);
			await browser.waitUntil(async () => (await $(nav).getAttribute("aria-orientation")) === "horizontal");
			expect((await geometry()).visible).toBe(true);
			expect((await geometry()).panel).toContain("Panel 13 content");
			await mount(file, "live", 14, 750);
			await browser.waitUntil(async () => (await $(nav).getAttribute("aria-orientation")) === "vertical");
			expect((await fronts()).visible).toBe(true);
			await $(toggle).click();
			expect(await $(nav).getAttribute("aria-orientation")).toBe("horizontal");
			expect(
				await browser.executeObsidian(({ app, obsidian }) =>
					app.workspace.getActiveViewOfType(obsidian.MarkdownView)?.getViewData(),
				),
			).toBe(source);
		});
	});

	it("reorders tabs along the visible axis and commits their associated panels", async function () {
		const file = "Reorder deck.md";
		const source = deck("nav-reorder", 5);
		await seedAndOpenNote(file, source, { mode: "live", overwriteExisting: true });
		await withDeckPane(async (wide) => {
			await mount(file, "live", 5, 750);

			if (wide) await showIndex();
			await centerList();
			const points = await browser.executeObsidian(
				(_, q, vertical) => {
					const [first, second] = Array.from(
						document.querySelectorAll<HTMLElement>(q + " .mica-tab-chip"),
						(chip) => chip.getBoundingClientRect(),
					);
					const grip = document.querySelector(q + " .mica-tab-grip")!.getBoundingClientRect();
					const touch = matchMedia("(any-pointer: coarse)").matches;
					const start = touch
						? { x: Math.round(grip.x + grip.width / 2), y: Math.round(grip.y + grip.height / 2) }
						: { x: Math.round(first.left + 8), y: Math.round(first.top + first.height / 2) };
					const end = vertical
						? { x: Math.round(second.left + second.width / 2), y: Math.round(second.bottom + 1) }
						: { x: Math.round(second.right + 1), y: start.y };
					return { start, end, touch };
				},
				nav,
				wide,
			);
			await browser
				.action("pointer", {
					id: "reorder-tabs",
					parameters: { pointerType: points.touch ? "touch" : "mouse" },
				})
				.move(points.start)
				.down()
				.move({ ...points.end, duration: 300 })
				.up()
				.perform();
			const panelOrder = async () =>
				browser.executeObsidian(async ({ app, obsidian }) => {
					const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView)!;
					if (!view.file) return false;
					const disk = await app.vault.read(view.file);
					const editor = view.getViewData();
					return (
						editor === disk &&
						/tab: Asset families\s+Panel 2 content\s+tab: Overview\s+Panel 1 content/.test(editor)
					);
				});
			await browser.waitUntil(panelOrder, {
				timeout: 8500,
				timeoutMsg: "The visual reorder did not commit intact tab content to both editor and disk",
			});
		});
	});

	it("uses the visible insertion gap after a wheel scroll during a tab drag", async function () {
		await withDeckPane(async (wide) => {
			const axes = wide ? ["row", "side", "side-to-row"] : ["row"];
			for (const axis of axes) {
				const side = axis === "side";
				const file = "Rail drag " + axis + ".md";
				const source = deck("drag-" + axis, 32);
				await seedAndOpenNote(file, source, { mode: "live", overwriteExisting: true });
				await mount(file, "live", 32, 750);
				if (axis !== "row") await showIndex();
				const measure = (verticalAxis = side) =>
					browser.executeObsidian(
						(_, q, vertical) => {
							const list = document.querySelector<HTMLElement>(q)!;
							const chips = list.querySelectorAll<HTMLElement>(".mica-tab-chip");
							const first = chips[0].getBoundingClientRect(),
								eighth = chips[7].getBoundingClientRect();
							const edge = (box: DOMRect) => Math.round(vertical ? box.bottom : box.right);
							const start = {
								x: Math.round(first.left + 8),
								y: Math.round(first.top + first.height / 2),
							};
							const gap = vertical
								? { x: Math.round(first.left + first.width / 2), y: edge(first) + 1 }
								: { x: edge(first) + 1, y: start.y };
							return {
								start,
								gap,
								delta: edge(eighth) - edge(first),
								target: edge(eighth),
								width: list.clientWidth,
								dragging: document.body.hasClass("mica-dnd-active"),
							};
						},
						nav,
						verticalAxis,
					);
				await centerList();
				await $(nav).waitForStable();
				let before = await measure(axis !== "row");
				// Hold the source over the next gap. Bring the eighth tab under
				// the same pointer and release without another pointermove.
				await browser
					.action("pointer", { id: "held-tab" })
					.move(before.start)
					.down()
					.move({ ...before.gap, duration: 220 })
					.perform(true);
				await browser.waitUntil(async () => (await measure()).dragging);
				if (axis === "side-to-row") {
					// Keep the pointer down across the real side-index breakpoint.
					// The same tab list now offers horizontal insertion targets.
					await mount(file, "live", 32, 430);
					await browser.waitUntil(
						async () => (await $(nav).getAttribute("aria-orientation")) === "horizontal",
					);
					await centerList();
					await $(nav).waitForStable();
					before = await measure();
					expect(before.dragging).toBe(true);
					await browser
						.action("pointer", { id: "held-tab" })
						.move({ ...before.gap, duration: 160 })
						.perform(true);
				}
				await browser
					.action("wheel")
					.scroll({ origin: $(nav), x: 0, y: 0, deltaX: 0, deltaY: before.delta, duration: 0 })
					.perform(true);
				const gap = side ? before.gap.y : before.gap.x;
				await browser.waitUntil(async () => Math.abs((await measure()).target + 1 - gap) <= 1, {
					timeout: 3300,
					timeoutMsg: "The eighth tab did not reach the held pointer in the " + axis,
				});
				if (wide && axis === "row") {
					// A toolbar can take more room while the pointer is held. Its
					// resize must not pull the scrolled rail back to the active tab.
					await browser.executeObsidian((_, q) => {
						const tools = document.querySelector<HTMLElement>(q + " .mica-tab-nav-sticky")!;
						tools.style.paddingInlineEnd = parseFloat(getComputedStyle(tools).paddingInlineEnd) + 12 + "px";
					}, root);
					await $(nav).waitForStable();
					const after = await measure();
					expect(after.width).toBeLessThan(before.width);
					expect(Math.abs(after.target + 1 - gap)).toBeLessThanOrEqual(1);
				}
				await browser.waitUntil(
					() =>
						browser.executeObsidian(
							(_, vertical, position) => {
								const bar = document.querySelector(".mica-drop-indicator")?.getBoundingClientRect();
								return (
									!!bar &&
									Math.abs((vertical ? bar.y + bar.height / 2 : bar.x + bar.width / 2) - position) < 4
								);
							},
							side,
							gap,
						),
					{
						timeout: 2000,
						timeoutMsg: "Drop marker should follow the visible gap after scrolling in " + axis,
					},
				);
				await browser.action("pointer", { id: "held-tab" }).up().perform();
				await browser.waitUntil(
					() =>
						browser.executeObsidian(async ({ app, obsidian }) => {
							const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView)!;
							const editor = view.getViewData();
							return (
								!!view.file &&
								editor === (await app.vault.read(view.file)) &&
								/tab: Challenge 8\s+Panel 8 content\s+tab: Overview\s+Panel 1 content\s+tab: Lighting\s+Panel 9 content/.test(
									editor,
								)
							);
						}),
					{ timeout: 5500, timeoutMsg: "The drop missed the visible gap after tab 8 in the " + axis },
				);
			}
		});
	});

	it("does not substitute a tab gap that moves under pointerup before repaint", async function () {
		await withDeckPane(async () => {
			const file = "Tab gap changes during release.md";
			const source = deck("release-gap-race", 24)
				.replace("tab: Overview", "tab: One")
				.replace("tab: Asset families", "tab: Two")
				.replace("tab: Style and presentation", "tab: Three")
				.replace("tab: Rig patterns", "tab: Four");
			await seedAndOpenNote(file, source, { mode: "live", overwriteExisting: true });
			await mount(file, "live", 24, 750);
			await centerList();
			await $(nav).waitForStable();
			const points = await browser.executeObsidian((_, q) => {
				const list = document.querySelector<HTMLElement>(q)!;
				const chips = list.querySelectorAll(".mica-tab-chip");
				const rect = (i: number) => chips[i].getBoundingClientRect();
				const gap = (i: number) => (rect(i).right + rect(i + 1).left) / 2;
				const first = rect(0);
				const from = { x: Math.round(first.left + 12), y: Math.round(first.top + first.height / 2) };
				const to = { x: Math.round(gap(1)), y: from.y };
				const edge = list.getBoundingClientRect();
				if (to.x >= edge.left + list.clientLeft + list.clientWidth - 3)
					throw new Error("Second gap is not visible");
				const probe = { recorder: new AbortController(), shift: 0, next: NaN };
				(window as Window & { micaReleaseProbe?: typeof probe }).micaReleaseProbe = probe;
				// Register before the native press installs the plugin's window
				// capture listener. The layout moves in the same release event,
				// with no opportunity to paint the replacement offer first.
				window.addEventListener(
					"pointerup",
					() => {
						const previous = list.scrollLeft;
						const shift = gap(2) - gap(1);
						list.scrollLeft += shift;
						probe.shift = list.scrollLeft - previous;
						probe.next = gap(2);
					},
					{ capture: true, once: true, signal: probe.recorder.signal },
				);
				return { from, to };
			}, nav);
			try {
				const pointer = () => browser.action("pointer", { id: "tab-release-race" });
				await pointer()
					.move(points.from)
					.down()
					.move({ ...points.to, duration: 145 })
					.perform(true);
				await browser.waitUntil(() =>
					browser.executeObsidian((_, x) => {
						const box = document.querySelector(".mica-drop-indicator")?.getBoundingClientRect();
						return !!box?.height && Math.abs(box.left + box.width / 2 - x) < 3;
					}, points.to.x),
				);
				await pointer().up().perform();
				const verdict = await browser.executeObsidian(
					async ({ app, obsidian }, path, exact) => {
						const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
						const file = app.vault.getFileByPath(path);
						const probe = (window as Window & { micaReleaseProbe?: { shift: number; next: number } })
							.micaReleaseProbe;
						return {
							shift: probe?.shift ?? 0,
							next: probe?.next ?? NaN,
							editor: view?.file?.path === path && view.editor.getValue() === exact,
							disk: !!file && (await app.vault.read(file)) === exact,
						};
					},
					file,
					source,
				);
				expect(verdict.shift).toBeGreaterThan(10);
				expect(Math.abs(verdict.next - points.to.x)).toBeLessThan(3);
				expect(verdict.editor && verdict.disk).toBe(true);
			} finally {
				await browser.executeObsidian(() => {
					const state = window as Window & { micaReleaseProbe?: { recorder: AbortController } };
					state.micaReleaseProbe?.recorder.abort();
					delete state.micaReleaseProbe;
				});
			}
		});
	});

	it("only offers drops at visible row, side index and RTL tab boundaries", async function () {
		await withDeckPane(async (wide) => {
			const cases = wide ? ["tools", "row", "side", "rtl"] : ["tools", "row"];
			for (const axis of cases) {
				const side = axis === "side";
				const rtl = axis === "rtl";
				const file = "Clipped insertion " + axis + ".md";
				const original = deck("edge-" + axis, 32);
				await seedAndOpenNote(file, original, { mode: "live", overwriteExisting: true });
				await mount(file, "live", 32, 750);
				if (side) await showClippedIndex();
				if (rtl)
					await browser.executeObsidian((_, q) => {
						document.querySelector<HTMLElement>(q)!.dir = "rtl";
					}, root);
				await centerList();
				await $(nav).waitForStable();
				const start = await browser.executeObsidian((_, q) => {
					const first = document.querySelector(q + " .mica-tab-chip")!.getBoundingClientRect();
					return { x: Math.round(first.x + first.width / 2), y: Math.round(first.y + first.height / 2) };
				}, nav);
				const move = () => browser.action("pointer", { id: "edge-tab" });
				await move()
					.move(start)
					.down()
					.move({ ...start, x: start.x + 16, duration: 160 })
					.perform(true);
				await browser.waitUntil(() => browser.executeObsidian(() => document.body.hasClass("mica-dnd-active")));
				// Partially reveal tab 18. Its real trailing gap now sits under the
				// fixed tools or below the index. For RTL use a visible gap between
				// two unequal-width chips to distinguish logical and physical edges.
				const pos = await browser.executeObsidian(
					(_, q, vertical, reverse) => {
						const rail = document.querySelector<HTMLElement>(q)!;
						const box = rail.getBoundingClientRect();
						const chips = rail.querySelectorAll(".mica-tab-chip");
						const left = box.left + rail.clientLeft;
						const top = box.top + rail.clientTop;
						const edge = vertical ? top + rail.clientHeight : reverse ? left : left + rail.clientWidth;
						if (vertical) rail.scrollTop += chips[17].getBoundingClientRect().bottom - edge - 6;
						else if (!reverse) rail.scrollLeft += chips[17].getBoundingClientRect().right - edge - 6;
						const point = (p: number) =>
							vertical
								? { x: Math.round(left + rail.clientWidth / 2), y: Math.round(p) }
								: { x: Math.round(p), y: Math.round(top + rail.clientHeight / 2) };
						const last = chips[17].getBoundingClientRect();
						const middle =
							(chips[1].getBoundingClientRect().left + chips[2].getBoundingClientRect().right) / 2;
						return {
							edge,
							outside: point(edge + (reverse ? -5 : 5)),
							inside: point(reverse ? middle : edge - 4),
							middle,
							clipped: vertical
								? last.top < edge && last.bottom > edge
								: last.left < edge && last.right > edge,
						};
					},
					nav,
					side,
					rtl,
				);
				if (!rtl) expect(pos.clipped).toBe(true);
				const marker = () =>
					browser.executeObsidian((_, vertical) => {
						const bar = document.querySelector(".mica-drop-indicator")?.getBoundingClientRect();
						if (!bar || !bar.width || !bar.height) return null;
						return vertical ? bar.bottom : bar.right;
					}, side);
				await move()
					.move({ ...pos.outside, duration: 180 })
					.perform(true);
				expect(await marker()).toBeNull();
				if (axis !== "tools") {
					await move()
						.move({ ...pos.inside, duration: 100 })
						.perform(true);
					const end = await marker();
					expect(end).not.toBeNull();
					if (rtl) expect(Math.abs(end! - pos.middle)).toBeLessThan(3);
					else {
						expect(end!).toBeLessThanOrEqual(pos.edge);
						expect(end!).toBeGreaterThan(pos.edge - 4);
					}
				}
				await move().up().perform();
				const order = rtl
					? /tab: Asset families\s+Panel 2 content\s+tab: Overview\s+Panel 1 content\s+tab: Style/
					: /tab: Challenge 18\s+Panel 18 content\s+tab: Overview\s+Panel 1 content\s+tab: Challenge 19/;
				await browser.waitUntil(
					async () => {
						const content = await browser.executeObsidian(async ({ app, obsidian }) => {
							const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView)!;
							return view.file && view.getViewData() === (await app.vault.read(view.file))
								? view.getViewData()
								: "";
						});
						return axis === "tools" ? content === original : order.test(content);
					},
					{ timeout: 5500, timeoutMsg: "The drop did not match the visible marker in " + axis },
				);
			}
		});
	});

	it("respects nested tab-body and grid-cell caps before and during a drag", async () => {
		await withDeckPane(async () => {
			for (const mode of ["behind", "moves", "visible", "cell-moves"]) {
				const inCell = mode === "cell-moves";
				const moves = mode === "moves" || inCell;
				const path = "Nested rail " + mode + ".md";
				const source = [
					"---",
					"mica-id: " + crypto.randomUUID(),
					"---",
					"",
					"Opening.",
					"",
					"```mica id=nested-rail-" + mode,
					":::tabs",
					":::tab Outer",
					...(inCell ? [":::grid {cols=1}", ":::cell"] : []),
					":::tabs",
					...["First", "Second", "Third"].map((title) => `:::tab ${title}\n${title} contents.\n:::`),
					":::",
					"",
					...Array.from({ length: 18 }, (_, i) => "Line " + i + ".\n"),
					...(inCell ? [":::", ":::"] : []),
					":::",
					":::tab Other",
					"Other contents.",
					":::",
					":::",
					"```",
					"",
					"End.",
				].join("\n");
				await seedAndOpenNote(path, source, { mode: "live", overwriteExisting: true });
				await mount(path, "live", 5, 750);
				const rail = root + " .mica-tab-body .mica-tab-nav";
				await browser.executeObsidian((_, q) => {
					const block = document.querySelector<HTMLElement>(q)!;
					block.style.setProperty("--mica-content-max-height", "180px");
					block.scrollIntoView({ block: "center", behavior: "instant" });
				}, root);
				await $(rail).waitForStable();
				const points = await browser.executeObsidian(
					(_, q, scenario, scrolling, cell) => {
						const list = document.querySelector<HTMLElement>(q)!;
						const body = list.closest<HTMLElement>(cell ? ".mica-cell" : ".mica-tab-body")!;
						const cap = body.getBoundingClientRect().top;
						const chips = list.querySelectorAll<HTMLElement>(".mica-tab-chip");
						// Put the cap through the middle of a chip. The same chip now
						// has one visibly hittable portion and one behind the cap.
						if (!scrolling) body.scrollTop += chips[0].getBoundingClientRect().top - cap + 13;
						const first = chips[0].getBoundingClientRect(),
							second = chips[1].getBoundingClientRect();
						const y = Math.round((Math.max(first.top, cap) + first.bottom) / 2);
						const start = { x: Math.round(first.left + 15), y };
						const target = {
							x: Math.round(second.right - 18),
							y: scenario === "behind" ? Math.round(cap - 4) : y,
						};
						const hit = ({ x, y }: typeof start) =>
							document.elementFromPoint(x, y)?.closest(".mica-tab-chip");
						if (
							hit(start) !== chips[0] ||
							target.y < second.top ||
							target.y > second.bottom ||
							(scenario === "behind" ? !!hit(target) : hit(target) !== chips[1])
						)
							throw Error("The capped rail did not expose the intended target in " + scenario);
						return { start, target, cap };
					},
					rail,
					mode,
					moves,
					inCell,
				);
				const pointer = () => browser.action("pointer", { id: "nested-tab" });
				await pointer()
					.move(points.start)
					.down()
					.move({ ...points.target, duration: 160 })
					.perform(true);
				if (moves)
					await browser.executeObsidian(
						(_, q, cell) => {
							const list = document.querySelector<HTMLElement>(q)!;
							const body = list.closest<HTMLElement>(cell ? ".mica-cell" : ".mica-tab-body")!;
							body.scrollTop +=
								list.getBoundingClientRect().bottom - body.getBoundingClientRect().top + 6;
						},
						rail,
						inCell,
					);
				// Hold beyond the actual spring activation interval, without a
				// pointermove to disguise a missing scroll invalidation.
				await pointer().pause(450).perform(true);
				const positive = mode === "visible";
				const seen = await browser.executeObsidian(
					(_, q, p) => {
						const list = document.querySelector<HTMLElement>(q)!;
						const bar = document.querySelector(".mica-drop-indicator")?.getBoundingClientRect();
						return {
							drag: document.body.hasClass("mica-dnd-active"),
							hit: !!document.elementFromPoint(p.x, p.y)?.closest(".mica-tab-chip"),
							active: list.querySelector(".mica-tab-btn.is-active")?.textContent?.trim(),
							marker: bar?.width ? bar.top : null,
						};
					},
					rail,
					points.target,
				);
				expect(seen.drag).toBe(true);
				expect(seen.hit).toBe(positive);
				expect(seen.active).toBe(positive ? "Second" : "First");
				if (positive) expect(seen.marker).toBeGreaterThanOrEqual(points.cap);
				else expect(seen.marker).toBeNull();
				await pointer().up().perform();
				await browser.waitUntil(
					() =>
						browser.executeObsidian(
							async ({ app, obsidian }, before, moved) => {
								const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView)!;
								const editor = view.getViewData();
								if (!view.file || editor !== (await app.vault.read(view.file))) return false;
								return moved
									? /:::tab Second\s+Second contents\.\s+:::\s+:::tab First\s+First contents\./.test(
											editor,
										)
									: editor === before;
							},
							source,
							positive,
						),
					{
						timeout: 5500,
						timeoutMsg: "The committed nested order did not match the visible marker in " + mode,
					},
				);
			}
		});
	});

	it("spring-loads only visible tab targets when dragging across a clipped index", async function () {
		await withDeckPane(async (wide) => {
			const path = "Clipped spring targets.md";
			await seedAndOpenNote(path, deck("spring-target", 32), { mode: "live", overwriteExisting: true });
			await mount(path, "live", 32, 750);
			if (wide) await showClippedIndex();
			await centerList();
			// A clipped chip still has a DOM rectangle. Hold over that rectangle
			// outside the rail, then over a visibly hit-testable chip in the rail.
			const points = await browser.executeObsidian((_, q) => {
				const rail = document.querySelector<HTMLElement>(q)!;
				const bounds = rail.getBoundingClientRect();
				const vertical = rail.getAttribute("aria-orientation") === "vertical";
				const chips = Array.from(rail.querySelectorAll<HTMLElement>(".mica-tab-chip"));
				const boxes = chips.map((el) => el.getBoundingClientRect());
				const first = boxes[0];
				const start = { x: Math.round(first.left + 8), y: Math.round(first.top + first.height / 2) };
				const hidden = boxes.findIndex((r) => (vertical ? r.top >= bounds.bottom : r.left >= bounds.right));
				if (hidden < 2) throw new Error("Expected both visible and fully clipped tab chips");
				const point = (r: DOMRect) => ({
					x: Math.round(r.left + Math.min(r.width / 2, 16)),
					y: Math.round(r.top + r.height / 2),
				});
				const visible = point(boxes[1]),
					clipped = point(boxes[hidden]);
				const hit = ({ x, y }: typeof visible) => document.elementFromPoint(x, y)?.closest(".mica-tab-chip");
				if (hit(visible) !== chips[1] || hit(clipped) || clipped.x >= innerWidth || clipped.y >= innerHeight)
					throw new Error("The native fixture needs one visible and one clipped target inside the window");
				return { start, visible, clipped };
			}, nav);
			const selection = () =>
				browser.executeObsidian((_, q) => {
					const rail = document.querySelector(q)!;
					return {
						dragging: document.body.hasClass("mica-dnd-active"),
						selected: Array.from(rail.querySelectorAll(".mica-tab-btn")).findIndex((el) =>
							el.classList.contains("is-active"),
						),
					};
				}, nav);
			const pointer = () => browser.action("pointer", { id: "clipped-spring" });
			await pointer()
				.move(points.start)
				.down()
				.move({ ...points.clipped, duration: 140 })
				.pause(450)
				.perform(true);
			expect(await selection()).toEqual({ dragging: true, selected: 0 });
			await pointer()
				.move({ ...points.visible, duration: 100 })
				.perform(true);
			await browser.waitUntil(async () => (await selection()).selected === 1, {
				timeoutMsg: "A visible chip did not switch panels while dragging",
			});
			await browser.keys("Escape");
		});
	});
	it("accepts a touch swipe on a tab label without moving a tab", async function () {
		const file = "Touch navigation.md";
		const source = deck("touch-nav", 32);
		await seedAndOpenNote(file, source, { mode: "live", overwriteExisting: true });
		await withDeckPane(async (wide) => {
			await mount(file, "live", 32, 750);

			const side = wide;
			if (side) await showIndex();
			await centerList();
			const swipe = await browser.executeObsidian(
				(_, selector, vertical) => {
					const list = document.querySelector<HTMLElement>(selector)!;
					const rect = list.getBoundingClientRect();
					const labels = Array.from(list.querySelectorAll<HTMLElement>(".mica-tab-title"), (el) =>
						el.getBoundingClientRect(),
					);
					const label = labels
						.filter(
							(box) =>
								box.right <= Math.min(rect.right, innerWidth - 5) &&
								box.left >= Math.max(rect.left, 5) &&
								box.top >= Math.max(rect.top, 5) &&
								box.bottom <= Math.min(rect.bottom, innerHeight - 10),
						)
						.at(-1)!;
					const start = {
						x: Math.round(label.x + label.width / 2),
						y: Math.round(label.y + label.height / 2),
					};
					const end = {
						x: vertical ? start.x : Math.round(rect.x + 8),
						y: vertical ? Math.round(Math.max(8, rect.y + 8)) : start.y,
					};
					return { start, end };
				},
				nav,
				side,
			);
			await browser
				.action("pointer", { id: "touch-swipe", parameters: { pointerType: "touch" } })
				.move(swipe.start)
				.down()
				.move({ ...swipe.end, duration: 260 })
				.up()
				.perform();
			await browser.waitUntil(
				() =>
					browser.executeObsidian(
						(_, selector, vertical) => {
							const list = document.querySelector<HTMLElement>(selector);
							return list && (vertical ? list.scrollTop : list.scrollLeft) > 20;
						},
						nav,
						side,
					),
				{ timeout: 2800, timeoutMsg: "Touch dragged a tab instead of scrolling the list" },
			);
			expect(
				await browser.executeObsidian(async ({ app, obsidian }) => {
					const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView)!;
					return [view.getViewData(), await app.vault.read(view.file!)];
				}),
			).toEqual([source, source]);
		});
	});

	it("reserves the action gutter on the logical end in RTL", async function () {
		const file = "RTL tabs.md";
		await seedAndOpenNote(file, deck("rtl", 5), { mode: "live", overwriteExisting: true });
		await mount(file, "live", 5, 500);
		const box = await browser.executeObsidian((_, selector) => {
			const group = document.querySelector<HTMLElement>(selector)!;
			group.dir = "rtl";
			const first = group.querySelector<HTMLElement>(".mica-tab-chip")!;
			first.querySelector<HTMLElement>(".mica-tab-btn")!.focus();
			const menu = first
				.querySelector<HTMLElement>('[data-mica-responsive-role="overflow"]')!
				.getBoundingClientRect();
			const title = first.querySelector<HTMLElement>(".mica-tab-title")!.getBoundingClientRect();
			return { width: menu.width, left: title.left, right: menu.right };
		}, root);
		expect(box.width).toBeGreaterThan(0);
		expect(box.right).toBeLessThanOrEqual(box.left);
	});
	it("scrolls only the overflowing strip until its end, then lets the note scroll", async function () {
		const file = "TabWheel.md";
		const source = deck("nav-wheel", 14) + "\n\n" + "A paragraph after the deck.\n\n".repeat(70);
		await seedAndOpenNote(file, source, { mode: "preview", overwriteExisting: true });
		await mount(file, "preview", 14, 430);
		const selector = root + ' [role="tablist"]';
		const scroll = async (deltaY: number, deltaX = 0) => {
			await browser
				.action("wheel")
				.scroll({ origin: $(selector), x: 0, y: 0, deltaX, deltaY, duration: 0 })
				.perform();
		};
		const position = () =>
			browser.executeObsidian((_, strip) => {
				const nav = document.querySelector<HTMLElement>(strip)!;
				return { x: nav.scrollLeft, y: nav.getBoundingClientRect().top };
			}, selector);
		const origin = await position();
		await scroll(86);
		await browser.waitUntil(async () => (await position()).x > origin.x, {
			timeout: 2500,
			timeoutMsg: "The vertical wheel did not pan across tabs",
		});
		expect((await position()).y).toBe(origin.y);
		await scroll(-86);
		await browser.waitUntil(async () => (await position()).x === origin.x);
		await scroll(0, 92);
		await browser.waitUntil(async () => (await position()).x > origin.x);
		expect((await geometry()).panel).toContain("Panel 1 content");
		await browser.executeObsidian((_, strip) => {
			const nav = document.querySelector<HTMLElement>(strip)!;
			nav.scrollLeft = nav.scrollWidth;
		}, selector);
		await scroll(70);
		await browser.waitUntil(async () => (await position()).y < origin.y, {
			timeoutMsg: "The right edge trapped the note's scroll",
		});
	});
	for (const mode of ["preview", "live"] as const) {
		it("lets wheel momentum settle at both tab edges before releasing note scroll in " + mode, async function () {
			const file = "Tab wheel tail " + mode + ".md";
			const paragraph = "Scrollable text outside the group.\n\n";
			const source = paragraph.repeat(12) + deck("nav-wheel-tail-" + mode, 14) + "\n\n" + paragraph.repeat(16);
			await seedAndOpenNote(file, source, { mode, overwriteExisting: true });
			await mount(file, mode, 14, 430);
			await centerList();
			const position = () =>
				browser.executeObsidian((_, selector) => {
					const strip = document.querySelector<HTMLElement>(selector)!;
					const pane = strip.closest<HTMLElement>(".cm-scroller, .markdown-preview-view")!;
					return {
						x: strip.scrollLeft,
						end: strip.scrollWidth - strip.clientWidth,
						y: pane.scrollTop,
						endY: pane.scrollHeight - pane.clientHeight,
					};
				}, nav);
			const sweep = async (...ticks: number[]) => {
				const wheel = browser.action("wheel");
				for (const deltaY of ticks)
					wheel.scroll({ origin: $(nav), x: 0, y: 0, deltaX: 0, deltaY, duration: 0 });
				await wheel.perform();
			};
			const initial = await position();
			expect(initial.end).toBeGreaterThan(150);
			expect(initial.y).toBeGreaterThan(70);
			expect(initial.endY - initial.y).toBeGreaterThan(90);
			await sweep(5000, 52, 49);
			await browser.waitUntil(async () => Math.abs((await position()).x - initial.end) <= 1);
			expect((await position()).y).toBe(initial.y);
			await sweep(-5000, -50, -48, 32);
			await browser.waitUntil(async () => (await position()).x > 0 && (await position()).x < 90);
			expect((await position()).y).toBe(initial.y);
			await sweep(-5000, -54);
			await browser.waitUntil(async () => (await position()).x === 0);
			expect((await position()).y).toBe(initial.y);
			// A quiet gap ends the previous gesture. The next tick at the
			// edge should scroll the note, not re-arm the hold.
			await browser.pause(220);
			await sweep(-53);
			await browser.waitUntil(async () => (await position()).y < initial.y, {
				timeoutMsg: "A fresh wheel gesture could not leave the first tab",
			});
			const afterLeft = await position();
			await sweep(5000, 47);
			await browser.waitUntil(async () => Math.abs((await position()).x - initial.end) <= 1);
			expect((await position()).y).toBe(afterLeft.y);
			await browser.pause(220);
			await sweep(45);
			await browser.waitUntil(async () => (await position()).y > afterLeft.y, {
				timeoutMsg: "A fresh wheel gesture could not leave the last tab",
			});
			expect((await geometry()).panel).toContain("Panel 1 content");
		});
	}
	it("leaves vertical wheel input native on a tab strip that does not overflow", async function () {
		const file = "Tab wheel without overflow.md";
		await seedAndOpenNote(
			file,
			deck("nav-wheel-short", 2) + "\n\n" + "A paragraph after the deck.\n\n".repeat(40),
			{ mode: "preview", overwriteExisting: true },
		);
		await mount(file, "preview", 2, 620);
		expect((await geometry()).overflow).toBe(false);
		const noteScroll = () =>
			browser.executeObsidian(
				(_, selector) => document.querySelector(selector)!.closest(".markdown-preview-view")!.scrollTop,
				nav,
			);
		const before = await noteScroll();
		await browser
			.action("wheel")
			.scroll({ origin: $(nav), x: 0, y: 0, deltaX: 0, deltaY: 50, duration: 0 })
			.perform();
		await browser.waitUntil(async () => (await noteScroll()) > before);
	});
	it("keeps the jump control reachable with only five long labels in a narrow pane", async function () {
		const file = "TabNarrow.md";
		await seedAndOpenNote(file, deck("nav-narrow", 5), { mode: "live", overwriteExisting: true });
		await mount(file, "live", 5, 211);
		await browser.waitUntil(async () => (await geometry()).readable, {
			timeout: 2400,
			timeoutMsg: "The group tools consumed the selected label",
		});
		const narrow = await geometry();
		expect(narrow.overflow).toBe(true);
		expect(narrow.hit).toBe(true);
		expect(narrow.number).toContain("5");
		await $(control).click();
		await $(picker + ' .mica-tab-choice[data-position="5"]').click();
		await $(picker).waitForExist({ reverse: true });
		await browser.waitUntil(async () => (await geometry()).panel?.includes("Panel 5 content"));
	});
});
