import { $, browser, expect } from "@wdio/globals";
import { Key } from "webdriverio";
import { captureClipboardWrites, clickLatestMenuItem, seedAndOpenNote, withMicaSettingsWindow } from "../helpers";

function source(id: string, long = false): string {
	const group = (title: string, nested: string, marker: string) => [
		":::tab " + title,
		":::tabs " + nested,
		":::tab Other",
		"A different choice.",
		":::",
		":::tab Same",
		marker,
		":::",
		":::",
		":::",
	];
	return [
		"---",
		'mica-id: "' + crypto.randomUUID() + '"',
		"---",
		"",
		"Lead note matter, before this block.",
		"",
		"```mica id=" + id,
		":::tabs Outline",
		":::tab Starting page",
		...(long ? Array.from({ length: 120 }, (_, i) => [":::section", "Paragraph " + i, ":::"]).flat() : ["Start."]),
		":::",
		...group("Left parent", "Shared group", "left exact marker"),
		...group("Right parent", "Shared group", "right exact marker"),
		":::",
		"```",
		"",
		...Array.from({ length: 38 }, (_, i) => "After the owning block, paragraph " + i + ".\n"),
		"```mica",
		"A neighboring Mica block.",
		"```",
	].join("\n");
}

function withVisibleTabDots(exercise: () => Promise<void>): () => Promise<void> {
	return async () => {
		const read = () =>
			browser.executeObsidian(({ app }) => {
				const host = app as unknown as {
					plugins: { getPlugin(id: string): { settings: { showTabActionMenuOnHover: boolean } } };
				};
				return host.plugins.getPlugin("mica").settings.showTabActionMenuOnHover;
			});
		const initial = await read();
		const set = async (value: boolean) => {
			if ((await read()) === value) return;
			await withMicaSettingsWindow(".mica-theme-gallery", async () => {
				const toggle = $(
					'//div[@class="setting-item-name" and normalize-space(.)="Show tab action dots on hover"]/ancestor::div[contains(concat(" ",normalize-space(@class)," ")," setting-item ")][1]',
				).$(".checkbox-container");
				await toggle.click();
			});
			await browser.waitUntil(async () => (await read()) === value);
		};
		try {
			await set(true);
			await exercise();
		} finally {
			await set(initial);
		}
	};
}

