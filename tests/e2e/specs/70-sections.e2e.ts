import { browser, expect } from "@wdio/globals";
import type { Menu } from "obsidian";
import { clickLatestMenuItem as clickMenuItem, seedAndOpenNote } from "../helpers";

async function seedAndOpen(path: string, content: string): Promise<void> {
	await seedAndOpenNote(path, content, { overwriteExisting: true });
}

async function documentSource(): Promise<string> {
	return browser.executeObsidian(({ app, obsidian }) => {
		return app.workspace.getActiveViewOfType(obsidian.MarkdownView)?.editor.getValue() ?? "";
	});
}

function clickLatestMenuItem(title: string): Promise<void> {
	return clickMenuItem(title, true);
}

async function expectOneLogicalEditor(expected: string): Promise<void> {
	await browser.waitUntil(
		() =>
			browser.executeObsidian(({ app, obsidian }) => {
				const root = app.workspace.getActiveViewOfType(obsidian.MarkdownView)?.containerEl;
				return (
					root?.querySelectorAll(".mica-lp .mica-logical-section").length === 1 &&
					root.querySelectorAll(".mica-lp .mica-region").length === 1
				);
			}),
		{ timeout: 8000, timeoutMsg: "the normalized body did not render as one logical region" },
	);
	await browser.executeObsidian(({ app, obsidian }) => {
		const root = app.workspace.getActiveViewOfType(obsidian.MarkdownView)?.containerEl;
		(root?.querySelector(".mica-lp .mica-logical-section .mica-md") as HTMLElement | null)?.click();
	});
	await browser.waitUntil(
		() =>
			browser.executeObsidian(({ app, obsidian }) => {
				const root = app.workspace.getActiveViewOfType(obsidian.MarkdownView)?.containerEl;
				return root?.querySelectorAll(".mica-lp .mica-logical-section .mica-mdeditor").length === 1;
			}),
		{ timeout: 8000, timeoutMsg: "the normalized body did not open one logical editor" },
	);
	const state = await browser.executeObsidian(({ app, obsidian }) => {
		const root = app.workspace.getActiveViewOfType(obsidian.MarkdownView)?.containerEl;
		const host = root?.querySelector(".mica-lp .mica-logical-section .mica-mdeditor") as
			(HTMLElement & { micaEditor?: { getValue(): string } }) | null;
		return {
			editors: root?.querySelectorAll(".mica-lp .mica-mdeditor").length ?? -1,
			value: host?.micaEditor?.getValue() ?? null,
		};
	});
	expect(state.editors).toBe(1);
	expect(state.value).toBe(expected);
	await browser.executeObsidian(({ app, obsidian }) => {
		const root = app.workspace.getActiveViewOfType(obsidian.MarkdownView)?.containerEl;
		(root?.querySelector(".mica-lp .mica-qe-cancel") as HTMLButtonElement | null)?.click();
	});
	await browser.waitUntil(
		() =>
			browser.executeObsidian(({ app, obsidian }) => {
				const root = app.workspace.getActiveViewOfType(obsidian.MarkdownView)?.containerEl;
				return root?.querySelectorAll(".mica-lp .mica-mdeditor").length === 0;
			}),
		{ timeout: 8000, timeoutMsg: "the unchanged normalized editor did not close" },
	);
}

