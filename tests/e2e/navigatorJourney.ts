import { $, browser, expect } from "@wdio/globals";
import { DEFAULT_DOCK_ACTION_LAYOUT } from "../../src/ui/dockConfig";
import { clickLatestMenuItem, seedAndOpenNote } from "./helpers";
import { tap, tapMenuItem, type TouchTarget } from "./touch";

const PANEL = '.mica-navpop[aria-label="Block navigator"]';
const control = (label: string) => $(`${PANEL} button[aria-label="${label}"]`);
const row = (label: string) => $(`${PANEL} .mica-nav-row[title="${label}"]`);

export const NESTED = [
	"tab: Working",
	"Working details.",
	"",
	"tab: Archive",
	":::grid Projects {cols=2}",
	":::cell Desk",
	":::tabs Tracks",
	":::tab Draft",
	"Draft details.",
	":::",
	":::tab Final",
	"Final details.",
	":::",
	":::",
	":::",
	":::",
	"",
	"tab: Empty",
];

export async function expectNavigateGeometry(dock: string, touch = false): Promise<void> {
	const actual = await browser.executeObsidian((_, selector) => {
		const owner = document.querySelector(selector);
		const nav = owner?.querySelector('[data-mica-action="navigate"]');
		const label = nav?.querySelector(".mica-long-dock-verb")?.getBoundingClientRect();
		const chevron = nav?.querySelector(".mica-long-scope-chevron")?.getBoundingClientRect();
		const button = nav?.getBoundingClientRect();
		const copy = owner?.querySelector(".mica-long-scope")?.getBoundingClientRect();
		if (!button || !label || !chevron) return null;
		const fits = (rect: DOMRect) =>
			rect.width > 0 && rect.left >= button.left - 0.5 && rect.right <= button.right + 0.5;
		return {
			contentFits: fits(label) && fits(chevron),
			separateFromCopy: !copy?.width || copy.right <= button.left + 0.5 || copy.left >= button.right - 0.5,
			height: button.height,
			touchWidth: button.width >= 40,
		};
	}, dock);
	expect(actual?.contentFits).toBe(true);
	expect(actual?.separateFromCopy).toBe(true);
	if (touch) {
		expect(actual?.height ?? 0).toBeGreaterThanOrEqual(40);
		expect(actual?.touchWidth).toBe(true);
	}
}