for (const mode of ["live", "preview"] as const) {
	describe("consistent block controls in " + mode, function () {
		const target = (id: string) => `[data-mica-inline-fixture="${id}"]`;
		const open = async (file: string, text: string, id: string) => {
			await seedAndOpenNote(file, text, { mode });
			await browser.waitUntil(
				() =>
					browser.executeObsidian(
						({ app, obsidian }, name, id, viewMode) => {
							const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
							if (view?.file?.path !== name || view.getMode() !== viewMode) return false;
							const selector =
								viewMode === "preview"
									? ".markdown-reading-view .mica"
									: `.mica-lp[data-mica-block-id="${id}"]`;
							const target = Array.from(view.containerEl.querySelectorAll<HTMLElement>(selector)).find(
								(e) =>
									e.getClientRects().length &&
									e.querySelector(".mica-block-primary-actions")?.getClientRects().length,
							);
							if (!target) return false;
							target.dataset.micaInlineFixture = id;
							return true;
						},
						file,
						id,
						mode === "preview" ? "preview" : "source",
					),
				{ timeoutMsg: "The active note has no rendered block with inline controls" },
			);
		};
		const narrow = async (selector: string, width: number) =>
			browser.executeObsidian(
				(_, sel, px) => {
					const card = document.querySelector<HTMLElement>(sel)!;
					card.style.width = px + "px";
					card.style.maxWidth = "none";
				},
				selector,
				width,
			);

		it("shares the original tab row and is not intercepted by details copy tools", async function () {
			const id = "side-index-shared-row-" + mode;
			const file = "Shared Side Index " + mode + ".md";
			const card = target(id);
			const original = source(id);
			await open(file, original, id);
			await narrow(card, 620);
			await $(card + " [data-mica-action='tab-index']").click();
			const side = $(card + " .mica-side-index > .mica-tab-nav-outer > .mica-tab-nav");
			const opener = side.$('.mica-side-disclosure[aria-label="Show children of Right parent"]');
			await opener.click();
			const state = await browser.executeObsidian((_, sel) => {
				const card = document.querySelector<HTMLElement>(sel)!;
				// Independent stand-in for a vault tool which augments ordinary details.
				const ordinary = document.createElement("details");
				ordinary.append(document.createElement("summary"), document.createTextNode("ordinary disclosure"));
				card.append(ordinary);
				for (const summary of card.querySelectorAll("details > summary")) {
					const copy = document.createElement("button");
					copy.className = "fixture-details-copy";
					copy.title = "Copy details content";
					summary.append(copy);
				}
				const genuine = ordinary.querySelectorAll(".fixture-details-copy").length;
				ordinary.remove();
				const original = card.querySelector<HTMLElement>(
					".mica-side-index .mica-tab-nav > .mica-tab-chip > .mica-tab-btn",
				);
				const nested = card.querySelector<HTMLElement>(".mica-side-nested .mica-tab-chip > .mica-tab-btn");
				const style = (button: HTMLElement) => {
					const css = getComputedStyle(button);
					return [css.fontFamily, css.fontSize, css.minBlockSize, css.borderRadius];
				};
				return {
					genuine,
					matchesRowStyle:
						original && nested && JSON.stringify(style(original)) === JSON.stringify(style(nested)),
					interference: card.querySelectorAll(".mica-side-nested .fixture-details-copy").length,
					nestedDisclosures: card.querySelectorAll(".mica-side-nested .mica-side-disclosure").length,
					nestedChips: card.querySelectorAll(".mica-side-nested .mica-tab-chip > .mica-tab-btn").length,
				};
			}, card);
			expect(state.genuine).toBe(1);
			expect(state.interference).toBe(0);
			expect(state.nestedDisclosures).toBeGreaterThan(0);
			expect(state.nestedChips).toBeGreaterThan(0);
			expect(state.matchesRowStyle).toBe(true);
		});

		it("keeps the active branch visibly connected to its parent in a long sticky index", async function () {
			const id = "long-inline-tree-" + mode;
			const file = "Long tree rail " + mode + ".md";
			const original = source(id, true).replace(
				":::tab Right parent\n",
				":::tab Right parent\n" +
					Array.from({ length: 90 }, (_, n) => `Long branch paragraph ${n}.\n\n`).join(""),
			);
			const card = target(id);
			await open(file, original, id);
			await narrow(card, 620);
			const nav = card + " .mica-tabs > .mica-tab-nav-outer > .mica-tab-nav";
			await $(nav + ' > .mica-tab-chip [role="tab"][aria-controls$="-2-panel"]').click();
			await $(card + " .mica-tabs > .mica-tab-nav-outer [data-mica-action='tab-index']").click();
			const branch = nav + " > .mica-side-nested:not([hidden])";
			await browser
				.waitUntil(() =>
					browser.executeObsidian((_, selector) => {
						const rail = document.querySelector<HTMLElement>(selector);
						const leaf = rail?.querySelector(".mica-tab-chip > .mica-tab-btn");
						const port = rail?.closest(".cm-scroller,.markdown-preview-view");
						if (!rail || !leaf || !port) return false;
						const box = leaf.getBoundingClientRect();
						const pane = port.getBoundingClientRect();
						const hit = leaf.ownerDocument.elementFromPoint(
							box.left + box.width / 2,
							box.top + box.height / 2,
						);
						return (
							rail.previousElementSibling
								?.querySelector('[aria-current="true"]')
								?.textContent?.includes("Right parent") &&
							box.top >= pane.top &&
							box.bottom <= pane.bottom &&
							leaf.contains(hit)
						);
					}, branch),
				)
				.catch(async (cause: unknown) => {
					const state = await browser.executeObsidian((_, selector) => {
						const b = document.querySelector(selector)!;
						const r = (e: Element) => {
							const box = e.getBoundingClientRect();
							return [
								e.textContent?.slice(0, 30),
								box.x,
								box.y,
								box.width,
								box.height,
								e.getAttribute("hidden"),
								e.ownerDocument.elementFromPoint(box.x + 12, box.y + box.height / 2)?.className,
							];
						};
						return {
							pane: r(b.closest(".cm-scroller,.markdown-preview-view")!),
							tab: [...b.querySelectorAll(".mica-tab-btn[aria-selected=true]")].map(r),
							branches: [...b.querySelectorAll(".mica-side-nested, .mica-side-nested .mica-tab-btn")]
								.slice(0, 9)
								.map(r),
						};
					}, card);
					throw new Error("Active branch not reachable: " + JSON.stringify(state), { cause });
				});
			const toggle = $(nav + ' [aria-label="Hide children of Right parent"]');
			await toggle.click();
			await $(branch).waitForDisplayed({ reverse: true });
			await browser.keys("Enter");
			await $(branch).waitForDisplayed();
			expect(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), file)).toBe(original);
			expect(await $(nav).getAttribute("role")).toBe("group");
			expect(await $(nav).getAttribute("aria-label")).toBe("Side index");
		});

		it(
			"reserves the real tab action gutter for a long nested title",
			withVisibleTabDots(async () => {
				const id = "nested-title-gutter-" + mode;
				const file = "Nested title gutter " + mode + ".md";
				const card = target(id);
				const longTitle = "A very long tab title that reaches the end of a narrow row";
				const original = source(id).replace(
					":::tab Right parent\n:::tabs Shared group\n:::tab Other",
					":::tab Right parent\n:::tabs Shared group\n:::tab " + longTitle,
				);
				await open(file, original, id);
				await narrow(card, 620);
				await $(card + " [data-mica-action='tab-index']").click();
				await $(card + ' .mica-side-disclosure[aria-label="Show children of Right parent"]').click();
				await $(card + ' .mica-side-disclosure[aria-label="Show children of Group 3 · Shared group"]').click();
				const nested = card + ' .mica-side-nested .mica-tab-btn[aria-label^="' + longTitle + ',"]';
				await $(nested).moveTo();
				await browser
					.waitUntil(
						() =>
							browser.executeObsidian((_, selector) => {
								const title = document.querySelector<HTMLElement>(selector);
								const dots = title?.parentElement?.querySelector<HTMLElement>(
									'button[aria-label="Tab actions"]',
								);
								if (!dots || !title?.parentElement!.matches(":hover, :focus-within")) return false;
								const rect = dots.getBoundingClientRect();
								const hit = dots.ownerDocument.elementFromPoint(
									rect.x + rect.width / 2,
									rect.y + rect.height / 2,
								);
								for (
									let current: HTMLElement | null = dots;
									current && current !== title.parentElement;
									current = current.parentElement
								) {
									const css = getComputedStyle(current);
									if (
										Number(css.opacity) <= 0.5 ||
										css.visibility !== "visible" ||
										css.pointerEvents === "none"
									)
										return false;
								}
								return !!hit && dots.contains(hit);
							}, nested),
						{ timeoutMsg: "The real hovered nested tab dots were not visible and hit-testable" },
					)
					.catch(async (cause: unknown) => {
						const state = await browser.executeObsidian((_, selector) => {
							const button = document.querySelector<HTMLElement>(selector)!;
							const chip = button.parentElement!;
							const dots = chip.querySelector<HTMLElement>('button[aria-label="Tab actions"]')!;
							const rail = chip.closest<HTMLElement>(".mica-tab-nav")!;
							const report = (node: HTMLElement) => {
								const r = node.getBoundingClientRect();
								const css = getComputedStyle(node);
								const hit = node.ownerDocument.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
								return {
									cls: node.className,
									rect: [r.x, r.y, r.width, r.height],
									hit: hit?.className,
									css: [
										css.opacity,
										css.pointerEvents,
										css.visibility,
										css.display,
										css.paddingInlineEnd,
									],
									hover: node.matches(":hover"),
									focused: node.matches(":focus-within"),
								};
							};
							return {
								pointer: matchMedia("(pointer:fine)").matches,
								button: report(button),
								chip: report(chip),
								dots: report(dots),
								strip: report(dots.parentElement!),
								rail: report(rail),
								title: report(button.querySelector(".mica-tab-title")!),
							};
						}, nested);
						throw new Error("Nested hover diagnostics: " + JSON.stringify(state), { cause });
					});
				const geometry = await browser.executeObsidian((_, selector) => {
					const node = document.querySelector<HTMLElement>(selector)!;
					const title = node.querySelector<HTMLElement>(".mica-tab-title")!;
					const dots = node.parentElement!.querySelector<HTMLElement>('button[aria-label="Tab actions"]')!;
					const rect = dots.getBoundingClientRect();
					return {
						gutter: parseFloat(getComputedStyle(node).paddingInlineEnd),
						needed: rect.width + 4,
						nonoverlap: title.getBoundingClientRect().right <= rect.left,
						ellipsized: title.scrollWidth > title.clientWidth,
					};
				}, nested);
				expect(geometry.ellipsized).toBe(true);
				expect(geometry.gutter).toBeGreaterThanOrEqual(geometry.needed);
				expect(geometry.nonoverlap).toBe(true);
			}),
		);

		if (mode === "live") {
			it("renames an unnamed nested tab from its authored blank title by keyboard", async function () {
				const id = "nested-authored-rename";
				const file = "Nested authored rename.md";
				const card = `.workspace-leaf.mod-active .mica-lp[data-mica-block-id="${id}"]`;
				const original = source(id).replace(
					":::tab Right parent\n:::tabs Shared group\n:::tab Other",
					":::tab Right parent\n:::tabs Shared group\n:::tab",
				);
				await open(file, original, id);
				await narrow(card, 620);
				await $(card + " [data-mica-action='tab-index']").click();
				await $(card + ' .mica-side-disclosure[aria-label="Show children of Right parent"]').click();
				await $(card + ' .mica-side-disclosure[aria-label="Show children of Group 3 · Shared group"]').click();
				const unnamed =
					card + ' .mica-side-nested .mica-tab-btn[aria-label^="Tab 1,"][aria-label*="Right parent"]';
				const tab = $(unnamed);
				const input = $(card + " .mica-side-nested .mica-rename");
				const rename = async () => {
					await browser.executeObsidian(
						(_, selector) => document.querySelector<HTMLElement>(selector)!.focus(),
						unnamed,
					);
					expect(await tab.isFocused()).toBe(true);
					await browser.keys([Key.Shift, Key.F10]);
					await clickLatestMenuItem("Rename");
					await input.waitForDisplayed();
					expect(await input.getValue()).toBe("");
				};
				await rename();
				await browser.keys(Key.Escape);
				await input.waitForExist({ reverse: true });
				expect(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), file)).toBe(
					original,
				);
				await tab.waitForDisplayed();
				await rename();
				await input.setValue("Renamed only here");
				await browser.keys(Key.Enter);
				const expected = original.replace(
					":::tab Right parent\n:::tabs Shared group\n:::tab\n",
					":::tab Right parent\n:::tabs Shared group\n:::tab Renamed only here\n",
				);
				await browser.waitUntil(
					async () =>
						(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), file)) ===
						expected,
				);
			});

			it("does not apply a collapsed path to a different tab after reordering", async function () {
				const id = "tree-reorder-ownership";
				const file = "Tree reorder ownership.md";
				const original = source(id);
				const card = `.workspace-leaf.mod-active .mica-lp[data-mica-block-id="${id}"]`;
				await open(file, original, id);
				await narrow(card, 620);
				const nav = card + " .mica-tabs > .mica-tab-nav-outer > .mica-tab-nav";
				const parent = (position: number) =>
					$(nav + ` > .mica-tab-chip > .mica-tab-btn[data-position="${position}"]`);
				await parent(3).click();
				await $(card + " .mica-tabs > .mica-tab-nav-outer [data-mica-action='tab-index']").click();
				await $(nav + ' [aria-label="Hide children of Right parent"]').click();
				await $(nav + ' [aria-label="Show children of Right parent"]').waitForDisplayed();
				await parent(2).click();
				await browser.execute((element) => (element as HTMLElement).focus(), await parent(2).getElement());
				await browser.keys(["Alt", "ArrowRight", "NULL"]);
				await browser.waitUntil(async () => {
					const bytes = await browser.executeObsidian(({ app }, name) => app.vault.adapter.read(name), file);
					const right = bytes.indexOf(":::tab Right parent");
					return right >= 0 && right < bytes.indexOf(":::tab Left parent");
				});
				await narrow(card, 620);
				await parent(3).click();
				const fresh = $(nav + ' > .mica-tab-chip [aria-label="Hide children of Left parent"]');
				await fresh.waitForDisplayed();
				expect(await fresh.getAttribute("aria-expanded")).toBe("true");
				const old = $(nav + ' > .mica-tab-chip [aria-label="Show children of Right parent"]');
				expect(await old.getAttribute("aria-expanded")).toBe("false");
				const bytes = await browser.executeObsidian(({ app }, name) => app.vault.adapter.read(name), file);
				expect(bytes).toContain("left exact marker");
				expect(bytes).toContain("right exact marker");
			});
		}

		it(
			"reaches duplicate nested destinations through the Side Index and the inline fallback",
			withVisibleTabDots(async () => {
				const id = "inline-tree-" + mode;
				const file = "Inline nested tree " + mode + ".md";
				const text = source(id);
				const card = target(id);
				await open(file, text, id);
				await narrow(card, 850);
				// Keep the complete short card in the native pane before driving the rail.
				await browser.executeObsidian((_, selector) => {
					const card = document.querySelector<HTMLElement>(selector)!;
					const pane = card.closest<HTMLElement>(".cm-scroller,.markdown-preview-view")!;
					pane.scrollTop += card.getBoundingClientRect().top - pane.getBoundingClientRect().top;
				}, card);
				const toggle = $(card + " .mica-tabs > .mica-tab-nav-outer [data-mica-action='tab-index']");
				await toggle.click();
				const right = $(card + ' .mica-side-disclosure[aria-label="Show children of Right parent"]');
				await right.waitForDisplayed();
				await right.click();
				const tree = $(card + " .mica-side-nested:not([hidden])");
				await tree.waitForDisplayed();
				const child = tree.$('.mica-side-disclosure[aria-label="Show children of Group 3 · Shared group"]');
				await child.click();
				const branches = await browser.executeObsidian((_, selector) => {
					const e = document.querySelector(
						selector + " .mica-side-index > .mica-tab-nav-outer > .mica-tab-nav",
					)!;
					return [...e.querySelectorAll<HTMLButtonElement>("button")]
						.filter((b) => b.textContent === "Same")
						.map((b) => ({
							label: b.getAttribute("aria-label"),
							indent: Math.round(b.getBoundingClientRect().left - e.getBoundingClientRect().left),
						}));
				}, card);
				expect(branches).toHaveLength(2);
				expect(branches[0].label).toContain("Left parent");
				expect(branches[1].label).toContain("Right parent");
				expect(branches[1].indent).toBeGreaterThanOrEqual(24);
				expect(
					await browser.executeObsidian(
						(_, selector) =>
							[...document.querySelectorAll(selector + " summary")].some(
								(row) => row.textContent === "Nested tabs",
							),
						card,
					),
				).toBe(false);
				const treeRight = $(
					card + " .mica-side-nested button[aria-label^='Same,'][aria-label*='Right parent']",
				);
				await browser
					.waitUntil(
						() =>
							browser.executeObsidian((_, selector) => {
								const button = document.querySelector<HTMLButtonElement>(
									selector +
										" .mica-side-nested button[aria-label^='Same,'][aria-label*='Right parent']",
								);
								const rail = button?.closest<HTMLElement>(".mica-tab-nav");
								if (!rail || !button) return false;
								const r = button.getBoundingClientRect();
								const pane = rail.getBoundingClientRect();
								const hit = button.ownerDocument.elementFromPoint(
									r.left + r.width / 2,
									r.top + r.height / 2,
								);
								if (hit === button || button.contains(hit)) return true;
								const delta = Math.ceil(r.bottom - pane.bottom + 4);
								if (delta > 0) rail.scrollTop += delta;
								return false;
							}, card),
						{ timeoutMsg: "Nested target stayed clipped after scrolling its own rail" },
					)
					.catch(async (cause: unknown) => {
						const state = await browser.executeObsidian((_, sel) => {
							const button = document.querySelector<HTMLElement>(
								sel + " .mica-side-nested button[aria-label^='Same,'][aria-label*='Right parent']",
							);
							const block = document.querySelector<HTMLElement>(sel);
							const o = (e: HTMLElement) => ({
								class: e.className,
								box: e.getBoundingClientRect().toJSON(),
								scroll: e.scrollTop,
								client: e.clientHeight,
								height: e.scrollHeight,
								overflow: e.ownerDocument.defaultView?.getComputedStyle(e).overflowY,
							});
							if (!button || !block) return { button: !!button, block: !!block };
							const r = button.getBoundingClientRect();
							const hit = button.ownerDocument.elementFromPoint(
								r.left + r.width / 2,
								r.top + r.height / 2,
							);
							const chain = [];
							for (let e: HTMLElement | null = button; e && chain.length < 13; e = e.parentElement)
								chain.push(o(e));
							return { hit: hit?.className, block: o(block), chain };
						}, card);
						throw new Error("Nested target layout: " + JSON.stringify(state), { cause });
					});
				const clipboardFromMenu = await captureClipboardWrites(async () => {
					await treeRight.click({ button: "right" });
					await clickLatestMenuItem("Copy tab “Same” contents");
					await treeRight.moveTo();
					const dots = (await treeRight.parentElement()).$('button[aria-label="Tab actions"]');
					await dots.click();
					await clickLatestMenuItem("Copy tab “Same” contents");
				});
				expect(clipboardFromMenu).toEqual(["right exact marker\n", "right exact marker\n"]);
				await treeRight.click();
				const marker = (text: string) =>
					browser.executeObsidian(
						(_, selector, expected) =>
							[
								...document.querySelectorAll<HTMLElement>(
									selector + " .mica-tab-panel.is-active .mica-region",
								),
							].some((el) => el.textContent?.includes(expected) && el.getClientRects().length > 0),
						card,
						text,
					);
				await browser.waitUntil(() => marker("right exact marker"));
				expect(await marker("left exact marker")).toBe(false);

				await narrow(card, 390);
				await tree.waitForDisplayed({ reverse: true });
				const navigate = $(card + ' .mica-block-primary-actions [aria-label="Navigate"]');
				const copy = $(card + " .mica-block-primary-actions .mica-long-scope");
				await navigate.waitForDisplayed();
				expect(await copy.getText()).toBe("Copy");
				const dimensions = await browser.executeObsidian((_, selector) => {
					const card = document.querySelector<HTMLElement>(selector)!;
					const copy = card.querySelector<HTMLElement>(".mica-long-scope")!.getBoundingClientRect();
					const nav = card.querySelector<HTMLElement>(".mica-long-navigate")!.getBoundingClientRect();
					const bounds = card.getBoundingClientRect();
					return {
						width: copy.width,
						separate: nav.right <= copy.left || copy.right <= nav.left,
						contained:
							Math.min(nav.left, copy.left) >= bounds.left &&
							Math.max(nav.right, copy.right) <= bounds.right,
					};
				}, card);
				expect(dimensions.width).toBeLessThanOrEqual(80);
				expect(dimensions.separate && dimensions.contained).toBe(true);
				const clipboard = await captureClipboardWrites(async () => {
					await navigate.click();
					await clickLatestMenuItem("Tab Navigator");
					const search = $(".mica-tab-picker .prompt-input");
					await search.waitForDisplayed();
					await search.setValue("Left parent");
					const row = $(".mica-tab-picker").$(".//span[normalize-space(.)='Same']");
					await row.click();
					await browser.waitUntil(() => marker("left exact marker"));
				});
				expect(clipboard).toEqual([]);
				expect(await marker("right exact marker")).toBe(false);
				expect(await browser.executeObsidian(({ app }, name) => app.vault.adapter.read(name), file)).toBe(text);
			}),
		);

		it("keeps both owning-block jumps on the actual floating dock, wide and narrow", async function () {
			const id = "inline-jumps-" + mode;
			const file = "Inline jump boundaries " + mode + ".md";
			const text = source(id, true);
			const card = target(id);
			await open(file, text, id);
			const dock =
				(mode === "live" ? `.mica-live-long-dock-portal[data-mica-long-for="${id}"]` : card) +
				" .mica-long-dock > .mica-long-travel:not(.is-jumps-only)";
			const geometry = () =>
				browser.executeObsidian((_, selector) => {
					const block = document.querySelector<HTMLElement>(selector);
					const pane = block?.closest<HTMLElement>(".cm-scroller,.markdown-preview-view");
					if (!block || !pane) return null;
					const b = block.getBoundingClientRect(),
						v = pane.getBoundingClientRect();
					return {
						placement: block.dataset.micaLongPlacement,
						w: Math.round(b.width),
						top: Math.round(b.top - v.top),
						bottom: Math.round(b.bottom - v.bottom),
						scroll: pane.scrollTop,
						max: pane.scrollHeight - pane.clientHeight,
					};
				}, card);
			const middle = () =>
				browser.executeObsidian((_, selector) => {
					const block = document.querySelector<HTMLElement>(selector)!;
					const pane = block.closest<HTMLElement>(".cm-scroller,.markdown-preview-view")!;
					pane.scrollTop += block.getBoundingClientRect().top - pane.getBoundingClientRect().top + 900;
					pane.dispatchEvent(new Event("scroll"));
				}, card);
			for (const width of [850, 390]) {
				await narrow(card, width);
				for (const edge of ["top", "bottom"] as const) {
					await middle();
					await browser.waitUntil(async () => (await geometry())?.placement === "middle");
					const buttons = ["top", "bottom"].map((x) => $(dock + ` [aria-label="Jump to ${x} of block"]`));
					for (const button of buttons) await button.waitForDisplayed();
					await buttons[edge === "top" ? 0 : 1].click();
					await browser
						.waitUntil(async () => Math.abs((await geometry())?.[edge] ?? 9999) < 6, {
							timeoutMsg: "Jump did not align the owning block's " + edge + " edge",
						})
						.catch(async (cause: unknown) => {
							throw new Error("Jump " + edge + " at " + width + ": " + JSON.stringify(await geometry()), {
								cause,
							});
						});
					const result = (await geometry())!;
					expect(result.w).toBe(width);
					expect(result.scroll).toBeGreaterThan(15);
					expect(result.max - result.scroll).toBeGreaterThan(40);
					expect(result.placement).toBe(edge);
				}
			}
			expect(await browser.executeObsidian(({ app }, name) => app.vault.adapter.read(name), file)).toBe(text);
		});
	});
}

