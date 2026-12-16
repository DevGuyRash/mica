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
		await $(control).click();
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
		const reopen = await browser.executeObsidian(({ app }) => {
			const left = app.workspace.leftSplit;
			if (left.collapsed || innerWidth < 800) return false;
			left.collapse();
			return true;
		});
		try {
			await mount(file, "live", 14, 750);
			const toggle = root + ' [data-mica-action="tab-index"]';
			const nav = root + ' [role="tablist"]';
			if (await browser.executeObsidian(() => innerWidth < 800)) {
				expect(await $(toggle).isDisplayed()).toBe(false);
				expect((await geometry()).hit).toBe(true);
				return;
			}
			await $(toggle).waitForDisplayed({ timeout: 2400 });
			await $(toggle).click();
			await browser.waitUntil(async () => (await $(nav).getAttribute("aria-orientation")) === "vertical");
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
		} finally {
			if (reopen) await browser.executeObsidian(({ app }) => app.workspace.leftSplit.expand());
		}
	});

	it("reorders tabs along the visible axis and commits their associated panels", async function () {
		const file = "Reorder deck.md";
		const source = deck("nav-reorder", 5);
		await seedAndOpenNote(file, source, { mode: "live", overwriteExisting: true });
		const reopen = await browser.executeObsidian(({ app }) => {
			const left = app.workspace.leftSplit;
			if (left.collapsed || innerWidth < 800) return false;
			left.collapse();
			return true;
		});
		try {
			await mount(file, "live", 5, 750);
			const nav = root + ' [role="tablist"]';
			const toggle = root + ' [data-mica-action="tab-index"]';
			const showSide = await browser.executeObsidian(() => innerWidth >= 800);
			if (showSide) {
				await $(toggle).waitForDisplayed();
				await $(toggle).click();
				await browser.waitUntil(async () => (await $(nav).getAttribute("aria-orientation")) === "vertical");
			}
			const points = await browser.executeObsidian(
				(_, q, vertical) => {
					const [first, second] = Array.from(
						document.querySelectorAll<HTMLElement>(q + " .mica-tab-chip"),
						(chip) => chip.getBoundingClientRect(),
					);
					const start = { x: Math.round(first.left + 8), y: Math.round(first.top + first.height / 2) };
					const end = vertical
						? { x: Math.round(second.left + second.width / 2), y: Math.round(second.bottom + 1) }
						: { x: Math.round(second.right + 1), y: start.y };
					return { start, end };
				},
				nav,
				showSide,
			);
			await browser
				.action("pointer")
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
		} finally {
			if (reopen) await browser.executeObsidian(({ app }) => app.workspace.leftSplit.expand());
		}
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
