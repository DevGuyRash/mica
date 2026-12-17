import { $, browser, expect } from "@wdio/globals";
import { Key } from "webdriverio";
import { seedAndOpenNote } from "../helpers";
import { assertPhoneViewport, tap, tapMenuItem, touchPoint, type TouchPoint } from "../touch";

// Chromium drops later W3C touch moves when a held gesture spans commands.
// Use its native touch protocol to observe dwell and revalidate before lift.
async function contact(
	type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
	point?: TouchPoint,
): Promise<void> {
	await browser.sendCommand("Input.dispatchTouchEvent", {
		type,
		touchPoints: point ? [{ ...point, id: 0 }] : [],
	});
}

async function assertSaved(note: string, expected: string): Promise<void> {
	let observed: { editor: string | null; disk: string } | null = null;
	try {
		await browser.waitUntil(async () => {
			observed = await browser.executeObsidian(async ({ app, obsidian }, path) => {
				const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
				return {
					editor: view?.file?.path === path ? view.editor.getValue() : null,
					disk: await app.vault.adapter.read(path),
				};
			}, note);
			return observed.editor === expected && observed.disk === expected;
		});
	} catch (cause) {
		throw new Error(`Unexpected editor or disk bytes for ${note}: ${JSON.stringify({ expected, observed })}`, {
			cause,
		});
	}
}

