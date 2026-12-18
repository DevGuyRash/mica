import assert from "node:assert/strict";
import {
	DEFAULT_DOCK_ACTION_LAYOUT,
	isStockDockActionLayout,
	normalizeDockActionLayout,
} from "../src/ui/dockConfig.ts";
import {
	automaticDockBoundary,
	compactDockTargetLabel,
	copyTargetForScope,
	dockCopyTargetDescription,
	isDockDraftAncestor,
	DockScopeCursorIndex,
	DockTargetController,
} from "../src/ui/dockScope.ts";
import type { Cst, MicaNode } from "../src/wasm/bridge.ts";
import { buildScopeIndexFromCst } from "../src/ui/versionScopeCore.ts";

assert.deepEqual(normalizeDockActionLayout(undefined), DEFAULT_DOCK_ACTION_LAYOUT);
assert.deepEqual(normalizeDockActionLayout(["copy", "copy", "unknown", "history"]), ["copy", "history"]);
assert.deepEqual(normalizeDockActionLayout([]), []);
assert.ok(normalizeDockActionLayout(undefined).includes("all-tabs"), "rendered tab access is in new dock layouts");
assert.ok(normalizeDockActionLayout(undefined).includes("navigator"));
assert.deepEqual(normalizeDockActionLayout(["all-tabs", "copy"]), ["all-tabs", "copy"]);
assert.deepEqual(normalizeDockActionLayout(["copy", "navigator"]), ["copy", "navigator"]);
assert.deepEqual(normalizeDockActionLayout(["copy", "history"]), ["copy", "history"], "saved omissions are respected");

const legacyDock = ["copy", "save", "undo", "redo", "history", "revert", "jump-top", "jump-bottom"];
assert.deepEqual(normalizeDockActionLayout(legacyDock, true), DEFAULT_DOCK_ACTION_LAYOUT);
assert.deepEqual(normalizeDockActionLayout(legacyDock), legacyDock, "an old-shaped opt-out must survive restart");
assert.deepEqual(normalizeDockActionLayout([...legacyDock].reverse(), true), [...legacyDock].reverse());
assert.deepEqual(normalizeDockActionLayout([...legacyDock, "unknown"], true), legacyDock);
assert.deepEqual(normalizeDockActionLayout(["copy", "navigator"], true), ["copy", "navigator"]);
assert.deepEqual(normalizeDockActionLayout([], true), []);
const epochOneStock = [...legacyDock, "all-tabs"];
const savedStock = normalizeDockActionLayout(epochOneStock);
assert.deepEqual(savedStock, epochOneStock, "saved stock keeps exactly its membership and order");
assert.ok(isStockDockActionLayout(savedStock), "0.4.2 stock receives compact presentation without gaining actions");
assert.ok(isStockDockActionLayout(DEFAULT_DOCK_ACTION_LAYOUT));
assert.ok(!isStockDockActionLayout([...savedStock].reverse()));
assert.ok(
	isStockDockActionLayout(normalizeDockActionLayout(legacyDock)),
	"disabling both navigators leaves packing alone",
);
for (const navigator of ["all-tabs", "navigator"] as const) {
	assert.ok(isStockDockActionLayout(DEFAULT_DOCK_ACTION_LAYOUT.filter((id) => id !== navigator)));
}
assert.ok(!isStockDockActionLayout(savedStock.filter((id) => id !== "undo")));

const leaf = (text: string): MicaNode => ({ kind: "leaf", text, is_code: false });
const container = (name: string, title: string, children: MicaNode[]): MicaNode => ({
	kind: "container",
	name,
	title,
	colons: 3,
	open_line: `:::${name}${title ? ` ${title}` : ""}\n`,
	children,
	close_line: ":::\n",
});
const gridNode = container("grid", "{cols=2}", [
	container("cell", "", [leaf("left\n")]),
	container("cell", "", [leaf("right\n")]),
]);
const tabsNode = container("tabs", "", [
	container("tab", "First", [leaf("First intro\n"), gridNode]),
	container("tab", "Second", [leaf("```js\ntwo()\n```\n")]),
]);
const cst: Cst = { children: [tabsNode] };
const serialize = (node: MicaNode): string =>
	node.kind === "leaf" ? node.text : node.open_line + node.children.map(serialize).join("") + node.close_line;
const source = cst.children.map(serialize).join("");
const index = buildScopeIndexFromCst(source, cst);
const firstTab = index.scopes.find((scope) => scope.kind === "tab" && scope.siblingOrdinal === 0)!;
const grid = index.scopes.find((scope) => scope.kind === "grid")!;
const leftCell = index.scopes.find((scope) => scope.kind === "cell" && scope.siblingOrdinal === 0)!;
const leftText = index.scopes.find((scope) => scope.kind === "section" && scope.parentKey === leftCell.key)!;
assert.equal(automaticDockBoundary(index, grid).key, firstTab.key, "a grid inside a tab remains tab-owned");
assert.equal(automaticDockBoundary(index, leftText).key, firstTab.key, "a cell descendant remains tab-owned");

