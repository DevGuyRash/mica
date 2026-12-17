import { browser, expect } from "@wdio/globals";

describe("plugin load", function () {
	it("activates Mica and exposes the window.mica API", async function () {
		const info = await browser.executeObsidian(({ app }) => {
			const plugins = (app as unknown as { plugins: { plugins: Record<string, unknown> } }).plugins.plugins;
			return {
				active: "mica" in plugins,
				version: typeof window.mica?.version === "function" ? window.mica.version() : null,
			};
		});
		expect(info.active).toBe(true);
		expect(info.version).toMatch(/^\d+\.\d+\.\d+$/);
	});

	it("reports unversioned blocks as context, not problems, when the user requests repair", async function () {
		const note = "Unrecorded.md";
		const draft = "```mica id=draft-first\nNew\n```\n\n```mica id=draft-next\nAlso new\n```\n";
		await browser.executeObsidian(
			async ({ app }, name, body) => {
				await app.vault.create(name, body);
			},
			note,
			draft,
		);
		await browser.executeObsidianCommand("mica:repair");
		const message = () =>
			browser.executeObsidian(() =>
				Array.from(document.querySelectorAll(".notice"))
					.map((notice) => notice.textContent ?? "")
					.find((text) => text.startsWith("Mica repair:")),
			);
		await browser.waitUntil(async () => !!(await message()), { timeoutMsg: "Repair did not report its result" });
		const notice = await message();
		expect(notice).toContain("2 blocks without recorded history");
		expect(notice).not.toMatch(/issue|error/i);
		const after = await browser.executeObsidian(async ({ app, obsidian }, name) => {
			const file = app.vault.getAbstractFileByPath(name);
			if (!(file instanceof obsidian.TFile)) throw new Error("Repair lost the draft note");
			return app.vault.read(file);
		}, note);
		expect(after).toBe(draft);
	});
});