export async function exerciseTravelingNavigator(journey: "desktop" | "direct-touch" | "packed-touch"): Promise<void> {
	const phone = journey !== "desktop";
	const packed = journey === "packed-touch";
	const dockActions = packed ? [...DEFAULT_DOCK_ACTION_LAYOUT] : ["navigator"];
	type Host = {
		plugins: { getPlugin(id: string): { settings: { dockActionLayout: string[] } } };
		vault: { getConfig(key: string): boolean; setConfig(key: string, value: boolean): void };
		mobileNavbar: { hideNavigation(): void; restoreNavigation(): void };
	};
	const prior = await browser.executeObsidian(({ app }, actions) => {
		const host = app as unknown as Host;
		const settings = host.plugins.getPlugin("mica").settings;
		const layout = settings.dockActionLayout;
		settings.dockActionLayout = actions;
		return {
			layout,
			header: host.vault.getConfig("showViewHeader"),
			floating: host.vault.getConfig("floatingNavigation"),
			hidden: document.body.classList.contains("is-hidden-nav"),
		};
	}, dockActions);
	try {
		const id = packed ? "nav-packed-traveling" : "nav-traveling";
		const note = packed ? "Navigator-packed-phone-dock.md" : "Navigator-dock.md";
		const block = `.mica-lp[data-mica-block-id="${id}"]`;
		const lines = Array.from({ length: 45 }, (_, index) => [
			":::section",
			`Traveling section ${index}.`,
			":::",
		]).flat();
		const source = [
			...(packed ? ["---", 'mica-id: "018f7c36-8d5e-7ae6-9ac4-8b277363a0b3"', "---", ""] : []),
			"# Navigator",
			"",
			"```mica id=" + id + (packed ? ' name="A long mobile review with several traveling controls"' : ""),
			...NESTED.slice(0, 2),
			...lines,
			...NESTED.slice(2),
			"```",
			"",
		].join("\n");
		await seedAndOpenNote(note, source, { overwriteExisting: true });
		await $(block).waitForDisplayed();
		await browser.executeObsidian((_, root) => {
			const card = document.querySelector<HTMLElement>(root)!;
			const editor = card.closest<HTMLElement>(".cm-editor")!;
			const scroll = card.closest<HTMLElement>(".cm-scroller")!;
			editor.dataset.navigatorTest = "travel";
			scroll.scrollTop +=
				card.getBoundingClientRect().top +
				card.clientHeight / 2 -
				scroll.getBoundingClientRect().top -
				scroll.clientHeight / 2;
			scroll.dispatchEvent(new Event("scroll"));
		}, block);
		const dock =
			'[data-navigator-test="travel"] .mica-live-long-dock-portal .mica-long-dock > .mica-long-travel:not(.is-jumps-only)';
		const direct = $(dock + ' [data-mica-action="navigate"]');
		const more = $(dock + ' [data-mica-responsive-role="overflow"]');
		await browser.waitUntil(
			async () =>
				(await $(block).getAttribute("data-mica-long-placement")) === "middle" && (await direct.isDisplayed()),
			{ timeoutMsg: "The traveling dock with Object navigator never became available" },
		);
		const setPhoneChrome = async (floating: boolean, hidden: boolean): Promise<void> => {
			const state = await browser.executeObsidian(
				async ({ app }, selector, floats, hides) => {
					const host = app as unknown as Host;
					host.vault.setConfig("showViewHeader", false);
					host.vault.setConfig("floatingNavigation", floats);
					const sample = () => {
						const header = document
							.querySelector(selector)
							?.closest(".workspace-leaf-content")
							?.querySelector<HTMLElement>(".view-header");
						if (!header) throw new Error("The emulated Obsidian view did not have its native phone header");
						const classes = document.body.classList;
						const style = getComputedStyle(header);
						return {
							phone: classes.contains("is-phone") && matchMedia("(any-pointer: coarse)").matches,
							preference: host.vault.getConfig("showViewHeader"),
							preferenceClass: classes.contains("show-view-header"),
							floating: classes.contains("is-floating-nav"),
							hidden: classes.contains("is-hidden-nav"),
							display: style.display,
							opacity: style.opacity,
						};
					};
					const waitForChrome = async (hidden: boolean) => {
						const deadline = performance.now() + 2500;
						let stable = 0;
						let state = sample();
						do {
							await new Promise<void>((resolve) => setTimeout(resolve, 20));
							state = sample();
							if (
								state.phone &&
								state.preference === false &&
								!state.preferenceClass &&
								state.floating === floats &&
								state.hidden === hidden &&
								state.display === "flex" &&
								state.opacity === (hidden ? "0" : "1")
							)
								stable++;
							else stable = 0;
						} while (stable < 3 && performance.now() < deadline);
						return { state, stable };
					};
					// Settings and the previous touch can still be restoring the native
					// header. Establish the requested mode in a settled shown state
					// before applying the next (hidden) state exactly once.
					host.mobileNavbar.restoreNavigation();
					const shown = await waitForChrome(false);
					if (shown.stable < 3)
						throw new Error(`Native phone chrome did not settle shown: ${JSON.stringify(shown.state)}`);
					if (!hides) return shown.state;
					host.mobileNavbar.hideNavigation();
					const hidden = await waitForChrome(true);
					if (hidden.stable < 3)
						throw new Error(`Native phone chrome did not settle hidden: ${JSON.stringify(hidden.state)}`);
					return hidden.state;
				},
				block,
				floating,
				hidden,
			);
			expect(state).toEqual({
				phone: true,
				preference: false,
				preferenceClass: false,
				floating,
				hidden,
				display: "flex",
				opacity: hidden ? "0" : "1",
			});
		};
		const activate = async (trigger: TouchTarget, label: string): Promise<number | null> => {
			if (phone) return (await tap(trigger, label)).y;
			await (await trigger.getElement()).click();
			return null;
		};
		const open = async () => {
			await expectNavigateGeometry(dock, phone);
			const y = await activate(await direct, "Navigate");
			if (phone) await tapMenuItem("Object Navigator");
			else await clickLatestMenuItem("Object Navigator");
			await $(PANEL).waitForDisplayed();
			return y;
		};
		const close = async () => {
			if (phone) await activate(await control("Close navigator"), "Close navigator");
			else await browser.keys("Escape");
			await $(PANEL).waitForExist({ reverse: true });
		};
		const expectExpanded = async () => {
			expect(await control("Collapse Working").getAttribute("aria-expanded")).toBe("true");
			expect(await row("Working details.").isDisplayed()).toBe(true);
		};
		if (packed) {
			await setPhoneChrome(true, true);
			await browser.waitUntil(
				async () =>
					(await more.isDisplayed()) &&
					(await direct.isDisplayed()) &&
					Boolean(await more.getAttribute("data-mica-overflow-actions")),
				{ timeoutMsg: "Navigation was not direct alongside genuinely packed secondary actions" },
			);
			await open();
			await expectExpanded();
			await tap(await $(PANEL + ' [data-mica-nav-action="collapse-all"]'), "Collapse all");
			expect(await row("Working details.").isDisplayed()).toBe(false);
			await tap(await control("Expand tabs"), "Open only the root tabs branch");
			expect(await control("Expand Working").getAttribute("aria-expanded")).toBe("false");
			expect(await control("Expand Archive").getAttribute("aria-expanded")).toBe("false");
			expect(await row("Final details.").isDisplayed()).toBe(false);
			await tap(await $(PANEL + ' [data-mica-nav-action="expand-all"]'), "Expand all");
			await expectExpanded();
			expect(await control("Collapse Archive").getAttribute("aria-expanded")).toBe("true");
			expect(await control("Collapse Final").getAttribute("aria-expanded")).toBe("true");
			await close();
			expect(await browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), note)).toBe(source);
			return;
		}
		if (phone) await setPhoneChrome(true, false);
		await open();
		await activate(await control("Collapse Working"), "Collapse Working");
		expect(await row("Working details.").isDisplayed()).toBe(false);
		expect(await row("Archive").isDisplayed()).toBe(true);
		await close();
		if (phone) await setPhoneChrome(true, true);
		await open();
		await expectExpanded();
		await close();
		if (phone) {
			await setPhoneChrome(false, false);
			const visibleY = await open();
			await expectExpanded();
			await close();
			await setPhoneChrome(false, true);
			const hiddenY = await open();
			await expectExpanded();
			// Obsidian restores its hidden chrome on a tap; the dock must not
			// move out from under the tap before the click is dispatched.
			const restored = await browser.execute(() => !document.body.classList.contains("is-hidden-nav"));
			expect(restored).toBe(true);
			expect(hiddenY).toBe(visibleY);
			await close();
		}
	} finally {
		await browser.executeObsidian(
			({ app }, original, wasPhone) => {
				const host = app as unknown as Host;
				host.plugins.getPlugin("mica").settings.dockActionLayout = original.layout;
				if (wasPhone) {
					host.vault.setConfig("showViewHeader", original.header);
					host.vault.setConfig("floatingNavigation", original.floating);
					if (original.hidden) host.mobileNavbar.hideNavigation();
					else host.mobileNavbar.restoreNavigation();
				}
				document
					.querySelector<HTMLElement>('[data-navigator-test="travel"]')
					?.removeAttribute("data-navigator-test");
			},
			prior,
			phone,
		);
	}
}
