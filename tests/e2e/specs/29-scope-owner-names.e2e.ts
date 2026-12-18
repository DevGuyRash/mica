import { browser, expect } from "@wdio/globals";
import { seedAndOpenNote } from "../helpers";

const root = ".workspace-leaf.mod-active .markdown-reading-view .mica";
describe("Scope dock owner labels", function () {
	it("distinguishes named and unnamed blocks in a single note", async function () {
		const name = "Shared scope owners.md";
		const block = ["```mica", "A genuine note body.", "```"].join("\n");
		const named = block.replace("```mica\n", '```mica name="Specific owner"\n');
		await seedAndOpenNote(name, [block, named, block].join("\n\n"), { mode: "preview", overwriteExisting: true });
		await browser.waitUntil(() =>
			browser.executeObsidian((_, selector) => document.querySelectorAll(selector).length === 3, root),
		);
		const names = await browser.executeObsidian(
			(_, selector) =>
				[...document.querySelectorAll(selector)].map((card) =>
					card
						.querySelector(".mica-long-scope")
						?.getAttribute("title")
						?.replace(/^[^·]+ · /, ""),
				),
			root,
		);
		expect(names).toEqual([
			"Shared scope owners › Whole block",
			"Shared scope owners › Specific owner › Whole block",
			"Shared scope owners › Shared scope owners · 2 › Whole block",
		]);
	});
});
