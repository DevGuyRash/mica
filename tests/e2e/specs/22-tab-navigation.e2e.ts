import { $, browser, expect } from "@wdio/globals";
import { seedAndOpenNote, type NoteViewMode } from "../helpers";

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
	await $(toggle).click();
	await browser.waitUntil(async () => (await $(nav).getAttribute("aria-orientation")) === "vertical");
}
async function centerList() {
	await browser.executeObsidian((_, selector) => {
		document.querySelector(selector)!.scrollIntoView({ block: "center" });
	}, nav);
}

describe("Mica tab navigation", function () {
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
			const axes = wide ? ["row", "side"] : ["row"];
			for (const axis of axes) {
				const side = axis === "side";
				const file = "Rail drag " + axis + ".md";
				const source = deck("drag-" + axis, 32);
				await seedAndOpenNote(file, source, { mode: "live", overwriteExisting: true });
				await mount(file, "live", 32, 750);
				if (side) await showIndex();
				const measure = () =>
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
								dragging: document.body.hasClass("mica-dnd-active"),
							};
						},
						nav,
						side,
					);
				await centerList();
				const before = await measure();
				// Hold the source over the next gap. Bring the eighth tab under
				// the same pointer and release without another pointermove.
				await browser
					.action("pointer", { id: "held-tab" })
					.move(before.start)
					.down()
					.move({ ...before.gap, duration: 220 })
					.perform(true);
				await browser.waitUntil(async () => (await measure()).dragging);
				await browser
					.action("wheel")
					.scroll({ origin: $(nav), x: 0, y: 0, deltaX: 0, deltaY: before.delta, duration: 0 })
					.perform(true);
				const gap = side ? before.gap.y : before.gap.x;
				await browser.waitUntil(async () => Math.abs((await measure()).target + 1 - gap) <= 1, {
					timeout: 3300,
					timeoutMsg: "The eighth tab did not reach the held pointer in the " + axis,
				});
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

	it("spring-loads only visible tab targets when dragging across a clipped index", async function () {
		await withDeckPane(async (wide) => {
			const path = "Clipped spring targets.md";
			await seedAndOpenNote(path, deck("spring-target", 32), { mode: "live", overwriteExisting: true });
			await mount(path, "live", 32, 750);
			if (wide) await showIndex();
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