describe("structured sections", function () {
	it("keeps multiple paragraphs typed in one text editor as one section", async function () {
		await seedAndOpen("MultiParagraphSection.md", "Intro.\n\n```mica id=multi-paragraph\nAlpha\n```\n");
		await browser.waitUntil(
			() => browser.executeObsidian(() => Boolean(document.querySelector(".mica-lp .mica-region .mica-md"))),
			{ timeout: 8000, timeoutMsg: "the text section never rendered" },
		);
		await browser.executeObsidian(() => {
			(document.querySelector(".mica-lp .mica-region .mica-md") as HTMLElement).click();
		});
		await browser.waitUntil(
			() => browser.executeObsidian(() => Boolean(document.querySelector(".mica-lp .mica-region.is-editing"))),
			{ timeout: 8000, timeoutMsg: "the text editor never opened" },
		);
		await browser.executeObsidian(() => {
			const host = document.querySelector(".mica-lp .mica-region.is-editing .mica-mdeditor") as HTMLElement & {
				micaEditor?: { setValue(value: string): void };
			};
			host.micaEditor?.setValue("Alpha\n\nBeta\n\n\nGamma");
			(document.querySelector(".mica-lp .mica-qe-save") as HTMLButtonElement).click();
		});
		await browser.waitUntil(
			async () =>
				(await documentSource()).includes(":::section\nAlpha\n\nBeta\n\n\nGamma\n:::\n") &&
				(await browser.executeObsidian(() => document.querySelectorAll(".mica-lp .mica-region").length)) === 1,
			{ timeout: 8000, timeoutMsg: "the paragraphs split into separate visual sections" },
		);
		expect(
			await browser.executeObsidian(() => Boolean(document.querySelector(".mica-lp .mica-logical-section"))),
		).toBe(true);
	});

	it("restores normalized history as one logical editor", async function () {
		const note = "NormalizedHistorySection.md";
		const block = "normalized-history-section";
		const historicalBody =
			'Historical paragraph.\n\n> [!note] Historical detail\n> Keep this attached.\n\n```js\nconsole.log("historical");\n```\n';
		const currentBody =
			'Current paragraph.\n\n> [!tip] Current detail\n> Keep this attached too.\n\n```ts\nconsole.log("current");\n```\n';
		const historical = `:::section\n${historicalBody}:::\n`;
		const current = `:::section\n${currentBody}:::\n`;
		await seedAndOpen(note, `Intro.\n\n\`\`\`\`mica id=${block}\n${historical}\`\`\`\`\n`);
		await browser.executeObsidian((_, path) => window.mica.versionsSnapshot(path), note);
		const [historicalVersion] = await browser.executeObsidian(
			(_, path, id) => window.mica.versionsList(path, id),
			note,
			block,
		);
		if (!historicalVersion) throw new Error("the historical normalized version was not snapshotted");

		await browser.executeObsidian(
			async (_, path, id, source) => window.mica.blockUpdate(path, id, source),
			note,
			block,
			current,
		);
		await browser.waitUntil(
			async () =>
				(await browser.executeObsidian((_, path, id) => window.mica.blockRead(path, id), note, block)) ===
				current,
			{ timeout: 8000, timeoutMsg: "the current normalized body did not become live" },
		);
		await expectOneLogicalEditor(currentBody);

		await browser.executeObsidian(
			(_, path, id, hash) => window.mica.versionsRevert(path, id, hash),
			note,
			block,
			historicalVersion.hash,
		);
		await browser.waitUntil(
			async () =>
				(await browser.executeObsidian((_, path, id) => window.mica.blockRead(path, id), note, block)) ===
				historical,
			{ timeout: 8000, timeoutMsg: "the historical normalized body did not restore byte-exactly" },
		);
		await expectOneLogicalEditor(historicalBody);
	});

	it("edits a named code block and grows both inner and Mica fences safely", async function () {
		await seedAndOpen("StructuredCode.md", "Intro.\n\n````mica id=code-structured\n```md\n# before\n```\n````\n");
		await browser.waitUntil(
			() =>
				browser.executeObsidian(() =>
					Boolean(document.querySelector('.mica-lp .mica-region [data-mica-actions~="fields"]')),
				),
			{ timeout: 8000, timeoutMsg: "the structured code action never rendered" },
		);
		await browser.executeObsidian(() => {
			(document.querySelector('.mica-lp .mica-region [data-mica-actions~="fields"]') as HTMLElement).click();
		});
		await clickLatestMenuItem("Edit language and code…");
		await browser.waitUntil(
			() => browser.executeObsidian(() => Boolean(document.querySelector(".mica-lightbox .mica-codeedit-info"))),
			{ timeout: 8000, timeoutMsg: "the structured code editor never opened" },
		);
		const editorState = await browser.executeObsidian(() => {
			const modal = document.querySelector(".mica-lightbox") as HTMLElement;
			const info = modal.querySelector(".mica-codeedit-info") as HTMLInputElement;
			const host = modal.querySelector(".mica-mdeditor") as HTMLElement & {
				micaEditor?: { setValue(value: string): void };
			};
			const kind = host.shadowRoot?.querySelector<HTMLElement>(".cm-editor")?.dataset.micaEditorKind ?? "";
			info.value = "typescript";
			info.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
			host.micaEditor?.setValue("const value = 2;\n````\n");
			(modal.querySelector("button.mod-cta") as HTMLButtonElement).click();
			return { language: info.defaultValue || "md", kind };
		});
		expect(editorState.kind).toBe("code");
		await browser.waitUntil(
			async () => {
				const source = await documentSource();
				return (
					source.includes("``````mica id=code-structured") &&
					source.includes("`````typescript\nconst value = 2;\n````\n`````\n``````")
				);
			},
			{ timeout: 8000, timeoutMsg: "the structured code edit or fence growth did not commit" },
		);
	});

	it("projects nested callout code into the same structured editor", async function () {
		await seedAndOpen(
			"NestedStructuredCode.md",
			"Intro.\n\n````mica id=nested-code\n> [!note] Parent\n> before\n> ```js\n> const nested = 1;\n> ```\n> after\n````\n",
		);
		await browser.waitUntil(
			() =>
				browser.executeObsidian(() =>
					Boolean(document.querySelector('.mica-lp .mica-nested-code [data-mica-actions~="edit"]')),
				),
			{ timeout: 8000, timeoutMsg: "nested code did not receive unambiguous tools" },
		);
		await browser.executeObsidian(() => {
			(document.querySelector('.mica-lp .mica-nested-code [data-mica-actions~="edit"]') as HTMLElement).click();
		});
		await clickLatestMenuItem("Edit this code block");
		await browser.waitUntil(
			() => browser.executeObsidian(() => Boolean(document.querySelector(".mica-lightbox .mica-codeedit-info"))),
			{ timeout: 8000, timeoutMsg: "nested code editor never opened" },
		);
		await browser.executeObsidian(() => {
			const modal = document.querySelector(".mica-lightbox") as HTMLElement;
			const host = modal.querySelector(".mica-mdeditor") as HTMLElement & {
				micaEditor?: { setValue(value: string): void };
			};
			host.micaEditor?.setValue("const nested = 2;");
			(modal.querySelector("button.mod-cta") as HTMLButtonElement).click();
		});
		await browser.waitUntil(async () => (await documentSource()).includes("> const nested = 2;\n> ```"), {
			timeout: 8000,
			timeoutMsg: "the nested code edit did not splice back into the callout",
		});
	});

	it("converts among rendered Markdown, callout, code, and source editing", async function () {
		await seedAndOpen("SectionModes.md", "Intro.\n\n```mica id=section-modes\nAlpha **bold**\n```\n");
		await browser.waitUntil(
			() =>
				browser.executeObsidian(() =>
					Boolean(document.querySelector(".mica-lp .mica-region .mica-entity-menu")),
				),
			{ timeout: 8000, timeoutMsg: "section mode control never rendered" },
		);
		await browser.executeObsidian(() => {
			(document.querySelector(".mica-lp .mica-region .mica-entity-menu") as HTMLElement).click();
		});
		await clickLatestMenuItem("Convert to Callout");
		await browser.waitUntil(async () => (await documentSource()).includes("> [!note]\n> Alpha **bold**"), {
			timeout: 8000,
			timeoutMsg: "Markdown did not convert to a callout",
		});

		await browser.executeObsidian(() => {
			(document.querySelector(".mica-lp .mica-region .mica-entity-menu") as HTMLElement).click();
		});
		await clickLatestMenuItem("Convert to Code block");
		await browser.waitUntil(async () => (await documentSource()).includes("```\nAlpha **bold**\n```"), {
			timeout: 8000,
			timeoutMsg: "callout did not convert to a code block",
		});

		await browser.executeObsidian(() => {
			(document.querySelector(".mica-lp .mica-region .mica-entity-menu") as HTMLElement).click();
		});
		await clickLatestMenuItem("Edit source");
		await browser.waitUntil(
			() => browser.executeObsidian(() => Boolean(document.querySelector(".mica-lp .mica-region.is-editing"))),
			{ timeout: 8000, timeoutMsg: "source mode did not open the inline editor" },
		);
	});

	it("treats a callout as the section below it, and says the merge dissolves it", async function () {
		// Callouts and fenced code used to be absent from the combine index, which
		// silently redefined "the section below" as the next *prose* section:
		// combining downward from Alpha landed on Gamma and jumped the callout.
		const original = "Alpha para\n\n> [!note] Nota\n> Callout body\n\nGamma para\n";
		await seedAndOpen("CombineAcross.md", `Intro.\n\n\`\`\`mica id=combine-across\n${original}\`\`\`\n`);
		await browser.waitUntil(
			() => browser.executeObsidian(() => document.querySelectorAll(".mica-lp .mica-region").length >= 3),
			{ timeout: 8000, timeoutMsg: "the three regions never rendered" },
		);
		await browser.executeObsidian(() => {
			const first = document.querySelector<HTMLElement>(".mica-lp .mica-region");
			first?.querySelector<HTMLButtonElement>(".mica-entity-menu")?.click();
		});
		await clickLatestMenuItem("Combine");
		// The label names what is actually below and warns about the consequence,
		// which is the only thing the old "as Markdown" twin communicated.
		await clickLatestMenuItem("With the callout below (merged as Markdown)");
		await browser.waitUntil(
			async () => {
				const source = await documentSource();
				return source.includes(":::section\nAlpha para\n\n> [!note] Nota\n> Callout body\n:::\n");
			},
			{
				timeout: 8000,
				timeoutMsg: "combining downward did not merge with the callout directly below, in document order",
			},
		);
		expect(await documentSource()).toContain("Gamma para");
		await browser.executeObsidian(() => {
			(document.querySelector(".mica-lp .mica-logical-section .mica-entity-menu") as HTMLElement).click();
		});
		await clickLatestMenuItem("Uncombine section");
		await browser.waitUntil(async () => (await documentSource()).includes(original), {
			timeout: 8000,
			timeoutMsg: "uncombining did not restore the callout's bytes exactly",
		});
	});

	it("merges a whole run of sections in one action, and uncombines it exactly", async function () {
		const original = "Alpha para\n\nBeta para\n\nGamma para\n";
		await seedAndOpen("CombineRun.md", `Intro.\n\n\`\`\`mica id=combine-run\n${original}\`\`\`\n`);
		await browser.waitUntil(
			() => browser.executeObsidian(() => document.querySelectorAll(".mica-lp .mica-region").length >= 3),
			{ timeout: 8000, timeoutMsg: "the three regions never rendered" },
		);
		// The run action is offered from the first region, naming how far it reaches.
		await browser.executeObsidian(() => {
			const first = document.querySelector<HTMLElement>(".mica-lp .mica-region");
			first?.querySelector<HTMLButtonElement>(".mica-entity-menu")?.click();
		});
		await clickLatestMenuItem("Combine");
		await clickLatestMenuItem("This and the next 2");
		await browser.waitUntil(
			async () => (await documentSource()).includes(":::section\nAlpha para\n\nBeta para\n\nGamma para\n:::\n"),
			{ timeout: 8000, timeoutMsg: "the run did not merge into one section in document order" },
		);
		// One reduction, so one undo-able step, and exactly reversible.
		await browser.waitUntil(
			() => browser.executeObsidian(() => Boolean(document.querySelector(".mica-lp .mica-logical-section"))),
			{ timeout: 8000, timeoutMsg: "the merged run did not render as one region" },
		);
		await browser.executeObsidian(() => {
			(document.querySelector(".mica-lp .mica-logical-section .mica-entity-menu") as HTMLElement).click();
		});
		await clickLatestMenuItem("Uncombine section");
		await browser.waitUntil(async () => (await documentSource()).includes(original), {
			timeout: 8000,
			timeoutMsg: "uncombining the run did not restore the original bytes",
		});
	});

	it("dismisses each direct Combine menu on the first Escape without editing the note", async function () {
		await seedAndOpen(
			"CombineMenu.md",
			'---\nmica-id: "0191cf31-70e6-7d2e-9b4e-d1992bbca4fb"\n---\n\n' +
				"Intro.\n\n```mica id=combine-menu\nAlpha paragraph\n\nBeta paragraph\n```\n",
		);
		const regions = '.mica-lp[data-mica-block-id="combine-menu"] .mica-region';
		const groups = regions + ' [data-mica-action="combine"]';
		await browser.waitUntil(
			() => browser.executeObsidian((_, selector) => document.querySelectorAll(selector).length === 2, regions),
			{ timeout: 8000, timeoutMsg: "the two Combine regions never rendered" },
		);
		// Exercise the direct strip even when the mobile profile would pack
		// Combine into the ellipsis. Leave the separate dwell fixture at native width.
		await browser.executeObsidian((_, selector) => {
			for (const region of document.querySelectorAll<HTMLElement>(selector)) region.style.minWidth = "440px";
		}, regions);
		await browser.waitUntil(
			() =>
				browser.executeObsidian((_, selector) => {
					const buttons = document.querySelectorAll<HTMLButtonElement>(selector);
					return (
						buttons.length === 2 && Array.from(buttons).every((button) => button.getClientRects().length)
					);
				}, groups),
			{ timeout: 8000, timeoutMsg: "both direct Combine controls must be available" },
		);
		const before = await documentSource();
		type DeferredHostMenu = { resume?: () => void; menu?: Menu; dispose(): void };
		type MenuProbeWindow = Window & { micaDeferredCombineLoad?: DeferredHostMenu };
		await browser.executeObsidian(({ obsidian }, selector) => {
			const proto = obsidian.Menu.prototype;
			const show = proto.showAtPosition;
			const owner = window as MenuProbeWindow;
			const deferred: DeferredHostMenu = {
				dispose() {
					proto.showAtPosition = show;
					deferred.menu?.hide();
					delete owner.micaDeferredCombineLoad;
				},
			};
			owner.micaDeferredCombineLoad = deferred;
			proto.showAtPosition = function (this: Menu, ...args: Parameters<Menu["showAtPosition"]>): Menu {
				if (deferred.menu || document.activeElement !== document.querySelector(selector)) {
					return show.apply(this, args);
				}
				deferred.menu = this;
				const load = this.load;
				const ownLoad = Object.getOwnPropertyDescriptor(this, "load");
				// Capture the original callback that Obsidian actually schedules,
				// without changing how this Menu opens, hides or handles input.
				this.load = () => {
					deferred.resume = () => load.call(this);
				};
				try {
					return show.apply(this, args);
				} finally {
					if (ownLoad) Object.defineProperty(this, "load", ownLoad);
					else Reflect.deleteProperty(this, "load");
				}
			};
		}, groups);
		const checkCombineOptions = async (index: number, expected: string): Promise<void> => {
			const control = await browser.executeObsidian(
				(_, selector, position) => {
					const button = document.querySelectorAll<HTMLButtonElement>(selector)[position];
					button.focus();
					return {
						focused: document.activeElement === button,
						label: button.getAttribute("aria-label"),
						popup: button.getAttribute("aria-haspopup"),
						icon: button.querySelector("svg")?.innerHTML ?? "",
					};
				},
				groups,
				index,
			);
			expect(control.focused).toBe(true);
			expect(control.label).toBe("Combine");
			expect(control.popup).toBe("menu");
			expect(control.icon.length).toBeGreaterThan(0);
			// Sample the actual options once between real keys. Waiting for a
			// selection or sending a second Escape would miss the opening race.
			await browser.keys("Enter");
			const options = await browser.executeObsidian((_, selector) => {
				if (!document.querySelector(selector + '[aria-expanded="true"]')) return [];
				const menus = document.querySelectorAll<HTMLElement>("body > .menu");
				if (menus.length !== 1 || !menus[0].getClientRects().length) return [];
				return Array.from(menus[0].querySelectorAll(".menu-item-title"), (item) => item.textContent?.trim());
			}, groups);
			if (index === 0) {
				await browser.waitUntil(
					() =>
						browser.executeObsidian(() =>
							Boolean((window as MenuProbeWindow).micaDeferredCombineLoad?.resume),
						),
					{ timeoutMsg: "Obsidian did not schedule the original menu lifecycle callback" },
				);
			}
			await browser.keys("Escape");
			expect(options).toEqual([expected]);
			await browser.waitUntil(
				() =>
					browser.executeObsidian(
						(_, selector, position) => {
							const button = document.querySelectorAll<HTMLButtonElement>(selector)[position];
							return (
								!document.querySelector("body > .menu") &&
								document.activeElement === button &&
								button.getAttribute("aria-expanded") === "false"
							);
						},
						groups,
						index,
					),
				{ timeout: 8000, timeoutMsg: "one Escape did not dismiss Combine and return focus to its button" },
			);
		};
		// Both sections are prose, so neither direction warns about dissolving
		// anything — and each direction is one item, not a plain/as-Markdown pair
		// whose results were byte-identical. The first region has nothing above
		// it, which is how the neighbour index proves it is not guessing.
		try {
			await checkCombineOptions(0, "With the section below");
			// The first Escape closed the visible menu while the real host load
			// was pending. It must not revive a key scope that steals the next Enter.
			await browser.executeObsidian(() => {
				const held = (window as MenuProbeWindow).micaDeferredCombineLoad;
				if (!held?.resume) throw new Error("the original menu load is not held");
				held.resume();
				held.resume = undefined;
			});
			await checkCombineOptions(1, "With the section above");
		} finally {
			await browser.executeObsidian(() => (window as MenuProbeWindow).micaDeferredCombineLoad?.dispose());
		}

		// The second trigger still has focus. Reopen, then narrow its row so
		// Combine is packed into the ellipsis while its native menu is open.
		await browser.keys("Enter");
		const overflow = regions + ' [data-mica-responsive-role="overflow"][data-mica-overflow-actions~="combine"]';
		const narrowed = await browser.executeObsidian((_, selector) => {
			const open = document.querySelector(selector + '[aria-expanded="true"]');
			const row = open?.closest<HTMLElement>(".mica-region");
			if (!row) return false;
			row.style.minWidth = "0";
			row.style.width = "112px";
			return true;
		}, groups);
		expect(narrowed).toBe(true);
		await browser.waitUntil(
			() =>
				browser.executeObsidian(
					(_, direct, more) => {
						const open = document.querySelector(direct + '[aria-expanded="true"]');
						const ellipsis = open?.parentElement?.querySelector(more);
						return !!open && !open.getClientRects().length && !!ellipsis?.getClientRects().length;
					},
					groups,
					overflow,
				),
			{ timeout: 8000, timeoutMsg: "the open Combine action did not move into its overflow menu" },
		);
		await browser.keys("Escape");
		await browser.waitUntil(
			() =>
				browser.executeObsidian(
					(_, selector) =>
						!document.querySelector("body > .menu") && !!document.activeElement?.matches(selector),
					overflow,
				),
			{ timeout: 8000, timeoutMsg: "Escape should return focus to the control that now offers Combine" },
		);
		expect(await documentSource()).toBe(before);
	});

	it("combines after dwell with a themeable full-target indicator and can uncombine", async function () {
		await seedAndOpen(
			"CombineSections.md",
			"Intro.\n\n```mica id=combine-sections\nAlpha paragraph\n\nBeta paragraph\n```\n",
		);
		const block = '.mica-lp[data-mica-block-id="combine-sections"]';
		await browser.waitUntil(
			() =>
				browser.executeObsidian(
					(_, root) => document.querySelectorAll(root + " .mica-region").length === 2,
					block,
				),
			{ timeout: 8000, timeoutMsg: "the compatible regions never rendered" },
		);
		const feedback = await browser.executeObsidian(async (_, root) => {
			const regions = Array.from(document.querySelectorAll<HTMLElement>(root + " .mica-region"));
			const source = regions.find((region) => region.textContent?.includes("Alpha"));
			const target = regions.find((region) => region.textContent?.includes("Beta"));
			const grip = source?.querySelector(".mica-region-grip") as HTMLElement | null;
			if (!source || !target || !grip) return { ready: false, sameBox: false, plus: "", themed: false };
			const sourceRect = source.getBoundingClientRect();
			const targetRect = target.getBoundingClientRect();
			const x = targetRect.left + targetRect.width / 2;
			const y = targetRect.top + targetRect.height / 2;
			const event = (px: number, py: number): PointerEventInit => ({
				bubbles: true,
				cancelable: true,
				clientX: px,
				clientY: py,
				button: 0,
				pointerId: 17,
			});
			grip.dispatchEvent(new PointerEvent("pointerdown", event(sourceRect.right - 8, sourceRect.top + 8)));
			window.dispatchEvent(new PointerEvent("pointermove", event(sourceRect.right + 20, sourceRect.bottom + 20)));
			window.dispatchEvent(new PointerEvent("pointermove", event(x, y)));
			const deadline = performance.now() + 8000;
			while (!target.hasClass("mica-combine-ready") && performance.now() < deadline)
				await new Promise<number>((resolve) => window.requestAnimationFrame(resolve));
			const indicator = document.querySelector<HTMLElement>("body > .mica-drop-indicator");
			const indicatorRect = indicator?.getBoundingClientRect();
			const freshTarget = target.getBoundingClientRect();
			const result = {
				ready: Boolean(indicator?.classList.contains("is-combine-ready")),
				sameBox: Boolean(
					indicatorRect &&
					Math.abs(indicatorRect.width - freshTarget.width) < 3 &&
					Math.abs(indicatorRect.height - freshTarget.height) < 3,
				),
				plus: indicator ? getComputedStyle(indicator, "::after").content : "",
				themed: Boolean(getComputedStyle(document.body).getPropertyValue("--mica-combine-color").trim()),
			};
			window.dispatchEvent(new PointerEvent(result.ready ? "pointerup" : "pointercancel", event(x, y)));
			return result;
		}, block);
		expect(feedback.ready).toBe(true);
		expect(feedback.sameBox).toBe(true);
		expect(feedback.plus).toContain("+");
		expect(feedback.themed).toBe(true);
		// Alpha is written before Beta, so combining them keeps Alpha first no
		// matter which one was dragged onto which. This previously asserted the
		// reverse, pinning a silent reordering of the user's prose.
		await browser.waitUntil(
			async () => (await documentSource()).includes(":::section\nAlpha paragraph\n\nBeta paragraph\n:::\n"),
			{ timeout: 8000, timeoutMsg: "the compatible sections did not combine in document order" },
		);
		await browser.waitUntil(
			() =>
				browser.executeObsidian(
					(_, root) => Boolean(document.querySelector(root + " .mica-logical-section")),
					block,
				),
			{ timeout: 8000, timeoutMsg: "the logical section did not render as one region" },
		);
		await browser.executeObsidian((_, root) => {
			(document.querySelector(root + " .mica-logical-section .mica-entity-menu") as HTMLElement).click();
		}, block);
		await clickLatestMenuItem("Uncombine section");
		await browser.waitUntil(async () => !(await documentSource()).includes(":::section"), {
			timeout: 8000,
			timeoutMsg: "the logical wrapper did not uncombine",
		});
	});
});
