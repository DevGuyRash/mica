import assert from "node:assert/strict";
import { preserveActionSlots, type ActionRow } from "../src/ui/actionLayout";
import { normalizeToolbarLayout, packToolbarEntries } from "../src/ui/toolbarLayout";

const available = new Set(["a", "b", "code"]);
assert.deepEqual(
	normalizeToolbarLayout(["|", "a", "|", "missing", "|", "b", "|"], (id) => (available.has(id) ? id : null)),
	[{ kind: "tool", value: "a" }, { kind: "separator" }, { kind: "tool", value: "b" }],
	"surface filtering must happen before separator normalization",
);
assert.deepEqual(
	normalizeToolbarLayout(["bold", "|", "code", "|", "italic"], (id) => (id === "code" ? id : null)),
	[{ kind: "tool", value: "code" }],
	"a code-only ribbon must not retain orphan separators",
);
assert.deepEqual(
	normalizeToolbarLayout(["bold", "|", "italic"], () => null),
	[],
	"an empty surface must produce no ribbon chrome",
);

const entries = [
	{ kind: "tool" as const, width: 30 },
	{ kind: "separator" as const, width: 15 },
	{ kind: "tool" as const, width: 30 },
];
assert.deepEqual(packToolbarEntries(entries, 84, 30, 5), {
	direct: [true, false, false],
	overflow: [false, false, true],
	showMore: true,
});
assert.deepEqual(packToolbarEntries(entries, 65, 30, 5), {
	direct: [true, false, false],
	overflow: [false, false, true],
	showMore: true,
});
assert.deepEqual(packToolbarEntries(entries, 64, 30, 5), {
	direct: [false, false, false],
	overflow: [true, false, true],
	showMore: true,
});
assert.deepEqual(packToolbarEntries(entries, 85, 30, 5), {
	direct: [true, true, true],
	overflow: [false, false, false],
	showMore: false,
});
assert.deepEqual(packToolbarEntries(entries, 29, 30, 5), {
	direct: [false, false, false],
	overflow: [true, false, true],
	showMore: true,
});

const row = (id: string, key: ActionRow<string>["key"] = id): ActionRow<string> => ({ id, key });
const bold = row("bold");
const italic = row("italic");
const custom = row("custom:x");
const customTwo = row("custom:y");
const oldSeparator = row("|", Symbol());
const addedSeparator = row("|", Symbol());
assert.deepEqual(
	preserveActionSlots([bold, custom, italic], [bold, italic, addedSeparator], new Set([custom.key])),
	[bold, custom, italic, addedSeparator],
	"append after a rejected delete must not move the unseen existing tool",
);
assert.deepEqual(
	preserveActionSlots([bold, italic, custom], [bold, italic, addedSeparator], new Set([custom.key])),
	[bold, italic, custom, addedSeparator],
	"a restored trailing tool stays before an independently appended separator",
);
assert.deepEqual(
	preserveActionSlots(
		[bold, custom, oldSeparator, customTwo, italic],
		[bold, oldSeparator, addedSeparator],
		new Set([custom.key, customTwo.key]),
	),
	[bold, custom, oldSeparator, customTwo, addedSeparator],
	"anchor to surviving occurrence identities, not repeated separator labels",
);
assert.deepEqual(
	preserveActionSlots([bold, custom, italic], [addedSeparator], new Set([custom.key])),
	[custom, addedSeparator],
	"a stale replacement cannot remove an unseen previously placed tool",
);

console.log("toolbar layout tests passed");
