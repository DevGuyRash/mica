import { $, $$, browser } from "@wdio/globals";

export type TouchTarget = ReturnType<typeof $> | WebdriverIO.Element;
export type TouchPoint = { x: number; y: number };

export function touchPointer(id: string) {
	return browser.action("pointer", { id, parameters: { pointerType: "touch" } });
}

/** Keep fixture scrolling separate from the input being qualified. Require a
 * stable, reachable tap point after native chrome and animations have settled. */
export async function touchPoint(target: TouchTarget, label: string, center = false): Promise<TouchPoint> {
	const resolved = await target.getElement();
	await resolved.waitForDisplayed();
	const result = await browser.execute(
		(element, scroll) => {
			if (scroll) element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
			return new Promise<{ point: { x: number; y: number } | null; intercepted: string | null }>((resolve) => {
				let frames = 0;
				let usable = 0;
				let last: { x: number; y: number } | undefined;
				const sample = () => {
					const rect = element.getBoundingClientRect();
					const point = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
					const hit = element.ownerDocument.elementFromPoint(point.x, point.y);
					const same = last?.x === point.x && last.y === point.y;
					usable = element.contains(hit) ? (same ? usable + 1 : 1) : 0;
					last = point;
					if (usable === 16) resolve({ point, intercepted: null });
					else if (++frames === 80)
						resolve({
							point: null,
							intercepted: hit?.getAttribute("aria-label") ?? hit?.getAttribute("class") ?? null,
						});
					else requestAnimationFrame(sample);
				};
				requestAnimationFrame(sample);
			});
		},
		resolved,
		center,
	);
	if (!result.point)
		throw new Error(`No stable touch point for ${label}; hit ${result.intercepted ?? "outside viewport"}`);
	return result.point;
}

export async function tap(target: TouchTarget, label: string, center = false): Promise<TouchPoint> {
	const point = await touchPoint(target, label, center);
	await touchPointer("qualifying-touch").move(point).down().pause(34).up().perform();
	return point;
}

/** Authenticate the real device shape, not just the configured profile name. */
export async function assertPhoneViewport(): Promise<void> {
	const actual = await browser.execute(() => ({
		width: innerWidth,
		height: innerHeight,
		ratio: devicePixelRatio,
		coarse: matchMedia("(any-pointer: coarse)").matches,
		phone: document.body.classList.contains("is-phone"),
	}));
	if (actual.width !== 390 || actual.height !== 844 || actual.ratio !== 3 || !actual.coarse || !actual.phone) {
		throw new Error("Not the expected Obsidian phone/coarse viewport: " + JSON.stringify(actual));
	}
}

/** Resolve the last displayed native menu with the exact semantic action. */
export async function tapMenuItem(title: string): Promise<void> {
	const action = await browser.waitUntil(
		async () => {
			const visible = [];
			for (const menu of await $$("body > .menu")) if (await menu.isDisplayed()) visible.push(menu);
			const menu = visible.at(-1);
			if (!menu) return false;
			for (const row of await menu.$$(".menu-item:not(.is-disabled)")) {
				const label = row.$(".menu-item-title");
				if ((await label.isExisting()) && (await label.getText()).trim() === title && (await row.isDisplayed()))
					return row;
			}
			return false;
		},
		{ timeoutMsg: "No active native menu action " + title },
	);
	await tap(action, title, true);
}