let pin: ReturnType<typeof import("../src/ui/versionScope.ts").locatorFor> | undefined;
let mode: "contextual" | "block" | "manual" = "contextual";
const controller = new DockTargetController(index, cst, () => mode, {
	get: () => pin,
	set: (value) => {
		pin = value;
	},
});
controller.setAutomatic(leftText.key);
assert.equal(controller.current().scope.key, firstTab.key);
assert.equal(compactDockTargetLabel(controller.current()), "First");
assert.equal(dockCopyTargetDescription(controller.current()), "tab “First”");
const explicit = new DockTargetController(index, cst, () => "contextual");
const secondTab = index.scopes.find((scope) => scope.kind === "tab" && scope.siblingOrdinal === 1)!;
explicit.setSelected(secondTab.key);
assert.equal(explicit.current().scope.key, secondTab.key);
assert.equal(explicit.resolveIn(index, "tabs")?.scope.kind, "tabs");
const reversed: Cst = {
	children: [container("tabs", "", [...(tabsNode as Extract<MicaNode, { kind: "container" }>).children].reverse())],
};
const reversedIndex = buildScopeIndexFromCst(reversed.children.map(serialize).join(""), reversed);
assert.equal(
	explicit.resolveIn(reversedIndex, "tab")?.scope.label,
	secondTab.label,
	"an explicit scope follows an exact relocated tab, not its old ordinal",
);
assert.notEqual(explicit.resolveIn(reversedIndex, "tab")?.scope.key, secondTab.key);

controller.setFocused(leftText.key);
assert.equal(controller.current().scope.key, leftText.key, "focus may descend beneath a tab boundary");
controller.pin(leftCell.key);
controller.setFocused(null);
assert.equal(controller.current().scope.key, leftCell.key);
controller.resumeAutomatic();
assert.equal(controller.current().scope.key, firstTab.key);
mode = "block";
assert.equal(controller.current().scope.kind, "block");
mode = "manual";
assert.equal(controller.current().scope.kind, "block");

const cursor = new DockScopeCursorIndex(index);
assert.equal(cursor.containing(leftText.start + 1).key, leftText.key);
assert.equal(cursor.containing(leftCell.start, leftCell.end).key, leftCell.key);
assert.equal(cursor.containing(firstTab.start, firstTab.end).key, firstTab.key);

const copiedTab = copyTargetForScope(cst, source, firstTab);
assert.ok(copiedTab && "nodes" in copiedTab);
assert.equal(copiedTab && "nodes" in copiedTab ? copiedTab.nodes.length : 0, 1);
const copiedText = copyTargetForScope(cst, source, leftText);
assert.deepEqual(copiedText, { text: "left\n" });

console.log("dock configuration and scope contracts passed");

// A copied sibling must not win merely by retaining the pre-draft fingerprint.
const duplicateTabs = (second: string): Cst => ({
	children: [
		container("tabs", "References", [
			container("tab", "Notes", [leaf("Same body\n")]),
			container("tab", "Notes", [leaf(second)]),
		]),
	],
});
const duplicateBefore = duplicateTabs("Same body\n");
const duplicateAfter = duplicateTabs("Second tab draft\n");
const indexed = (tree: Cst) => buildScopeIndexFromCst(tree.children.map(serialize).join(""), tree);
const duplicateStartIndex = indexed(duplicateBefore);
const duplicateEndIndex = indexed(duplicateAfter);
const duplicateController = new DockTargetController(duplicateStartIndex, duplicateBefore, () => "contextual");
const duplicateSecond = duplicateStartIndex.scopes.find((scope) => scope.kind === "tab" && scope.siblingOrdinal === 1)!;
duplicateController.setSelected(duplicateSecond.key);
assert.equal(duplicateController.resolveIn(duplicateEndIndex, "tab"), null);
const provenSecond = duplicateController.resolveIn(duplicateEndIndex, "tab", (scope) =>
	isDockDraftAncestor(scope, duplicateSecond.path),
);
assert.equal(provenSecond?.scope.siblingOrdinal, 1);
assert.equal(isDockDraftAncestor(duplicateSecond, [...duplicateSecond.path, 2, 1]), true);
assert.equal(isDockDraftAncestor(duplicateSecond, [0, 0]), false);
assert.equal(isDockDraftAncestor(duplicateController.ancestor("tabs")!, [...duplicateSecond.path, 2, 1]), true);

assert.equal(
	duplicateEndIndex.source.slice(provenSecond?.scope.start, provenSecond?.scope.end).includes("Second tab draft"),
	true,
);
const differentSameName: Cst = {
	children: [
		container("tabs", "References", [
			container("tab", "Notes", [leaf("Second tab draft\n")]),
			container("tab", "Notes", [leaf("Same body\n")]),
		]),
	],
};
const distinctController = new DockTargetController(duplicateEndIndex, duplicateAfter, () => "contextual");
const distinctScope = duplicateEndIndex.scopes.find((scope) => scope.kind === "tab" && scope.siblingOrdinal === 1)!;
distinctController.setSelected(distinctScope.key);
const distinctAfterMove = distinctController.resolveIn(indexed(differentSameName), "tab");
assert.equal(distinctAfterMove?.scope.siblingOrdinal, 0, "equal labels must not supersede exact moved content");
