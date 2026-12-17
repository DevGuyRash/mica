import { $, browser, expect } from "@wdio/globals";
import { Key } from "webdriverio";
import { clickLatestMenuItem, seedAndOpenNote } from "../helpers";
import { exerciseTravelingNavigator, NESTED } from "../navigatorJourney";

const isMobileReplay = () => process.env.MICA_E2E_PROFILE === "mobile-replay";

const PANEL = '.mica-navpop[aria-label="Block navigator"]';
const control = (label: string) => $(`${PANEL} button[aria-label="${label}"]`);
const row = (label: string) => $(`${PANEL} .mica-nav-row[title="${label}"]`);
const bulk = (action: "collapse-all" | "expand-all") => $(`${PANEL} [data-mica-nav-action="${action}"]`);

async function openHeaderNavigator(block: string) {
	const head = block + " .mica-head";
	await $(head).waitForExist();
	await $(head).moveTo();
	const direct = $(head + ' [data-mica-action="navigator"]');
	if (await direct.isDisplayed()) await direct.click();
	else {
		await $(head + ' [data-mica-responsive-role="overflow"]').click();
		await clickLatestMenuItem("Block navigator");
	}
	await $(PANEL).waitForDisplayed();
}

describe("Mica navigator branches", function () {
	it("shows a distinct native SVG for each supported object kind", async function () {
		const block = '.mica-lp[data-mica-block-id="nav-kind-identities"]';
		const file = "Navigator object kinds.md";
		const source = [
			"````mica id=nav-kind-identities",
			...NESTED.slice(0, 2),
			"",
			"~~~css",
			".sample {color: teal}",
			"~~~",
			"",
			"> [!note] Example reminder",
			"> A callout in the same tab.",
			"",
			":::section",
			"A combined section.",
			":::",
			...NESTED.slice(2),
			"````",
		].join("\n");
		await seedAndOpenNote(file, source, { overwriteExisting: true });
		await openHeaderNavigator(block);
		const kinds = ["tabs", "tab", "grid", "cell", "section", "text", "code", "callout"];
		const shapes = await browser.executeObsidian(
			(_, panel, expected) =>
				expected.map((kind) => {
					const row = document.querySelector(panel + ` [data-mica-nav-kind="${kind}"]`);
					const glyph = row?.querySelector('.mica-nav-ico[aria-hidden="true"] > svg');
					return {
						name: row?.getAttribute("aria-description"),
						shape: glyph?.innerHTML,
						label: row?.querySelector(".mica-nav-label")?.textContent,
					};
				}),
			PANEL,
			kinds,
		);
		expect(shapes.map(({ name }) => name)).toEqual([
			"Tab group",
			"Tab",
			"Grid",
			"Grid cell",
			"Combined section",
			"Text section",
			"Code block",
			"Callout",
		]);
		expect(shapes.every(({ shape, label }) => Boolean(shape && label))).toBe(true);
		expect(new Set(shapes.map(({ shape }) => shape)).size).toBe(kinds.length);
		expect(shapes[6].label).toBe("css");
		await browser.keys("Escape");
		await $(PANEL).waitForExist({ reverse: true });
	});

	it("collapses descendants without revealing a different tab or changing the note", async function () {
		const file = "Navigator-branches.md";
		const block = '.mica-lp[data-mica-block-id="nav-branches"]';
		// The fixture already owns its identity so timed history setup cannot alter
		// the byte-for-byte comparison while the Navigator is open.
		const source = [
			"---",
			'mica-id: "018f7c36-8d5e-7ae6-9ac4-8b277363a0b4"',
			"---",
			"",
			"# Navigator",
			"",
			"```mica id=nav-branches",
			...NESTED,
			"```",
			"",
		].join("\n");
		await seedAndOpenNote(file, source, { overwriteExisting: true });
		await openHeaderNavigator(block);
		const archive = row("Archive");
		const draft = row("Draft");
		const final = row("Final");
		const active = async (text: string) =>
			browser.executeObsidian(
				(_, root, expected) =>
					Array.from(document.querySelectorAll(root + " .mica-region .mica-md")).some(
						(region) => region.getClientRects().length > 0 && region.textContent?.trim() === expected,
					),
				block,
				text,
			);
		expect(await control("Collapse Archive").isExisting()).toBe(true);
		await browser.waitUntil(() => active("Working details."), { timeoutMsg: "The initial tab never rendered" });
		expect(await row("Final details.").isDisplayed()).toBe(true);
		expect(await control("Collapse Empty").isExisting()).toBe(false);
		expect(await control("Collapse Final details.").isExisting()).toBe(false);

		await control("Collapse Draft").click();
		expect(await control("Expand Draft").getAttribute("aria-expanded")).toBe("false");
		expect(await row("Draft details.").isDisplayed()).toBe(false);
		expect(await row("Final details.").isDisplayed()).toBe(true);
		const branch = await control("Collapse Archive").getAttribute("aria-controls");
		expect(branch).toBeTruthy();
		await control("Collapse Archive").click();
		expect(await control("Expand Archive").getAttribute("aria-controls")).toBe(branch);
		expect(await browser.executeObsidian((_, id) => document.getElementById(id)?.hidden === true, branch!)).toBe(
			true,
		);
		expect(await archive.isDisplayed()).toBe(true);
		expect(await draft.isDisplayed()).toBe(false);
		expect(await final.isDisplayed()).toBe(false);
		expect(await row("Empty").isDisplayed()).toBe(true);
		expect(await active("Working details.")).toBe(true);

		await browser.executeObsidian((_, panel) => {
			document.querySelector<HTMLElement>(panel + ' .mica-nav-row[title="Archive"]')?.focus();
		}, PANEL);
		await browser.keys("ArrowDown");
		expect(await row("Empty").isFocused()).toBe(true);
		await browser.keys("ArrowUp");
		expect(await archive.isFocused()).toBe(true);
		await browser.keys("ArrowRight");
		expect(await control("Collapse Archive").getAttribute("aria-expanded")).toBe("true");
		expect(await draft.isDisplayed()).toBe(true);
		expect(await row("Draft details.").isDisplayed()).toBe(false);
		expect(await row("Final details.").isDisplayed()).toBe(true);
		await browser.keys("ArrowLeft");
		expect(await archive.isFocused()).toBe(true);
		expect(await draft.isDisplayed()).toBe(false);
		await browser.keys("End");
		expect(await row("Empty").isFocused()).toBe(true);

		await bulk("collapse-all").click();
		expect(await row("Working details.").isDisplayed()).toBe(false);
		expect(await row("Final details.").isDisplayed()).toBe(false);
		await control("Expand tabs").click();
		expect(await control("Expand Working").getAttribute("aria-expanded")).toBe("false");
		expect(await control("Expand Archive").getAttribute("aria-expanded")).toBe("false");
		expect(await row("Working details.").isDisplayed()).toBe(false);
		expect(await row("Final details.").isDisplayed()).toBe(false);
		await bulk("collapse-all").click();
		expect(await bulk("collapse-all").isFocused()).toBe(true);
		await browser.keys("Tab");
		expect(await bulk("expand-all").isFocused()).toBe(true);
		await browser.keys("Enter");
		expect(await row("Draft details.").isDisplayed()).toBe(true);
		await row("Final details.").click();
		await browser.waitUntil(() => active("Final details."), {
			timeoutMsg: "Navigator did not reveal the nested tab",
		});
		expect(await $(PANEL).isDisplayed()).toBe(true);
		await browser.keys("Escape");
		await $(PANEL).waitForExist({ reverse: true });
		expect(
			await browser.executeObsidian(async ({ app, obsidian }, path) => {
				const note = app.vault.getAbstractFileByPath(path);
				return note instanceof obsidian.TFile ? app.vault.read(note) : null;
			}, file),
		).toBe(source);
	});

	it("opens from the traveling Object navigator and resets branch visibility on reopen", async function () {
		await exerciseTravelingNavigator(isMobileReplay() ? "direct-touch" : "desktop");
	});

	it("does not reveal a child if its branch closes before the pointer is released", async function () {
		const block = '.mica-lp[data-mica-block-id="nav-held-child"]';
		await seedAndOpenNote(
			"Navigator-held-child.md",
			["# Navigator", "", "```mica id=nav-held-child", ...NESTED, "```", ""].join("\n"),
			{ overwriteExisting: true },
		);
		await openHeaderNavigator(block);
		await browser.executeObsidian((_, panel) => {
			document.querySelector<HTMLElement>(panel + ' .mica-nav-row[title="Archive"]')!.focus();
		}, PANEL);
		const pointer = () => browser.action("pointer", { id: "navigator-held-child" });
		try {
			await pointer()
				.move({ origin: await row("Final details.") })
				.down()
				.perform(true);
			await browser.action("key").down(Key.ArrowLeft).up(Key.ArrowLeft).perform(true);
			expect(await row("Final details.").isDisplayed()).toBe(false);
			await pointer().up().perform();
			expect(await $(PANEL + " .mica-nav-row.is-current").isExisting()).toBe(false);
			expect(await $(block + ' .mica-tab-btn[aria-selected="true"]').getText()).toBe("Working");
		} finally {
			await browser.releaseActions();
			await browser.keys("Escape");
		}
	});

	it("repositions an expanded navigator after resize while compact", async function () {
		const block = '.mica-lp[data-mica-block-id="nav-expand-resize"]';
		const shelves = Array.from({ length: 36 }, (_, i) => `\n\ntab: Shelf ${i + 1}\nDetails ${i + 1}.`).join("");
		await seedAndOpenNote(
			"Navigator-expand-resize.md",
			"# Navigator\n\n```mica id=nav-expand-resize" + shelves + "\n```\n",
			{ overwriteExisting: true },
		);
		await openHeaderNavigator(block);
		await bulk("collapse-all").click();
		const geometry = () =>
			browser.executeObsidian((_, selector) => {
				const panel = document.querySelector<HTMLElement>(selector)!;
				const rect = panel.getBoundingClientRect();
				const viewport = visualViewport;
				const top = viewport?.offsetTop ?? 0;
				const height = viewport?.height ?? innerHeight;
				return { top: rect.top, bottom: rect.bottom, viewportTop: top, viewportBottom: top + height };
			}, PANEL);
		await browser.executeObsidian((_, root) => {
			const card = document.querySelector<HTMLElement>(root)!;
			card.style.transform = `translateY(${Math.round(innerHeight * 0.36)}px)`;
			window.dispatchEvent(new Event("resize"));
		}, block);
		const compact = await geometry();
		expect(compact.top - compact.viewportTop).toBeGreaterThan(70);
		await bulk("expand-all").click();
		await browser.executeObsidian(
			() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
		);
		const expanded = await geometry();
		expect(expanded.bottom).toBeLessThanOrEqual(expanded.viewportBottom);
		const lastReachable = await browser.executeObsidian((_, selector) => {
			const tree = document.querySelector<HTMLElement>(selector + " .mica-nav-list")!;
			tree.scrollTop = tree.scrollHeight;
			const last = tree.querySelector<HTMLElement>('.mica-nav-row[title="Details 36."]')!;
			const rect = last.getBoundingClientRect();
			return last.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
		}, PANEL);
		expect(lastReachable).toBe(true);
		await browser.keys("Escape");
		await $(PANEL).waitForExist({ reverse: true });
	});

	it("keeps the note folded and reorders a visible branch without targeting hidden descendants", async function () {
		const block = '.mica-lp[data-mica-block-id="nav-folded-reorder"]';
		const file = "Navigator-folded-reorder.md";
		const north = "tab: North\nFirst.";
		const south = "tab: South\nSecond.";
		const west = "tab: West\nThird.";
		const header =
			'---\nmica-id: "018f7c36-8d5e-7ae6-9ac4-8b277363a0b5"\n---\n\n# Navigator\n\n```mica id=nav-folded-reorder\n';
		const source = [header + north, south, west].join("\n\n") + "\n```\n";
		await seedAndOpenNote(file, source, { overwriteExisting: true });
		const strip = block + " .mica-tab-nav-sticky";
		await $(strip).moveTo();
		const fold = $(strip + ' [data-mica-action="fold"]');
		if (await fold.isDisplayed()) await fold.click();
		else {
			await $(strip + ' [data-mica-actions~="fold"]').click();
			await clickLatestMenuItem("Fold this tab group");
		}
		const folded = $(block + " .mica-fold-bar");
		await folded.waitForDisplayed();
		await openHeaderNavigator(block);
		await bulk("collapse-all").click();
		await bulk("expand-all").click();
		await control("Collapse North").click();
		await control("Collapse West").click();
		expect(await folded.isDisplayed()).toBe(true);
		expect(await row("First.").isDisplayed()).toBe(false);
		expect(await row("Third.").isDisplayed()).toBe(false);
		const pointer = () => browser.action("pointer", { id: "navigator-reorder-branch" });
		const read = () =>
			browser.executeObsidian(async ({ app, obsidian }, path) => {
				const note = app.vault.getAbstractFileByPath(path);
				return note instanceof obsidian.TFile ? app.vault.read(note) : null;
			}, file);
		expect(await read()).toBe(source);
		try {
			const target = await browser.executeObsidian((_, selector) => {
				const rect = document.querySelector(selector + ' .mica-nav-row[title="West"]')!.getBoundingClientRect();
				return { x: Math.round(rect.x + rect.width / 2), y: Math.floor(rect.bottom - 2) };
			}, PANEL);
			await pointer()
				.move({ origin: await row("North") })
				.down()
				.perform(true);
			await pointer()
				.move({ ...target, duration: 120 })
				.perform(true);
			expect(await row("West").getAttribute("class")).toContain("mica-nav-dropafter");
			await pointer().up().perform();
			const expected = [header + south, west, north].join("\n\n") + "\n```\n";
			await browser.waitUntil(async () => (await read()) !== source, {
				timeoutMsg: "The visible West drop did not change the note",
			});
			expect((await read())?.split("\n").filter(Boolean)).toEqual(expected.split("\n").filter(Boolean));
			await $(PANEL).waitForExist({ reverse: true });
		} finally {
			await browser.releaseActions();
		}
	});

	it("does not reorder when the marked row scrolls outside the list during a drag", async function () {
		const block = '.mica-lp[data-mica-block-id="nav-scroll-during-drag"]';
		const file = "Navigator-scroll-during-drag.md";
		const shelves = Array.from({ length: 45 }, (_, i) => `tab: Item ${i + 1}\nContents ${i + 1}.`);
		const source =
			'---\nmica-id: "018f7c36-8d5e-7ae6-9ac4-8b277363a0b6"\n---\n\n# Navigator\n\n```mica id=nav-scroll-during-drag\n' +
			shelves.join("\n\n") +
			"\n```\n";
		await seedAndOpenNote(file, source, { overwriteExisting: true });
		await openHeaderNavigator(block);
		await bulk("collapse-all").click();
		await control("Expand tabs").click();
		const pointer = () => browser.action("pointer", { id: "navigator-scroll-during-drag" });
		const mark = row("Item 5");
		try {
			const target = await browser.executeObsidian((_, panel) => {
				const rect = document.querySelector(panel + ' .mica-nav-row[title="Item 5"]')!.getBoundingClientRect();
				return { x: Math.round(rect.x + rect.width / 2), y: Math.ceil(rect.top + 2) };
			}, PANEL);
			await pointer()
				.move({ origin: await row("Item 1") })
				.down()
				.perform(true);
			await pointer()
				.move({ ...target, duration: 120 })
				.perform(true);
			expect(await mark.getAttribute("class")).toContain("mica-nav-dropbefore");
			const clipped = await browser.executeObsidian((_, panel) => {
				const list = document.querySelector<HTMLElement>(panel + " .mica-nav-list")!;
				const sibling = list.querySelector<HTMLElement>('.mica-nav-row[title="Item 5"]')!;
				list.scrollTop = list.scrollHeight;
				return sibling.getBoundingClientRect().bottom <= list.getBoundingClientRect().top;
			}, PANEL);
			expect(clipped).toBe(true);
			await pointer().up().perform();
			expect(
				await browser.executeObsidian(({ app, obsidian }) => {
					const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
					return [view?.file?.path, view?.editor.getValue()];
				}),
			).toEqual([file, source]);
			expect(await $(PANEL).isDisplayed()).toBe(true);
		} finally {
			await browser.releaseActions();
			if (await $(PANEL).isDisplayed()) await browser.keys("Escape");
		}
	});

	it("keeps disclosure local and reveals a child by keyboard from a collapsed block", async function () {
		const file = "Navigator-collapsed-block.md";
		const block = '.mica-lp[data-mica-block-id="nav-collapsed-block"]';
		const source =
			"# Navigator\n\n```mica id=nav-collapsed-block\ntab: First\nFirst text.\n\ntab: Second\nSecond text.\n```\n";
		await seedAndOpenNote(file, source, { overwriteExisting: true });
		const head = block + " .mica-head";
		await $(head).waitForExist();
		await $(head).moveTo();
		await $(head + ' [aria-label="Collapse block"]').click();
		await $(block + ".is-collapsed").waitForExist();
		await openHeaderNavigator(block);
		await control("Collapse Second").click();
		expect(await $(block + ".is-collapsed").isExisting()).toBe(true);
		expect(await row("Second text.").isDisplayed()).toBe(false);
		await control("Expand Second").click();
		expect(await $(block + ".is-collapsed").isExisting()).toBe(true);
		await browser.executeObsidian((_, panel) => {
			document.querySelector<HTMLElement>(panel + ' .mica-nav-row[title="Second text."]')!.focus();
		}, PANEL);
		await browser.keys("Enter");
		await browser.waitUntil(
			async () => {
				const active = $(block + " .mica-tab-panel.is-active");
				return (await active.isExisting()) && (await active.getText()).includes("Second text.");
			},
			{ timeout: 4500, timeoutMsg: "Keyboard reveal did not open the collapsed block at its child" },
		);
		expect(await $(PANEL).isDisplayed()).toBe(true);
		await browser.keys("Escape");
		await $(PANEL).waitForExist({ reverse: true });
	});

	it("disposes replaced grid observers across successive reveals in the same navigator", async function () {
		const block = '.mica-lp[data-mica-block-id="nav-render-lifetimes"]';
		const file = "Navigator-render-lifetimes.md";
		const grids = ["First", "Second"].flatMap((title) => [
			":::grid " + title + " grid {cols=2}",
			":::cell",
			title + " grid target.",
			":::",
			":::cell",
			title + " grid neighbor.",
			":::",
			":::",
		]);
		await seedAndOpenNote(
			file,
			["# Navigator", "", "```mica id=nav-render-lifetimes", ...grids, "```", ""].join("\n"),
			{ overwriteExisting: true },
		);
		const grid = (index: number) => `${block} .mica-grid-wrap[data-mica-node="${index}"]`;
		for (const index of [0, 1]) {
			const group = grid(index);
			await $(group + " .mica-cell").moveTo();
			const tools = group + " > .mica-grid-tools";
			const fold = $(tools + ' [data-mica-action="fold"]');
			if (await fold.isDisplayed()) await fold.click();
			else {
				await $(tools + ' [data-mica-responsive-role="overflow"]').click();
				await clickLatestMenuItem("Fold this grid");
			}
			await $(group + " .mica-fold-bar").waitForDisplayed();
		}
		const head = block + " .mica-head";
		await $(head).moveTo();
		await $(head + ' [aria-label="Collapse block"]').click();
		await $(block + ".is-collapsed").waitForExist();

		type GridObserverWindow = Window & {
			micaNavigatorGridObserver?: {
				sample(): { connected: number; detached: number };
				restore(): void;
			};
		};
		await browser.executeObsidian((_, root) => {
			const prototype = ResizeObserver.prototype;
			const { observe, unobserve, disconnect } = prototype;
			// Observe real subscription ownership without replacing observation or
			// reading the component's implementation details.
			const gridsByObserver = new Map<ResizeObserver, Element>();
			prototype.observe = function (this: ResizeObserver, target, options) {
				observe.call(this, target, options);
				if (target.matches(".mica-grid") && target.closest(root)) gridsByObserver.set(this, target);
			};
			prototype.unobserve = function (this: ResizeObserver, target) {
				unobserve.call(this, target);
				if (gridsByObserver.get(this) === target) gridsByObserver.delete(this);
			};
			prototype.disconnect = function (this: ResizeObserver) {
				disconnect.call(this);
				gridsByObserver.delete(this);
			};
			(window as GridObserverWindow).micaNavigatorGridObserver = {
				sample: () => {
					const targets = [...gridsByObserver.values()];
					const connected = targets.filter((target) => target.isConnected).length;
					return { connected, detached: targets.length - connected };
				},
				restore: () => {
					prototype.observe = observe;
					prototype.unobserve = unobserve;
					prototype.disconnect = disconnect;
				},
			};
		}, block);
		const liveObservers = () =>
			browser.executeObsidian(() => (window as GridObserverWindow).micaNavigatorGridObserver!.sample());
		const reveal = async (title: string, index: number) => {
			await browser.executeObsidian(
				(_, selector, label) => {
					const entries = document.querySelectorAll<HTMLElement>(selector + " .mica-nav-row");
					[...entries].find((entry) => entry.title === label)!.focus();
				},
				PANEL,
				title,
			);
			await browser.keys("Enter");
			await $(grid(index) + " .mica-grid").waitForDisplayed();
			expect(await $(PANEL).isDisplayed()).toBe(true);
		};
		try {
			await openHeaderNavigator(block);
			await reveal("First grid target.", 0);
			expect(await $(grid(1) + " .mica-fold-bar").isDisplayed()).toBe(true);
			expect(await liveObservers()).toEqual({ connected: 1, detached: 0 });
			await reveal("Second grid target.", 1);
			expect(await liveObservers()).toEqual({ connected: 2, detached: 0 });
		} finally {
			await browser.executeObsidian(() => {
				const host = window as GridObserverWindow;
				host.micaNavigatorGridObserver?.restore();
				delete host.micaNavigatorGridObserver;
			});
			if (await $(PANEL).isDisplayed()) await browser.keys("Escape");
		}
	});

	// Obsidian popout leaves are desktop-only; mobile emulation cannot open one.
	if (!isMobileReplay()) {
		it("reveals a row by pointer inside a detached note window", async function () {
			const main = await browser.getWindowHandle();
			const windows = new Set(await browser.getWindowHandles());
			const file = "Navigator-popout.md";
			const block = '.mica-lp[data-mica-block-id="nav-popout"]';
			const source =
				"# Navigator\n\n```mica id=nav-popout\ntab: First\nFirst note.\n\ntab: Second\nSecond note.\n```\n";
			await seedAndOpenNote(file, source, { overwriteExisting: true });
			await browser.executeObsidian(async ({ app, obsidian }, path) => {
				const note = app.vault.getAbstractFileByPath(path);
				if (!(note instanceof obsidian.TFile)) throw new Error("The detached fixture is missing");
				await app.workspace.getLeaf("window").openFile(note, { state: { mode: "source", source: false } });
			}, file);
			try {
				await browser.waitUntil(
					async () => (await browser.getWindowHandles()).some((handle) => !windows.has(handle)),
					{ timeoutMsg: "No isolated Obsidian popout window appeared" },
				);
				const popout = (await browser.getWindowHandles()).find((handle) => !windows.has(handle));
				if (!popout) throw new Error("The detached fixture window closed");
				await browser.switchToWindow(popout);
				await openHeaderNavigator(block);
				await row("Second note.").click();
				await browser.waitUntil(
					async () => (await $(block + " .mica-tab-panel.is-active").getText()).includes("Second note."),
					{
						timeout: 4500,
						timeoutMsg: "Pointer release in the detached navigator did not reveal the target",
					},
				);
				expect(await $(PANEL).isDisplayed()).toBe(true);
				await browser.keys("Escape");
				await $(PANEL).waitForExist({ reverse: true });
			} finally {
				for (const handle of await browser.getWindowHandles()) {
					if (windows.has(handle)) continue;
					await browser.switchToWindow(handle);
					await browser.closeWindow();
				}
				await browser.switchToWindow(main);
			}
		});
	}
});
