import { browser } from "@wdio/globals";

export type NoteViewMode = "preview" | "live";

type SettingsHost = {
	setting: { open(): void; openTabById(id: string): void; close(): void; activeTab?: { containerEl: HTMLElement } };
};

/** Drive real controls in the window that owns the plugin's Settings tab. */
export async function withMicaSettingsWindow(hook: string, check: () => Promise<void>): Promise<void> {
	const original = await browser.getWindowHandle();
	const existing = new Set(await browser.getWindowHandles());
	try {
		await browser.executeObsidian(({ app }) => {
			const settings = (app as unknown as SettingsHost).setting;
			settings.open();
			settings.openTabById("mica");
		});
		await browser.waitUntil(
			() =>
				browser.executeObsidian(
					({ app }, selector) =>
						!!(app as unknown as SettingsHost).setting.activeTab?.containerEl.querySelector(selector),
					hook,
				),
			{ timeoutMsg: `Mica Settings did not render ${hook}` },
		);
		const sameWindow = await browser.executeObsidian(
			({ app }) => (app as unknown as SettingsHost).setting.activeTab?.containerEl.ownerDocument === document,
		);
		if (!sameWindow) {
			const owner = (await browser.getWindowHandles()).filter((handle) => !existing.has(handle));
			if (owner.length !== 1) throw new Error("expected one dedicated Mica Settings window");
			await browser.switchToWindow(owner[0]);
		}
		await check();
	} finally {
		if ((await browser.getWindowHandle()) !== original) await browser.switchToWindow(original);
		await browser.executeObsidian(({ app }) => (app as unknown as SettingsHost).setting.close());
	}
}

/** Exercise the host keyboard close path; its title-bar button is not always rendered. */
export async function closeMicaVersionHistory({ allowAbsent = false }: { allowAbsent?: boolean } = {}): Promise<void> {
	const count = () => browser.executeObsidian(() => document.querySelectorAll(".mica-versions-modal").length);
	const open = await count();
	if (open === 0 && allowAbsent) return;
	if (open !== 1) throw new Error(`expected one Mica version history dialog before Escape, got ${open}`);
	await browser.keys(["Escape"]);
	await browser.waitUntil(async () => (await count()) === 0, {
		timeout: 8000,
		timeoutMsg: "Escape did not close Mica version history",
	});
}

interface SeedAndOpenOptions {
	mode?: NoteViewMode;
	overwriteExisting?: boolean;
}

/**
 * Seed a note deterministically when requested, then open it in the selected
 * Markdown mode.
 *
 * Returning before the previous note's blocks have left the DOM is what makes a
 * bare `.mica-lp` selector intermittently match the wrong fixture: the helper
 * hands back a document containing two notes' blocks and the next query picks
 * whichever comes first in document order. Every spec relies on that selector
 * shape, so the guarantee belongs here rather than in a hundred call sites.
 */
export async function seedAndOpenNote(
	path: string,
	content: string,
	{ mode = "live", overwriteExisting = false }: SeedAndOpenOptions = {},
): Promise<void> {
	await browser.executeObsidian(
		async ({ app, obsidian }, filePath, source, replace, viewMode) => {
			let file = app.vault.getAbstractFileByPath(filePath);
			if (!file) file = await app.vault.create(filePath, source);
			if (!(file instanceof obsidian.TFile)) throw new Error(`not a file: ${filePath}`);
			if (replace) await app.vault.modify(file, source);
			await app.workspace.getLeaf(false).openFile(file, {
				state: viewMode === "preview" ? { mode: "preview" } : { mode: "source", source: false },
			});
		},
		path,
		content,
		overwriteExisting,
		mode,
	);
	await browser.waitUntil(
		() =>
			browser.executeObsidian(({ app, obsidian }, filePath) => {
				const active = app.workspace.getActiveViewOfType(obsidian.MarkdownView);
				if (active?.file?.path !== filePath) return false;
				// Any Mica block still mounted outside the view we just opened
				// belongs to a note on its way out.
				const root = active.containerEl;
				return Array.from(document.querySelectorAll(".mica-lp")).every((block) => root.contains(block));
			}, path),
		{ timeout: 10_000, timeoutMsg: `blocks from another note were still mounted after opening ${path}` },
	);
}

type ClipboardFixture = Clipboard & { micaTestClipboard?: { writes: string[]; restore: () => void } };

/** Observe exactly what a native user journey sends to the clipboard, without
 * reading or replacing the system clipboard from a disposable vault. */
export async function captureClipboardWrites(exercise: () => Promise<void>): Promise<string[]> {
	await browser.executeObsidian(() => {
		const clipboard = navigator.clipboard as ClipboardFixture;
		if (clipboard.micaTestClipboard) throw new Error("Clipboard is already owned by another fixture");
		const previous = Object.getOwnPropertyDescriptor(clipboard, "writeText");
		const writes: string[] = [];
		Object.defineProperty(clipboard, "writeText", {
			configurable: true,
			value: async (text: string) => {
				writes.push(text);
			},
		});
		clipboard.micaTestClipboard = {
			writes,
			restore: () => {
				if (previous) Object.defineProperty(clipboard, "writeText", previous);
				else Reflect.deleteProperty(clipboard, "writeText");
				delete clipboard.micaTestClipboard;
			},
		};
	});
	try {
		await exercise();
		return await browser.executeObsidian(
			() => (navigator.clipboard as ClipboardFixture).micaTestClipboard?.writes ?? [],
		);
	} finally {
		await browser.executeObsidian(() => (navigator.clipboard as ClipboardFixture).micaTestClipboard?.restore());
	}
}

/** Activate a menu item from the newest open menu, optionally using its visible direct-action equivalent. */
export async function clickLatestMenuItem(title: string, allowDirect = false): Promise<void> {
	await browser.waitUntil(
		() =>
			browser.executeObsidian(
				(_, expected, mayUseDirect) => {
					const visible = (element: HTMLElement): boolean => {
						const style = getComputedStyle(element);
						return (
							element.isConnected &&
							style.display !== "none" &&
							style.visibility !== "hidden" &&
							style.opacity !== "0" &&
							style.pointerEvents !== "none" &&
							element.getClientRects().length > 0
						);
					};
					const menu = Array.from(document.querySelectorAll<HTMLElement>("body > .menu"))
						.filter(visible)
						.at(-1);
					const item = Array.from(menu?.querySelectorAll<HTMLElement>(".menu-item") ?? []).find(
						(element) =>
							visible(element) &&
							!element.hasClass("is-disabled") &&
							element.querySelector<HTMLElement>(".menu-item-title")?.textContent?.trim() === expected,
					);
					if (item) {
						item.click();
						return true;
					}
					if (!mayUseDirect) return false;
					const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button[aria-label]")).find(
						(candidate) =>
							candidate.ariaLabel === expected &&
							!candidate.hasClass("mica-responsive-more") &&
							getComputedStyle(candidate).display !== "none",
					);
					if (!button) return false;
					button.click();
					return true;
				},
				title,
				allowDirect,
			),
		{ timeout: 8000, timeoutMsg: `menu item or direct action could not be activated: ${title}` },
	);
}
