import { $, browser, expect } from "@wdio/globals";
import { seedAndOpenNote } from "../helpers";

describe("rendered and Source dock use the actual fit surface", function () {
	for (const mode of ["preview", "live", "source"] as const) {
		it(`uses More only below the real just-fit width, and restores direct jumps in ${mode}`, async function () {
			const id = "dock-width-" + mode;
			const raw = mode === "source";
			const file = "Dock width proof " + mode + ".md";
			const content = [
				"---",
				'mica-id: "' + crypto.randomUUID() + '"',
				"---",
				"",
				"Width fixture",
				"",
				"```mica id=" + id,
				"tab: First",
				...Array.from({ length: 110 }, (_, i) => "Body " + i + ".\n"),
				"tab: Second",
				"Second body.",
				"```",
				"",
				...Array.from({ length: 20 }, (_, i) => "Outside " + i + ".\n"),
			].join("\n");
			await browser.executeObsidian(({ app }) => {
				const host = app as unknown as {
					plugins: { getPlugin(id: string): { settings: { dockActionLayout: string[] } } };
				};
				// Exact minimal inventory in this disposable native fixture; no pre-existing More item.
				host.plugins.getPlugin("mica").settings.dockActionLayout = [
					"copy",
					"navigator",
					"jump-top",
					"jump-bottom",
				];
			});
			await seedAndOpenNote(file, content, { mode: raw ? "live" : mode });
			if (raw) {
				await browser.executeObsidian(async ({ app, obsidian }) => {
					const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView)!;
					await view.setState({ mode: "source", source: true }, { history: false });
					view.editor.setCursor({ line: 8, ch: 1 });
					view.editor.focus();
				});
			} else {
				await browser.waitUntil(() =>
					browser.executeObsidian(
						({ app, obsidian }, id, filename, mode) => {
							const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
							if (view?.file?.path !== filename) return false;
							const selector =
								mode === "preview"
									? ".markdown-reading-view .mica"
									: `.mica-lp[data-mica-block-id="${id}"]`;
							const card = [...view.containerEl.querySelectorAll<HTMLElement>(selector)].find(
								(e) => e.getClientRects().length,
							);
							const pane = card?.closest<HTMLElement>(".cm-scroller,.markdown-preview-view");
							if (!card || !pane) return false;
							card.dataset.micaFitFixture = id;
							pane.scrollTop += card.getBoundingClientRect().top - pane.getBoundingClientRect().top + 900;
							pane.dispatchEvent(new Event("scroll"));
							return true;
						},
						id,
						file,
						mode,
					),
				);
			}
			const surface = raw
				? ".workspace-leaf.mod-active .mica-source-dock:not([hidden])"
				: (mode === "live"
						? `.mica-live-long-dock-portal[data-mica-long-for="${id}"]`
						: `[data-mica-fit-fixture="${id}"]`) +
					" .mica-long-dock > .mica-long-travel:not(.is-jumps-only)";
			const visible = (edge: string) => $(surface + ` [data-mica-action="jump-${edge}"]`);
			const more = $(surface + ' [data-mica-responsive-role="overflow"]');
			await $(surface).waitForDisplayed();
			const setRoom = (width: number) =>
				browser.executeObsidian(
					(_, selector, px, source) => {
						const dock = document.querySelector<HTMLElement>(selector)!;
						const owner = source ? dock.closest<HTMLElement>(".cm-editor")! : dock.parentElement!;
						owner.style.inlineSize = px + "px";
					},
					surface,
					width,
					raw,
				);
			await setRoom(405);
			await visible("bottom").waitForDisplayed();
			await visible("top").waitForDisplayed();
			if (raw) {
				// Keep the measured non-action content fixed for the one-pixel
				// test: the real Source title and breadcrumb can otherwise
				// yield a pixel to keep the jumps visible, as designed.
				await browser.executeObsidian((_, selector) => {
					const dock = document.querySelector<HTMLElement>(selector)!;
					for (const neighbor of dock.querySelectorAll<HTMLElement>(
						".mica-source-dock-name,.mica-source-dock-scope",
					)) {
						const width = neighbor.getBoundingClientRect().width + "px";
						neighbor.style.boxSizing = "border-box";
						neighbor.style.inlineSize = width;
						neighbor.style.minInlineSize = width;
						neighbor.style.flex = "none";
					}
				}, surface);
			}
			const threshold = await browser.executeObsidian(
				(_, selector, source) => {
					const dock = document.querySelector<HTMLElement>(selector)!;
					const unrestricted = dock.getBoundingClientRect().width;
					if (!source) return Math.ceil(unrestricted);
					// Independently read the CSS cap imposed by the actual Source surface.
					const owner = dock.closest<HTMLElement>(".cm-editor")!;
					dock.style.inlineSize = "100%";
					const chrome = owner.getBoundingClientRect().width - dock.getBoundingClientRect().width;
					dock.style.removeProperty("inline-size");
					return Math.ceil(unrestricted + chrome);
				},
				surface,
				raw,
			);
			expect(threshold).toBeGreaterThan(45);
			expect(threshold).toBeLessThan(405);
			await setRoom(threshold);
			await browser.waitUntil(
				async () =>
					(await visible("top").isDisplayed()) &&
					(await visible("bottom").isDisplayed()) &&
					!(await more.isDisplayed()),
			);
			await setRoom(threshold - 1);
			await browser
				.waitUntil(async () => (await more.isDisplayed()) && !(await visible("bottom").isDisplayed()))
				.catch(async (cause: unknown) => {
					const measured = await browser.executeObsidian((_, selector) => {
						const surface = document.querySelector<HTMLElement>(selector)!;
						const box = (e: Element) => ({
							css: e.className,
							w: e.getBoundingClientRect().width,
							display: surface.win.getComputedStyle(e).display,
							action: e.getAttribute("data-mica-action"),
						});
						const result = {
							actual: box(surface),
							owner: box(surface.parentElement!),
							children: [...surface.children].map(box),
							more: surface
								.querySelector('[data-mica-responsive-role="overflow"]')
								?.getAttribute("data-mica-overflow-actions"),
							direct: [...surface.querySelectorAll('[data-mica-action^="jump"]')].map(box),
						};
						surface.classList.add("mica-measure-action-surface");
						const capacity = box(surface);
						surface.classList.remove("mica-measure-action-surface");
						return { ...result, capacity };
					}, surface);
					throw new Error(
						"No overflow one pixel under threshold " + threshold + ": " + JSON.stringify(measured),
						{ cause },
					);
				});
			expect((await more.getAttribute("data-mica-overflow-actions"))?.split(" ")).toContain("jump-bottom");
			await more.click();
			await browser.waitUntil(() =>
				browser.executeObsidian(() =>
					[...document.querySelectorAll("body > .menu")].some(
						(e) => e.getClientRects().length && e.textContent?.includes("Jump to bottom of block"),
					),
				),
			);
			await browser.keys("Escape");
			await setRoom(405);
			await browser.waitUntil(
				async () =>
					(await visible("top").isDisplayed()) &&
					(await visible("bottom").isDisplayed()) &&
					!(await more.isDisplayed()),
			);
			expect(await browser.executeObsidian(({ app }, filename) => app.vault.adapter.read(filename), file)).toBe(
				content,
			);
		});
	}
});