describe("Touch qualification: destructive-action boundaries and history", function () {
	before(assertPhoneViewport);

	it("combines only at a visible dwell target and uncombines back to exact bytes", async function () {
		const note = "Mobile-combine.md";
		const block = '.mica-lp[data-mica-block-id="mobile-combine"]';
		const prefix =
			'---\nmica-id: "018f7c36-8d5e-7ae6-9ac4-8b277363a0b1"\n---\n\n# Unrelated title\n\n```mica id=mobile-combine\n';
		const sections = "Alpha paragraph.\n\nBeta paragraph.\n";
		const suffix = "```\n\nUnrelated tail.\n";
		const source = prefix + sections + suffix;
		await seedAndOpenNote(note, source);
		const region = (body: string) =>
			$(block).$(
				`.//*[contains(concat(' ',normalize-space(@class),' '),' mica-region ')][.//p[normalize-space(.)=${JSON.stringify(body)}]]`,
			);
		const grip = region("Alpha paragraph.").$(".mica-region-grip");
		const target = region("Beta paragraph.");
		await target.waitForDisplayed();
		const start = await touchPoint(await grip, "first section drag grip", true);
		const ownership = await browser.execute(
			(handle) => getComputedStyle(handle).touchAction,
			await grip.getElement(),
		);
		expect(ownership).toBe("none");
		type Probe = Window & {
			micaTouchDrag?: {
				abort: AbortController;
				events: Array<[string, number, number, string, number, boolean]>;
			};
		};
		await browser.execute(() => {
			const abort = new AbortController();
			const events: NonNullable<Probe["micaTouchDrag"]>["events"] = [];
			(window as Probe).micaTouchDrag = { abort, events };
			for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const) {
				window.addEventListener(
					type,
					(event) => {
						if (events.length < 96)
							events.push([
								event.type,
								event.clientX,
								event.clientY,
								event.pointerType,
								event.pointerId,
								event.isTrusted,
							]);
					},
					{ capture: true, signal: abort.signal },
				);
			}
		});
		let touching = false;
		try {
			await contact("touchStart", start);
			touching = true;
			await contact("touchMove", { ...start, x: start.x - 10 });
			await browser.waitUntil(() => $("body.mica-dnd-active").isExisting(), {
				timeoutMsg: "Touch did not start a real Mica drag",
			});
			const end = await touchPoint(await target, "reachable second section");
			await contact("touchMove", end);
			const marker = $("body > .mica-drop-indicator.is-combine-ready");
			try {
				await browser.waitUntil(
					() =>
						browser.execute(
							(point) =>
								(window as Probe).micaTouchDrag?.events.some(
									([type, x, y, kind, , trusted]) =>
										type === "pointermove" &&
										kind === "touch" &&
										trusted &&
										Math.hypot(x - point.x, y - point.y) < 1,
								),
							end,
						),
					{ timeout: 3_000, timeoutMsg: "No trusted touch move reached the dwell target" },
				);
				await marker.waitForDisplayed({
					timeout: 3_000,
					timeoutMsg: "The touch dwell did not advertise Combine",
				});
			} catch (cause) {
				const observed = await browser.execute(
					(region, point) => {
						const box = (node?: Element | null) => node?.getBoundingClientRect().toJSON();
						const hit = document.elementFromPoint(point.x, point.y);
						const indicator = document.querySelector("body > .mica-drop-indicator");
						return {
							dragging: document.body.classList.contains("mica-dnd-active"),
							target: box(region),
							targetClasses: region.className,
							scroll: box(region.closest(".cm-scroller")),
							hit: hit?.closest(".mica-region")?.textContent ?? hit?.className ?? null,
							markerClasses: indicator?.className,
							marker: box(indicator),
							events: (window as Probe).micaTouchDrag?.events,
							registered: "micaCombine" in region && region.micaCombine !== null,
						};
					},
					await target.getElement(),
					end,
				);
				throw new Error("Touch dwell did not advertise Combine: " + JSON.stringify({ start, end, observed }), {
					cause,
				});
			}
			expect(
				await browser.execute(
					(indicator, section, point) => {
						const bounds = indicator.getBoundingClientRect();
						const visible = section.getBoundingClientRect();
						return (
							bounds.top >= 0 &&
							bounds.bottom <= innerHeight &&
							point.x >= bounds.left &&
							point.x < bounds.right &&
							point.y >= bounds.top &&
							point.y < bounds.bottom &&
							Math.abs(bounds.width - visible.width) < 3 &&
							Math.abs(bounds.height - visible.height) < 3
						);
					},
					await marker,
					await target,
					end,
				),
			).toBe(true);
			await contact("touchEnd");
			touching = false;
			await $("body.mica-dnd-active").waitForExist({ reverse: true });
		} finally {
			try {
				if (touching) await contact("touchCancel");
			} finally {
				await browser.execute(() => {
					const owner = window as Probe;
					owner.micaTouchDrag?.abort.abort();
					delete owner.micaTouchDrag;
				});
			}
		}
		const combined = prefix + ":::section\n" + sections + ":::\n" + suffix;
		await assertSaved(note, combined);
		const logical = $(block + " .mica-logical-section");
		await logical.waitForDisplayed();
		const uncombine = logical.$('button[data-mica-action="uncombine"]');
		if (await uncombine.isDisplayed()) await tap(await uncombine, "Uncombine section", true);
		else {
			await tap(await logical.$('button[aria-label="Section actions"]'), "combined Section actions", true);
			await tapMenuItem("Uncombine section");
		}
		await assertSaved(note, source);
	});

	it("saves a touch edit, labels its earlier checkpoint, and restores the exact note", async function () {
		const note = "Mobile-history.md";
		const id = "mobile-history";
		const block = `.mica-lp[data-mica-block-id="${id}"]`;
		const before = "Before the mobile edit.";
		const after = "Edited by touch and saved.";
		const source = `---\nmica-id: "018f7c36-8d5e-7ae6-9ac4-8b277363a0b2"\n---\n\n# Keep this header\n\n\`\`\`mica id=${id}\n${before}\n\`\`\`\n\nKeep this tail.\n`;
		type Host = { plugins: { getPlugin(id: string): { settings: { autoSnapshotEnabled: boolean } } } };
		const prior = await browser.executeObsidian(({ app }) => {
			const settings = (app as unknown as Host).plugins.getPlugin("mica").settings;
			const initial = settings.autoSnapshotEnabled;
			settings.autoSnapshotEnabled = false;
			return initial;
		});
		const list = () =>
			browser.executeObsidian((_, path, blockId) => window.mica.versionsList(path, blockId), note, id);
		try {
			await seedAndOpenNote(note, source);
			const save = $(block + " .mica-save-now");
			await tap(await save, "Save the first checkpoint", true);
			const initial = await browser.waitUntil(
				async () => {
					const result = await list();
					return result.length === 1 ? result[0] : false;
				},
				{ timeoutMsg: "The first real Save version did not create a checkpoint" },
			);
			const prose = $(block + " .mica-region.is-editable .mica-md-inner p");
			await tap(await prose, "Edit the rendered section", true);
			const editor = $(block + " .mica-region.is-editing .mica-mdeditor");
			await tap(await editor, "Place the caret in the quick editor", true);
			await browser.waitUntil(
				async () =>
					browser.execute(
						(host) => {
							const focus = host.shadowRoot?.activeElement;
							return focus instanceof HTMLElement && focus.isContentEditable;
						},
						await editor.getElement(),
					),
				{ timeoutMsg: "The quick editor did not accept a focused touch caret" },
			);
			await browser.keys([Key.Ctrl, "a"]);
			await browser.keys(after);
			const renderedDraft = await browser.execute(
				(host) => host.shadowRoot?.querySelector(".cm-content")?.textContent,
				await editor.getElement(),
			);
			expect(renderedDraft).toBe(after);
			await tap(await $(block + " .mica-qe-save"), "Save the quick edit", true);
			await assertSaved(note, source.replace(before, after));
			await tap(await save, "Checkpoint the edited note", true);
			await browser.waitUntil(async () => (await list()).length === 2, { timeoutMsg: "Edit checkpoint missing" });

			await tap(await $(block + " .mica-chip"), "Open History", true);
			const timeline = $(".mica-versions-modal");
			await timeline.waitForDisplayed();
			const earlier = timeline.$(`.mica-vrow[data-mica-version="${initial.versionId}"]`);
			const menu = earlier.$('button[aria-label="Version actions"]');
			await tap(await menu, "Earlier checkpoint actions", true);
			await tapMenuItem("Add label…");
			const form = $(".mica-version-label-modal");
			const field = form.$('input[aria-label="Version label"]');
			await tap(await field, "Version label", true);
			await field.setValue("Before touch edit");
			await tap(await form.$("button=Save label"), "Save label", true);
			await form.waitForExist({ reverse: true, timeoutMsg: "Touch did not close the submitted label form" });
			await browser.waitUntil(
				async () =>
					(await list()).find((version) => version.versionId === initial.versionId)?.label ===
					"Before touch edit",
				{ timeoutMsg: "The label was not persisted on the same checkpoint" },
			);
			expect(await earlier.$(".mica-vrow-label").getText()).toBe("Before touch edit");
			await tap(await menu, "Restore older checkpoint menu", true);
			await tapMenuItem("Restore as new checkpoint");
			await assertSaved(note, source);
			const restored = await list();
			expect(restored).toHaveLength(3);
			expect(restored.find((version) => version.versionId === initial.versionId)?.label).toBe(
				"Before touch edit",
			);
		} finally {
			await browser.executeObsidian(({ app }, original) => {
				(app as unknown as Host).plugins.getPlugin("mica").settings.autoSnapshotEnabled = original;
			}, prior);
		}
	});
});
