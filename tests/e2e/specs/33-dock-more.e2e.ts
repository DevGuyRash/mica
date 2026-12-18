import { $, browser, expect } from "@wdio/globals";
import { clickLatestMenuItem, seedAndOpenNote } from "../helpers";

describe("rendered and Source dock use the actual fit surface", function () {
	afterEach(async () => {
		await browser.executeObsidian(() => {
			for (const owner of document.querySelectorAll<HTMLElement>("[data-mica-test-dock-room]")) {
				owner.style.inlineSize = owner.dataset.micaTestDockRoom ?? "";
				delete owner.dataset.micaTestDockRoom;
			}
		});
	});

	for (const [mode, custom] of [
		["preview", false],
		["live", false],
		["source", false],
		["live", true],
	] as const) {
		it(`uses More only below the real shared fit budget and keeps its actual actions reachable in ${mode}${custom ? " with a saved custom order and omissions" : ""}`, async function () {
			const id = crypto.randomUUID();
			const raw = mode === "source";
			// Source can collapse its noninteractive name and breadcrumb before
			// moving buttons; the rendered dock instead reserves its verb labels.
			const narrowWidth = raw ? 160 : 220;
			const file = "Dock width proof " + mode + (custom ? " custom" : "") + ".md";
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
			await browser.executeObsidian(
				async ({ app, obsidian }, path, source, custom) => {
					const host = app as unknown as {
						plugins: {
							getPlugin(id: string): {
								settings: {
									autoSnapshotEnabled: boolean;
									showVersionChip: boolean;
									dockActionLayout: string[];
								};
							};
						};
					};
					const settings = host.plugins.getPlugin("mica").settings;
					settings.autoSnapshotEnabled = false;
					settings.showVersionChip = true;
					if (custom)
						settings.dockActionLayout = [
							"appearance",
							"history",
							"jump-bottom",
							"all-tabs",
							"revert",
							"copy",
							"save",
						];
					const file = await app.vault.create(path, source);
					if (!(file instanceof obsidian.TFile)) throw new Error("fixture not created");
					await window.mica.versionsSnapshot(path);
					await app.vault.modify(file, source.replace("Body 0.", "Changed body 0."));
				},
				file,
				content,
				custom,
			);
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

			const more = $(surface + ' [data-mica-responsive-role="overflow"]');
			await $(surface).waitForDisplayed();
			const setRoom = (width: number) =>
				browser.executeObsidian(
					(_, selector, px, source) => {
						const dock = document.querySelector<HTMLElement>(selector)!;
						const owner = source ? dock.closest<HTMLElement>(".cm-editor")! : dock.parentElement!;
						owner.dataset.micaTestDockRoom ??= owner.style.inlineSize;
						owner.style.inlineSize = px + "px";
					},
					surface,
					width,
					raw,
				);
			const strip = surface + " .mica-responsive-actions";
			const state = () =>
				browser.executeObsidian((_, sel) => {
					const dock = document.querySelector<HTMLElement>(sel)!;
					const box = dock.getBoundingClientRect();
					const strip = dock.querySelector<HTMLElement>(".mica-responsive-actions")!;
					const more = strip.querySelector<HTMLElement>(".mica-responsive-more")!;
					const visible = [...dock.querySelectorAll<HTMLButtonElement>("button")].filter(
						(e) => e.getClientRects().length,
					);
					const labels = Object.fromEntries(
						[...strip.querySelectorAll<HTMLButtonElement>("[data-mica-action]")].map((button) => [
							button.dataset.micaAction,
							button.ariaLabel,
						]),
					);
					return {
						originals: visible
							.filter((e) => ["revert", "save"].includes(e.dataset.micaDockAction ?? ""))
							.map((e) => e.dataset.micaDockAction),
						direct: [...strip.querySelectorAll<HTMLElement>("[data-mica-action]")]
							.filter((e) => e.getClientRects().length)
							.map((e) => e.dataset.micaAction),
						overflow: (more.dataset.micaOverflowActions || "").split(" ").filter(Boolean),
						labels,
						surfaceWidth: box.width,
						clipped: visible
							.filter((button) => {
								const r = button.getBoundingClientRect();
								return r.left < box.left - 1 || r.right > box.right + 1;
							})
							.map((button) => button.ariaLabel),
						pinned: visible
							.filter(
								(e) =>
									e.dataset.micaDockAction === "history" ||
									e.dataset.micaAction === "navigate" ||
									e.classList.contains("mica-long-scope") ||
									e.classList.contains("mica-source-dock-target"),
							)
							.map((e) => e.dataset.micaDockAction ?? e.dataset.micaAction ?? "copy"),
					};
				}, surface);
			const ids = custom
				? ["appearance", "jump-bottom", "revert", "save"]
				: ["save", "revert", "jump-top", "jump-bottom"];
			await setRoom(520);
			await browser
				.waitUntil(async () => (await state()).direct.includes("revert"))
				.catch(async (cause: unknown) => {
					throw new Error("Revert should be direct when there is room: " + JSON.stringify(await state()), {
						cause,
					});
				});
			const wide = await state();
			expect(wide.direct).toEqual(ids);
			expect(wide.overflow).toEqual([]);
			expect(wide.clipped).toEqual([]);
			expect(wide.originals).toEqual([]);
			expect(wide.pinned).toContain("history");
			for (const width of [285, narrowWidth]) {
				await setRoom(width);
				await browser
					.waitUntil(async () => {
						const packed = await state();
						return (
							(width === 285 || packed.overflow.length > 0) &&
							packed.surfaceWidth <= width &&
							!packed.clipped.length
						);
					})
					.catch(async (cause: unknown) => {
						throw new Error(
							"No reachable packed state at " + width + ": " + JSON.stringify(await state()),
							{ cause },
						);
					});
				const packed = await state();
				expect([...packed.direct, ...packed.overflow].sort()).toEqual([...ids].sort());
				expect(packed.direct).toEqual(ids.filter((id) => !packed.overflow.includes(id)));
				expect(packed.overflow).toEqual(ids.filter((id) => !packed.direct.includes(id)));
				expect(packed.clipped).toEqual([]);
				expect(packed.originals).toEqual([]);
				expect(packed.pinned).toEqual(wide.pinned);
			}
			const narrow = await state();
			expect(narrow.overflow).toContain("revert");
			await more.click();
			const currentMenu = () =>
				browser.executeObsidian(() =>
					Array.from(
						[...document.querySelectorAll<HTMLElement>("body > .menu")]
							.filter(
								(e) => e.getClientRects().length && e.win.getComputedStyle(e).pointerEvents !== "none",
							)
							.at(-1)
							?.querySelectorAll(".menu-item-title") ?? [],
						(e) => e.textContent?.trim(),
					),
				);
			await browser.waitUntil(async () => (await currentMenu()).includes("Revert all block changes to HEAD"));
			expect(await currentMenu()).toEqual(narrow.overflow.map((id) => narrow.labels[id]));
			await setRoom(520);
			await browser.waitUntil(
				async () => !(await more.isDisplayed()) && (await state()).direct.length === ids.length,
			);
			await browser.waitUntil(
				() =>
					browser.executeObsidian((_, sel) => {
						const active = document.activeElement;
						return Boolean(active?.closest(sel) && active.getAttribute("data-mica-action"));
					}, strip),
				{ timeoutMsg: "Focus did not return to a promoted action when More vanished" },
			);
			await browser.waitUntil(async () => !(await currentMenu()).includes("Revert all block changes to HEAD"));
			await setRoom(narrowWidth);
			await browser.waitUntil(async () => (await state()).overflow.includes("revert"));
			await browser.keys("Enter");
			await clickLatestMenuItem("Revert all block changes to HEAD");
			await browser.waitUntil(
				async () =>
					(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), file)) === content,
			);
		});
	}
});
