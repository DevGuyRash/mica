export type DockCopyTargetMode = "contextual" | "block" | "manual";
export type DockSurfaceMode = "theme" | "frosted" | "accent" | "custom";
export type DockActionId =
	| "copy"
	| "save"
	| "undo"
	| "redo"
	| "history"
	| "revert"
	| "jump-top"
	| "jump-bottom"
	| "navigator"
	| "appearance"
	| "all-tabs";

export interface DockActionOption {
	id: DockActionId;
	label: string;
	icon: string;
}

export const DOCK_ACTION_OPTIONS: readonly DockActionOption[] = [
	{ id: "copy", label: "Copy current scope", icon: "copy" },
	{ id: "save", label: "Save version", icon: "save" },
	{ id: "undo", label: "Undo block edit", icon: "undo-2" },
	{ id: "redo", label: "Redo block edit", icon: "redo-2" },
	{ id: "history", label: "Version history", icon: "history" },
	{ id: "revert", label: "Revert to HEAD", icon: "rotate-ccw" },
	{ id: "jump-top", label: "Jump to block top", icon: "arrow-up-to-line" },
	{ id: "jump-bottom", label: "Jump to block bottom", icon: "arrow-down-to-line" },
	{ id: "navigator", label: "Object Navigator", icon: "list-tree" },
	{ id: "all-tabs", label: "Tab Navigator", icon: "panels-top-left" },
	{ id: "appearance", label: "Block appearance", icon: "palette" },
] as const;

const LEGACY_DEFAULT_DOCK_ACTION_LAYOUT = [
	"copy",
	"save",
	"undo",
	"redo",
	"history",
	"revert",
	"jump-top",
	"jump-bottom",
] as const;

export const DEFAULT_DOCK_ACTION_LAYOUT: readonly DockActionId[] = [
	...LEGACY_DEFAULT_DOCK_ACTION_LAYOUT,
	"all-tabs",
	"navigator",
];

/** Navigation preferences do not change packing for the rest of the dock.
 * Test stock secondary membership and order without changing saved choices. */
export function isStockDockActionLayout(layout: readonly DockActionId[]): boolean {
	const actions = layout.filter((id) => id !== "all-tabs" && id !== "navigator");
	return (
		actions.length === LEGACY_DEFAULT_DOCK_ACTION_LAYOUT.length &&
		actions.every((id, index) => id === LEGACY_DEFAULT_DOCK_ACTION_LAYOUT[index])
	);
}
export const DOCK_ACTION_LAYOUT_DEFAULT_EPOCH = 1;

const validActionIds = new Set<DockActionId>(DOCK_ACTION_OPTIONS.map((option) => option.id));

/** Default only an unconfigured layout or a pre-epoch exact default. A
 * reordered, reduced, or already opted-out arrangement is user-owned. */
export function normalizeDockActionLayout(value: unknown, legacyDefault = false): DockActionId[] {
	if (!Array.isArray(value)) return [...DEFAULT_DOCK_ACTION_LAYOUT];
	if (
		legacyDefault &&
		value.length === LEGACY_DEFAULT_DOCK_ACTION_LAYOUT.length &&
		value.every((id, index) => id === LEGACY_DEFAULT_DOCK_ACTION_LAYOUT[index])
	)
		return [...DEFAULT_DOCK_ACTION_LAYOUT];
	const normalized: DockActionId[] = [];
	const seen = new Set<DockActionId>();
	for (const candidate of value) {
		if (typeof candidate !== "string" || !validActionIds.has(candidate as DockActionId)) continue;
		const id = candidate as DockActionId;
		if (seen.has(id)) continue;
		seen.add(id);
		normalized.push(id);
	}
	return normalized;
}
