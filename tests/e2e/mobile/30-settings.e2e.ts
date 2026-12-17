import { $, browser, expect } from "@wdio/globals";
import { withMicaSettingsWindow } from "../helpers";
import { assertPhoneViewport, tap } from "../touch";

type Preferences = { copyIncludeLineNumbers?: boolean };
type Host = {
	plugins: {
		getPlugin(id: string): {
			settings: Preferences;
			loadData(): Promise<Preferences | null>;
			saveData(data: unknown): Promise<void>;
		};
	};
};
type SettingsProbe = Window & { micaTouchRejectedSave?: { attempts: number; restore(): void } };

const toggle = "Include line numbers";
const dependent = "Lines to number";
const failure = "Fixture rejected mobile Settings save";

function row(name: string) {
	return $(
		`//*[contains(concat(' ',normalize-space(@class),' '),' setting-item ')][.//*[contains(concat(' ',normalize-space(@class),' '),' setting-item-name ') and normalize-space(.)=${JSON.stringify(name)}]]`,
	);
}

function persisted() {
	return browser.executeObsidian(async ({ app }) => {
		const plugin = (app as unknown as Host).plugins.getPlugin("mica");
		const disk = await plugin.loadData();
		return {
			mounted: plugin.settings.copyIncludeLineNumbers,
			saved: disk?.copyIncludeLineNumbers ?? null,
			rejections: (window as SettingsProbe).micaTouchRejectedSave?.attempts ?? 0,
		};
	});
}

function settingsBytes() {
	return browser.executeObsidian(({ app }) =>
		app.vault.adapter.read(app.vault.configDir + "/plugins/mica/data.json"),
	);
}

async function rejectNextOffWrite(): Promise<void> {
	await browser.executeObsidian(({ app }, message) => {
		const plugin = (app as unknown as Host).plugins.getPlugin("mica");
		const owner = window as SettingsProbe;
		if (owner.micaTouchRejectedSave) throw new Error("Fixture already owns a persistence fault");
		const save = plugin.saveData;
		const fault = {
			attempts: 0,
			restore: () => {
				plugin.saveData = save;
				delete owner.micaTouchRejectedSave;
			},
		};
		owner.micaTouchRejectedSave = fault;
		plugin.saveData = async function (data: unknown) {
			if (
				typeof data === "object" &&
				data !== null &&
				"copyIncludeLineNumbers" in data &&
				data.copyIncludeLineNumbers === false &&
				fault.attempts === 0
			) {
				fault.attempts++;
				throw new Error(message);
			}
			return save.call(plugin, data);
		};
	}, failure);
}

async function checked() {
	return browser.execute(
		(control) => control.getAttribute("aria-checked") === "true" || control.classList.contains("is-enabled"),
		await row(toggle).$(".checkbox-container"),
	);
}

describe("Touch qualification: native Settings saves and rollback", function () {
	before(assertPhoneViewport);

	it("persists both choices across close and reopen, rolls back one failed write, and retries", async function () {
		const withinSettings = (fn: () => Promise<void>) => withMicaSettingsWindow(".mica-theme-gallery", fn);
		const control = () => row(toggle).$(".checkbox-container");

		await withinSettings(async () => {
			expect(await checked()).toBe(false);
			expect(await row(dependent).isExisting()).toBe(false);
			await tap(await control(), toggle, true);
			await row(dependent).$("select").waitForExist();
			await browser.waitUntil(async () => (await persisted()).saved === true);
			expect(await checked()).toBe(true);
		});
		const before = await settingsBytes();

		await withinSettings(async () => {
			expect(await checked()).toBe(true);
			expect(await row(dependent).$("select").isExisting()).toBe(true);
			await rejectNextOffWrite();
			try {
				await tap(await control(), toggle, true);
				await browser.waitUntil(
					() =>
						browser.execute(
							(message) =>
								Array.from(document.querySelectorAll(".notice")).some((notice) =>
									notice.textContent?.includes(message),
								),
							failure,
						),
					{ timeoutMsg: "The scheduled storage rejection did not reach the real Settings UI" },
				);
				await browser.waitUntil(async () => (await persisted()).mounted === true && (await checked()), {
					timeoutMsg: "The failed write did not restore the visible Settings choice",
				});
				expect(await persisted()).toEqual({ mounted: true, saved: true, rejections: 1 });
				expect(await row(dependent).$("select").isExisting()).toBe(true);
				expect(await settingsBytes()).toBe(before);
			} finally {
				await browser.execute(() => (window as SettingsProbe).micaTouchRejectedSave?.restore());
			}

			await tap(await control(), toggle, true);
			await row(dependent).waitForExist({ reverse: true });
			await browser.waitUntil(async () => (await persisted()).saved === false);
			expect(await checked()).toBe(false);
		});
		await withinSettings(async () => {
			expect(await checked()).toBe(false);
			expect(await row(dependent).isExisting()).toBe(false);
			expect(await persisted()).toEqual({ mounted: false, saved: false, rejections: 0 });
		});
	});
});