describe("explicit dock preferences", function () {
	it("honors an explicit jump removal and keeps inline navigation when the floating dock is off", async function () {
		const editor = ".mica-dock-action-editor";
		const picked = (label: string) => $(editor + ' [aria-label="Your dock (in order)"]').$("button=" + label);
		const available = (label: string) => $(editor + ' [aria-label="Available controls"]').$("button=" + label);
		const file = "Explicit dock controls.md";
		const text = source("explicit-dock", true);
		const card = ".workspace-leaf.mod-active .markdown-reading-view .mica";
		const pause = async () =>
			browser.executeObsidian((_, selector) => {
				const block = [...document.querySelectorAll<HTMLElement>(selector)].find(
					(e) => e.getClientRects().length,
				)!;
				const pane = block.closest<HTMLElement>(".markdown-preview-view")!;
				pane.scrollTop += block.getBoundingClientRect().top - pane.getBoundingClientRect().top + 900;
				pane.dispatchEvent(new Event("scroll"));
			}, card);
		await seedAndOpenNote(file, text, { mode: "preview" });
		// This is the last case in its own disposable vault.

		await withMicaSettingsWindow(editor, async () => {
			await picked("Jump to block top").click();
			await $(editor + ' [aria-label="Remove selected control"]').click();
			await available("Jump to block top").waitForDisplayed();
		});
		await pause();
		const dock = card + " .mica-long-dock > .mica-long-travel:not(.is-jumps-only)";
		await $(dock + ' [aria-label="Jump to bottom of block"]').waitForDisplayed();
		expect(await $(dock + ' [aria-label="Jump to top of block"]').isDisplayed()).toBe(false);
		await withMicaSettingsWindow(editor, async () => {
			await browser.execute(() => {
				const label = [...document.querySelectorAll<HTMLElement>(".setting-item-name")].find(
					(e) => e.textContent?.trim() === "Controls for long blocks",
				);
				const select = label?.closest(".setting-item")?.querySelector<HTMLSelectElement>("select");
				if (!select || ![...select.options].some((option) => option.value === "off"))
					throw new Error("No off option in the real long-block setting");
				select.value = "off";
				select.dispatchEvent(new Event("change", { bubbles: true }));
			});
		});
		await browser.waitUntil(() =>
			browser.executeObsidian(async ({ app }) => {
				const adapter = app as unknown as {
					plugins: { getPlugin(id: string): { loadData(): Promise<{ longBlockControls?: string }> } };
				};
				return (await adapter.plugins.getPlugin("mica").loadData()).longBlockControls === "off";
			}),
		);
		await pause();
		await $(dock + ' [aria-label="Jump to bottom of block"]').waitForDisplayed({ reverse: true });
		await $(card + ' .mica-block-primary-actions [aria-label="Navigate"]').waitForDisplayed();
		expect(await browser.executeObsidian(({ app }, name) => app.vault.adapter.read(name), file)).toBe(text);
	});
});
