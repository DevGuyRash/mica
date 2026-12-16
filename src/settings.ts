import {
	getIcon,
	Modal,
	Notice,
	PluginSettingTab,
	Setting,
	setIcon,
	type ColorComponent,
	type SettingDefinitionItem,
	type SliderComponent,
	type TextComponent,
} from "obsidian";
import { ICON_PACKS, requiredAttribution } from "./icons/iconPacks";
import { forgetIconPack } from "./icons/iconPackRuntime";
import { builtinTools, DEFAULT_TOOLBAR_LAYOUT, type CustomTool } from "./ui/toolSpec";
import { actionComposer } from "./ui/actionComposer";
import type MicaPlugin from "./main";
import { OBSIDIAN_CALLOUT_TYPES } from "./wasm/bridge";
import { SECTION_ACTION_OPTIONS, type SectionActionPreferenceId } from "./ui/sectionActionPrefs";
import {
	DEFAULT_DOCK_ACTION_LAYOUT,
	DOCK_ACTION_OPTIONS,
	type DockActionId,
	type DockCopyTargetMode,
	type DockSurfaceMode,
} from "./ui/dockConfig";

export type MicaTabStyle = "underline" | "connected" | "pill";
export type MicaDensity = "comfortable" | "compact";

/** Match the host by default. Palette previews and the live block share CSS tokens. */
export const MICA_THEMES: { id: string; name: string }[] = [
	{ id: "default", name: "Match Obsidian" },
	{ id: "graphite", name: "Graphite" },
	{ id: "paper", name: "Paper" },
	{ id: "slate", name: "Slate" },
	{ id: "ocean", name: "Ocean" },
	{ id: "forest", name: "Forest" },
	{ id: "sunset", name: "Sunset" },
	{ id: "grape", name: "Grape" },
	{ id: "rose", name: "Rose" },
	{ id: "carbon", name: "Carbon" },
	{ id: "cyber", name: "Cyber" },
	{ id: "solar", name: "Solar" },
];

export interface MicaSettings {
	/** Active vault-relative storage folder mirrored from the shared mica.json locator. */
	storageFolder: string;
	/** Explicitly requested folder to preflight now and move to on next startup. */
	pendingStorageFolder: string | null;
	/** Master switch for auto-snapshotting (toggled live from each block's footer). */
	autoSnapshotEnabled: boolean;
	/** Idle time before an auto-snapshot fires after an edit. */
	snapshotDebounceMs: number;
	/** Intra-line highlight refinement in diffs. */
	diffRefine: "none" | "word" | "char";
	/** Exclude mica layout lines (`:::`, `tab:`) from diffs. */
	diffHideSyntax: boolean;
	/** Opt-in icon packs, by id. Empty means Obsidian's built-in icons only. */
	enabledIconPacks: string[];
	/** Collapse runs of spaces/tabs before diffing. */
	diffIgnoreWs: boolean;
	defaultDiffMode: "inline" | "side-by-side" | "patch";
	showVersionChip: boolean;
	/** Keep navigation and version status reachable inside exceptionally tall blocks. */
	longBlockControls: "contextual" | "jumps-only" | "off";
	/** How the traveling dock chooses the clipboard scope. */
	dockCopyTargetMode: DockCopyTargetMode;
	/** Ordered actions shown by the traveling dock. */
	dockActionLayout: DockActionId[];
	/** Floating dock surface treatment; header/footer placements keep normal chrome. */
	dockSurface: DockSurfaceMode;
	dockCustomBackground: string;
	dockCustomForeground: string;
	reconcileOnLoad: boolean;
	/** Auto-stamp a stable id on `mica` blocks so versioning + inline editing just work. */
	autoAddIds: boolean;
	/** Cap tab/cell height and show a scrollbar past it. */
	limitContentHeight: boolean;
	contentMaxHeightPx: number;
	/** Grow the inline editor with content (up to its max); otherwise fixed + scroll. */
	editorAutosize: boolean;
	editorMaxHeightPx: number;
	/** Gap (px) between tab chips in the tab bar. */
	tabGapPx: number;
	/** Named look; `default` inherits Obsidian's accent. */
	theme: string;
	/** Custom accent (CSS color); empty = the theme's accent. Drives chrome + borders. */
	accentColor: string;
	/** Overall control/padding density. */
	density: MicaDensity;
	/** Card corner radius (px). */
	cardRadiusPx: number;
	/** How the active tab is styled. */
	tabStyle: MicaTabStyle;
	/** Enable tab/version motion (respects prefers-reduced-motion regardless). */
	animations: boolean;
	/** Comma-separated callout types imported as versions on migration (empty = any). */
	versionCalloutTypes: string;
	/** Block header bar: revealed on hover, always shown, or never. */
	blockHeaderMode: "hover" | "always" | "never";
	/** Which side hover tools (drag grip, pencil, cell bar) sit on. */
	dragHandlePosition: "left" | "right";
	/** How vertical-ellipsis entity menus normally open. Click always remains available. */
	actionMenuTrigger: "click" | "hover";
	/** Promote rendered-entity actions while they fit, or keep them in the ellipsis. */
	entityActionLayout: "responsive" | "menu-only";
	showTabActionMenuOnHover: boolean;
	/** Section action groups suppressed from direct controls and section menus. */
	hiddenSectionActions: SectionActionPreferenceId[];
	/** What clicking outside an inline editor does. */
	editorClickOutside: "nothing" | "cancel" | "save";
	/** Draw structural outlines (tabs, sections, cells) by default; per-block
	 * `outline=on|off` fence attr overrides. */
	showOutlines: boolean;
	/** The editor save key; placeholders and tooltips follow it. */
	saveShortcut: "mod-enter" | "mod-s" | "shift-enter" | "none";
	/** Show line numbers in the markdown editors. */
	editorLineNumbers: boolean;
	/** Render whitespace characters in the markdown editors. */
	editorWhitespace: boolean;
	/** Apply semantic Markdown styling while keeping source markers visible. */
	editorLiveSyntaxStyling: boolean;
	/** Preserve tab/grid/cell layout directives in section clipboard copies. */
	copyIncludeMicaSyntax: boolean;
	/** Wrap section clipboard copies in a fresh, identity-free Mica code fence. */
	copyIncludeOuterContainer: boolean;
	/** Prefix copied lines with aligned plain-text line numbers. */
	copyIncludeLineNumbers: boolean;
	/** Number only authored content or every final output line. */
	copyLineNumberScope: "content" | "output";
	/** Append locale-aware exact times to relative version ages. */
	showVersionExactTimestamps: boolean;
	/** Ordered editor-toolbar item ids ("|" = separator). */
	toolbarLayout: string[];
	/** Variant-group defaults (group id → variant id), following last use. */
	toolbarDefaults: Record<string, string>;
	/** User-defined template buttons (espanso-style placeholders). */
	customTools: CustomTool[];
	/** Persisted fold keys per block id (folds survive restarts). */
	foldState: Record<string, string[]>;
}

export const DEFAULT_SETTINGS: MicaSettings = {
	storageFolder: "mica-data",
	pendingStorageFolder: null,
	autoSnapshotEnabled: true,
	snapshotDebounceMs: 5000,
	diffRefine: "word",
	diffHideSyntax: true,
	diffIgnoreWs: false,
	// Nothing is downloaded until the user asks for a pack.
	enabledIconPacks: [],
	defaultDiffMode: "inline",
	showVersionChip: true,
	longBlockControls: "contextual",
	dockCopyTargetMode: "contextual",
	dockActionLayout: [...DEFAULT_DOCK_ACTION_LAYOUT],
	dockSurface: "frosted",
	dockCustomBackground: "#20252b",
	dockCustomForeground: "#f1f3f5",
	reconcileOnLoad: true,
	autoAddIds: true,
	limitContentHeight: false,
	contentMaxHeightPx: 400,
	editorAutosize: true,
	editorMaxHeightPx: 400,
	tabGapPx: 6,
	theme: "default",
	accentColor: "",
	density: "comfortable",
	cardRadiusPx: 10,
	tabStyle: "connected",
	animations: true,
	versionCalloutTypes: OBSIDIAN_CALLOUT_TYPES,
	blockHeaderMode: "hover",
	dragHandlePosition: "right",
	actionMenuTrigger: "click",
	entityActionLayout: "responsive",
	showTabActionMenuOnHover: true,
	hiddenSectionActions: [],
	editorClickOutside: "nothing",
	showOutlines: false,
	saveShortcut: "mod-enter",
	editorLineNumbers: false,
	editorWhitespace: false,
	editorLiveSyntaxStyling: true,
	copyIncludeMicaSyntax: false,
	copyIncludeOuterContainer: false,
	copyIncludeLineNumbers: false,
	copyLineNumberScope: "content",
	showVersionExactTimestamps: false,
	toolbarLayout: DEFAULT_TOOLBAR_LAYOUT,
	toolbarDefaults: {},
	customTools: [],
	foldState: {},
};

/** Every persisted preference declares when its observable effect occurs. The
 * exhaustive record makes adding a setting without choosing a lifecycle a
 * type error instead of a latent UI-wiring bug. */
export type SettingLifecycle =
	| "immediate-runtime"
	| "open-widget-rerender"
	| "toolbar-rerender"
	| "read-at-use"
	| "next-open"
	| "next-startup"
	| "debouncer-runtime"
	| "storage-relocation";

export const SETTING_LIFECYCLES = {
	storageFolder: "read-at-use",
	pendingStorageFolder: "storage-relocation",
	autoSnapshotEnabled: "debouncer-runtime",
	snapshotDebounceMs: "debouncer-runtime",
	diffRefine: "next-open",
	diffHideSyntax: "next-open",
	diffIgnoreWs: "next-open",
	defaultDiffMode: "next-open",
	showVersionChip: "open-widget-rerender",
	longBlockControls: "open-widget-rerender",
	dockCopyTargetMode: "open-widget-rerender",
	dockActionLayout: "open-widget-rerender",
	dockSurface: "immediate-runtime",
	dockCustomBackground: "immediate-runtime",
	dockCustomForeground: "immediate-runtime",
	reconcileOnLoad: "next-startup",
	autoAddIds: "read-at-use",
	limitContentHeight: "immediate-runtime",
	contentMaxHeightPx: "immediate-runtime",
	editorAutosize: "open-widget-rerender",
	editorMaxHeightPx: "immediate-runtime",
	tabGapPx: "immediate-runtime",
	theme: "immediate-runtime",
	accentColor: "immediate-runtime",
	density: "immediate-runtime",
	cardRadiusPx: "immediate-runtime",
	tabStyle: "immediate-runtime",
	animations: "immediate-runtime",
	versionCalloutTypes: "read-at-use",
	blockHeaderMode: "open-widget-rerender",
	dragHandlePosition: "immediate-runtime",
	actionMenuTrigger: "immediate-runtime",
	entityActionLayout: "open-widget-rerender",
	showTabActionMenuOnHover: "open-widget-rerender",
	hiddenSectionActions: "open-widget-rerender",
	editorClickOutside: "immediate-runtime",
	showOutlines: "immediate-runtime",
	saveShortcut: "next-open",
	editorLineNumbers: "immediate-runtime",
	editorWhitespace: "immediate-runtime",
	editorLiveSyntaxStyling: "immediate-runtime",
	copyIncludeMicaSyntax: "read-at-use",
	copyIncludeOuterContainer: "read-at-use",
	copyIncludeLineNumbers: "read-at-use",
	copyLineNumberScope: "read-at-use",
	showVersionExactTimestamps: "immediate-runtime",
	toolbarLayout: "toolbar-rerender",
	toolbarDefaults: "toolbar-rerender",
	customTools: "toolbar-rerender",
	foldState: "read-at-use",
	// Pack membership is consulted whenever an icon is resolved, so a toggle
	// takes effect on the next lookup without reopening anything.
	enabledIconPacks: "read-at-use",
} as const satisfies Record<keyof MicaSettings, SettingLifecycle>;

/** Ordinary preferences apply their lifecycle before saving. Storage requests
 * receive an explicit draft; the controller preflights and persists the pending folder. */
export async function commitSetting(plugin: MicaPlugin, key: keyof MicaSettings, value?: string): Promise<void> {
	if (SETTING_LIFECYCLES[key] === "storage-relocation") {
		if (value === undefined) throw new Error("Mica: storage relocation requires an explicit destination");
		await plugin.changeStorageFolder(value);
		return;
	}
	applyPreference(plugin, key);
	await plugin.saveSettings();
}

function applyPreference(plugin: MicaPlugin, key: keyof MicaSettings): void {
	switch (SETTING_LIFECYCLES[key]) {
		case "immediate-runtime":
			plugin.applyStyleVars();
			break;
		case "open-widget-rerender":
			plugin.refreshViews();
			break;
		case "toolbar-rerender":
			plugin.applyToolbarConfig();
			break;
		case "debouncer-runtime":
			plugin.engine.resetDebouncers();
			break;
		case "next-open":
			plugin.applyNextOpenSettings();
			break;
		case "read-at-use":
		case "next-startup":
			break;
	}
}

interface MicaSettingDefinition {
	name: string;
	desc: string;
	render: (setting: Setting) => void;
}

interface MicaSettingGroup {
	type: "group";
	heading: string;
	items: MicaSettingDefinition[];
}

/** Current hosts show slider values inline; retain native value feedback on 1.12.7. */
function showSliderValue(slider: SliderComponent): void {
	const updateTitle = (): void => {
		slider.sliderEl.title = slider.getValuePretty();
	};
	updateTitle();
	slider.sliderEl.addEventListener("input", updateTitle);
}

export class MicaSettingTab extends PluginSettingTab {
	constructor(private readonly micaPlugin: MicaPlugin) {
		super(micaPlugin.app, micaPlugin);
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return this.settingGroups();
	}

	// A catalog edit changes both the button definitions and their placement.
	// Apply each edit to the last committed state, never to an earlier snapshot.
	private choiceWrites: Promise<boolean> = Promise.resolve(true);

	private saveChoice<K extends "theme" | "dockActionLayout" | "hiddenSectionActions">(
		key: K,
		value: MicaSettings[K],
	): Promise<boolean> {
		return this.writeChoice(key, (settings) => {
			settings[key] = value;
		});
	}

	private writeChoice<
		K extends "theme" | "toolbarLayout" | "dockActionLayout" | "hiddenSectionActions" | "customTools",
	>(key: K, edit: (settings: MicaSettings) => void): Promise<boolean> {
		const plugin = this.micaPlugin;
		this.choiceWrites = this.choiceWrites.then(async () => {
			const settings = plugin.settings;
			const before = settings[key];
			const beforeLayout = settings.toolbarLayout;
			try {
				edit(settings);
				await commitSetting(plugin, key);
				return true;
			} catch (error) {
				settings[key] = before;
				if (key === "customTools") settings.toolbarLayout = beforeLayout;
				applyPreference(plugin, key);
				const detail = error instanceof Error ? error.message : String(error);
				const subject = key === "theme" ? "theme" : key === "customTools" ? "custom button" : "action layout";
				new Notice(`Mica: could not save the ${subject}. Try again. ${detail}`);
				return false;
			}
		});
		return this.choiceWrites;
	}

	private refreshSettings(): void {
		this.update();
	}

	/** The accent as a hex for the color picker: the user's override if set, else
	 * the theme/Obsidian accent resolved to a concrete color via a probe element. */
	private resolvedAccent(): string {
		if (this.micaPlugin.settings.accentColor) return this.micaPlugin.settings.accentColor;
		const probe = document.body.createSpan({ cls: "mica-settings-accent-probe" });
		const rgb = getComputedStyle(probe).color;
		probe.remove();
		const m = rgb.match(/\d+/g);
		if (!m || m.length < 3) return "#8b5cf6";
		return `#${m
			.slice(0, 3)
			.map((n) => Number(n).toString(16).padStart(2, "0"))
			.join("")}`;
	}

	/** Grouped by intent: Storage, Versioning, Comparing, Appearance, Migration. Knobs that
	 * only matter when a toggle is on are hidden until then. Callbacks retain each setting’s lifecycle effects. */
	private settingGroups(): MicaSettingGroup[] {
		const s = this.micaPlugin.settings;
		const commit = (key: keyof MicaSettings): Promise<void> => commitSetting(this.micaPlugin, key);
		const groups: MicaSettingGroup[] = [];
		let items: MicaSettingDefinition[] = [];
		const group = (heading: string): void => {
			items = [];
			groups.push({ type: "group", heading, items });
		};
		const add = (name: string, desc: string, render: (setting: Setting) => void = () => undefined): void => {
			items.push({ name, desc, render });
		};

		group("Storage");
		add(
			"Storage folder",
			"Visible folder inside this vault, relative to the vault root. Existing history moves at next startup; stop Mica CLI/watch before restarting.",
			(setting) => {
				let draft = this.micaPlugin.settings.pendingStorageFolder ?? this.micaPlugin.settings.storageFolder;
				let moving = false;
				let input: TextComponent | undefined;
				setting
					.addText((text) => {
						input = text;
						text.setPlaceholder(DEFAULT_SETTINGS.storageFolder)
							.setValue(draft)
							.onChange((value) => {
								draft = value;
							});
					})
					.addButton((button) => {
						button
							.setButtonText("Apply after restart")
							.setCta()
							.onClick(() => {
								if (moving) return;
								moving = true;
								input?.setDisabled(true);
								button.setDisabled(true);
								void (async () => {
									try {
										await this.micaPlugin.changeStorageFolder(draft);
										draft =
											this.micaPlugin.settings.pendingStorageFolder ??
											this.micaPlugin.settings.storageFolder;
										input?.setValue(draft);
									} catch (error) {
										console.error("Mica: storage folder request failed", error);
									} finally {
										moving = false;
										input?.setDisabled(false);
										button.setDisabled(false);
									}
								})();
							});
					});
			},
		);

		// ---------- Versioning ----------
		group("Versioning");

		add(
			"Auto-save versions",
			"Snapshot a version as you edit content. Structural changes — adding empty tabs or cells, reordering, renaming — never create a version; only real edits do. Also toggleable per session from the dot in each block's footer.",
			(setting) => {
				setting.addToggle((t) =>
					t.setValue(s.autoSnapshotEnabled).onChange(async (v) => {
						s.autoSnapshotEnabled = v;
						await commit("autoSnapshotEnabled");
						this.refreshSettings(); // reveal/hide the interval knob
					}),
				);
			},
		);

		if (s.autoSnapshotEnabled) {
			add(
				"Idle before saving",
				"How long after you stop editing before a version is saved (seconds).",
				(setting) => {
					setting.addSlider((sl) =>
						sl
							.setLimits(1, 15, 1)
							.setValue(Math.round(s.snapshotDebounceMs / 1000))
							.then(showSliderValue)
							.onChange(async (v) => {
								s.snapshotDebounceMs = v * 1000;
								await commit("snapshotDebounceMs");
							}),
					);
				},
			);
		}

		add(
			"Auto-add block ids",
			"Stamp a stable id onto each block shortly after you edit, so history and inline editing work without running a command.",
			(setting) => {
				setting.addToggle((t) =>
					t.setValue(s.autoAddIds).onChange(async (v) => {
						s.autoAddIds = v;
						await commit("autoAddIds");
					}),
				);
			},
		);

		add(
			"Reconcile history on startup",
			"On vault open, re-home version histories whose notes were renamed or moved, and report orphans.",
			(setting) => {
				setting.addToggle((t) =>
					t.setValue(s.reconcileOnLoad).onChange(async (v) => {
						s.reconcileOnLoad = v;
						await commit("reconcileOnLoad");
					}),
				);
			},
		);

		// ---------- Comparing ----------
		group("Comparing");

		add(
			"Highlight changes within lines",
			"Meld-style sub-line emphasis on changed lines: by word, by character, or off.",
			(setting) => {
				setting.addDropdown((d) =>
					d
						.addOption("word", "Word")
						.addOption("char", "Character")
						.addOption("none", "Off")
						.setValue(s.diffRefine)
						.onChange(async (v) => {
							s.diffRefine = v as MicaSettings["diffRefine"];
							await commit("diffRefine");
						}),
				);
			},
		);

		add("Default layout", "How the compare view first arranges the two versions.", (setting) => {
			setting.addDropdown((d) =>
				d
					.addOption("inline", "Inline")
					.addOption("side-by-side", "Side by side")
					.addOption("patch", "Patch")
					.setValue(s.defaultDiffMode)
					.onChange(async (v) => {
						s.defaultDiffMode = v as MicaSettings["defaultDiffMode"];
						await commit("defaultDiffMode");
					}),
			);
		});

		add(
			"Show exact version times",
			"Append the local date and time to each relative age in version history.",
			(setting) => {
				setting.addToggle((t) =>
					t.setValue(s.showVersionExactTimestamps).onChange(async (v) => {
						s.showVersionExactTimestamps = v;
						await commit("showVersionExactTimestamps");
					}),
				);
			},
		);

		add(
			"Hide mica syntax in diffs",
			"Ignore layout lines (:::, tab:) when comparing — only real content differences show.",
			(setting) => {
				setting.addToggle((t) =>
					t.setValue(s.diffHideSyntax).onChange(async (v) => {
						s.diffHideSyntax = v;
						await commit("diffHideSyntax");
					}),
				);
			},
		);

		add("Ignore whitespace in diffs", "Collapse runs of spaces and tabs before comparing.", (setting) => {
			setting.addToggle((t) =>
				t.setValue(s.diffIgnoreWs).onChange(async (v) => {
					s.diffIgnoreWs = v;
					await commit("diffIgnoreWs");
				}),
			);
		});

		// ---------- Appearance ----------
		group("Icon packs");
		add(
			"",
			"Obsidian's built-in icons are always available. Extra packs are downloaded from jsDelivr the first time you use one, and only while enabled.",
		);
		for (const pack of ICON_PACKS) {
			const size = pack.approxBytes
				? `${Math.round(pack.approxBytes / 1024)} KB, loaded once`
				: "loaded one icon at a time";
			const credit = pack.license.attribution ? " · credit shown with the icons" : "";
			add(
				pack.name,
				`${pack.license.spdx} · ${size}${credit}${pack.license.note ? ` · ${pack.license.note}` : ""}`,
				(setting) => {
					setting.addToggle((toggle) =>
						toggle.setValue(s.enabledIconPacks.includes(pack.id)).onChange(async (on) => {
							const next = new Set(s.enabledIconPacks);
							if (on) next.add(pack.id);
							else {
								next.delete(pack.id);
								// Disabling releases whatever the pack had loaded.
								forgetIconPack(pack.id);
							}
							s.enabledIconPacks = [...next];
							await commitSetting(this.micaPlugin, "enabledIconPacks");
							this.refreshSettings();
						}),
					);
				},
			);
		}
		const credits = requiredAttribution(s.enabledIconPacks);
		if (credits.length) add("Attribution", `${credits.join(" · ")} — required by these packs' licences.`);

		group("Appearance");

		let accentPicker: ColorComponent | undefined;
		let showingPreset = false;
		add(
			"Theme",
			"Match Obsidian follows your current theme. Graphite and Paper also adapt to light and dark mode. This only styles Mica.",
			(setting) => {
				setting.setClass("mica-setting-stack");
				const gallery = setting.settingEl.createDiv({
					cls: "mica-theme-gallery",
					attr: { role: "group", "aria-label": "Mica themes" },
				});
				const markSelected = (button: HTMLButtonElement) => {
					gallery.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
					button.setAttribute("aria-pressed", "true");
				};
				const choices = new Map<string, HTMLButtonElement>();
				for (const { id, name } of MICA_THEMES) {
					const card = gallery.createEl("button", {
						cls: "clickable-icon mica-theme-card mica-theme-" + id,
						attr: { type: "button", "aria-label": name, "aria-pressed": String(s.theme === id) },
					});
					const mini = card.createSpan({ cls: "mica-theme-mini", attr: { "aria-hidden": "true" } });
					const tabs = mini.createSpan({ cls: "mica-theme-mini-tabs" });
					tabs.createSpan({ cls: "is-active" });
					tabs.createSpan();
					tabs.createSpan();
					const body = mini.createSpan({ cls: "mica-theme-mini-body" });
					body.createSpan();
					body.createSpan();
					const caption = card.createSpan({ cls: "mica-theme-card-name", text: name });
					setIcon(caption.createSpan({ cls: "mica-theme-check", attr: { "aria-hidden": "true" } }), "check");
					choices.set(id, card);
					card.addEventListener("click", () => {
						if (card.getAttribute("aria-pressed") === "true") return;
						markSelected(card);
						void this.saveChoice("theme", id).then((saved) => {
							if (!gallery.isConnected || card.getAttribute("aria-pressed") !== "true") return;
							if (!saved) markSelected(choices.get(s.theme) ?? choices.get("default")!);
							if (!s.accentColor && accentPicker) {
								// ColorComponent.setValue also calls onChange in some host versions.
								// Showing a preset must not silently create a custom accent.
								showingPreset = true;
								try {
									accentPicker.setValue(this.resolvedAccent());
								} finally {
									showingPreset = false;
								}
							}
						});
					});
				}
			},
		);

		add(
			"Accent color",
			"Overrides the selected palette until you reset it. Individual blocks can also have their own accent.",
			(setting) => {
				setting
					.addColorPicker((c) => {
						accentPicker = c;
						c.setValue(this.resolvedAccent()).onChange(async (v) => {
							if (showingPreset) return;
							s.accentColor = v;
							await commit("accentColor");
						});
					})
					.addExtraButton((b) =>
						b
							.setIcon("rotate-ccw")
							.setTooltip("Follow the theme's accent")
							.onClick(async () => {
								s.accentColor = "";
								await commit("accentColor");
								this.refreshSettings();
							}),
					);
			},
		);

		add("Density", "Comfortable or compact padding and control sizes.", (setting) => {
			setting.addDropdown((d) =>
				d
					.addOption("comfortable", "Comfortable")
					.addOption("compact", "Compact")
					.setValue(s.density)
					.onChange(async (v) => {
						s.density = v as MicaDensity;
						await commit("density");
					}),
			);
		});

		add("Corner radius", "Roundness of the block's corners (px).", (setting) => {
			setting.addSlider((sl) =>
				sl
					.setLimits(0, 20, 1)
					.setValue(s.cardRadiusPx)
					.then(showSliderValue)
					.onChange(async (v) => {
						s.cardRadiusPx = v;
						await commit("cardRadiusPx");
					}),
			);
		});

		add(
			"Tab style",
			"How the active tab is drawn: connected to its panel, a minimal underline, or a filled pill.",
			(setting) => {
				setting.addDropdown((d) =>
					d
						.addOption("connected", "Connected")
						.addOption("underline", "Underline")
						.addOption("pill", "Pill")
						.setValue(s.tabStyle)
						.onChange(async (v) => {
							s.tabStyle = v as MicaTabStyle;
							await commit("tabStyle");
						}),
				);
			},
		);

		add(
			"Block header",
			"The per-block bar with the name and action menu: show on hover, always, or never.",
			(setting) => {
				setting.addDropdown((d) =>
					d
						.addOption("hover", "On hover")
						.addOption("always", "Always")
						.addOption("never", "Never")
						.setValue(s.blockHeaderMode)
						.onChange(async (v) => {
							s.blockHeaderMode = v as MicaSettings["blockHeaderMode"];
							await commit("blockHeaderMode");
						}),
				);
			},
		);

		add(
			"Hover tools position",
			"Which corner a section's drag grip and action menu (and a cell's controls) appear in.",
			(setting) => {
				setting.addDropdown((d) =>
					d
						.addOption("right", "Top right")
						.addOption("left", "Top left")
						.setValue(s.dragHandlePosition)
						.onChange(async (v) => {
							s.dragHandlePosition = v as MicaSettings["dragHandlePosition"];
							await commit("dragHandlePosition");
						}),
				);
			},
		);

		add(
			"Action menus",
			"Open section, grid, cell, and tab ellipsis menus on click or after a short hover. Click always works.",
			(setting) => {
				setting.addDropdown((d) =>
					d
						.addOption("click", "Click")
						.addOption("hover", "Hover")
						.setValue(s.actionMenuTrigger)
						.onChange(async (v) => {
							s.actionMenuTrigger = v as MicaSettings["actionMenuTrigger"];
							await commit("actionMenuTrigger");
						}),
				);
			},
		);

		add(
			"Rendered action layout",
			"Show copy, edit, fold, and other actions directly when they fit, or always keep secondary actions in the three-dot menu. Tabs are always menu-only; drag stays direct.",
			(setting) => {
				setting.addDropdown((d) =>
					d
						.addOption("responsive", "Responsive")
						.addOption("menu-only", "Always use three-dot menu")
						.setValue(s.entityActionLayout)
						.onChange(async (v) => {
							s.entityActionLayout = v as MicaSettings["entityActionLayout"];
							await commit("entityActionLayout");
						}),
				);
			},
		);

		add(
			"Show tab action dots on hover",
			"Reveal each tab’s three-dot action menu on hover or keyboard focus. Right-click and keyboard context-menu access remain available when disabled.",
			(setting) => {
				setting.addToggle((toggle) =>
					toggle.setValue(s.showTabActionMenuOnHover).onChange(async (value) => {
						s.showTabActionMenuOnHover = value;
						await commit("showTabActionMenuOnHover");
					}),
				);
			},
		);

		add(
			"Section actions",
			"Choose which commands appear on text, callout, code, and combined sections. Drag and drop is always available and is not part of this list.",
			(setting) => {
				setting
					.setClass("mica-setting-stack")
					.then((setting) => this.renderSectionActionEditor(setting.controlEl));
			},
		);

		add(
			"Animations",
			"Subtle motion on tab switches and version saves. Always off if your system prefers reduced motion.",
			(setting) => {
				setting.addToggle((t) =>
					t.setValue(s.animations).onChange(async (v) => {
						s.animations = v;
						await commit("animations");
					}),
				);
			},
		);

		add(
			"Version chip on blocks",
			"Show the history-count chip (and unsaved-changes dot) in each block's footer.",
			(setting) => {
				setting.addToggle((t) =>
					t.setValue(s.showVersionChip).onChange(async (v) => {
						s.showVersionChip = v;
						await commit("showVersionChip");
					}),
				);
			},
		);

		add(
			"Controls for long blocks",
			"Keep navigation and version status reachable while scrolling a very tall Mica block, show only jump controls, or leave controls at the block edges.",
			(setting) => {
				setting.addDropdown((dropdown) =>
					dropdown
						.addOption("contextual", "Contextual status dock")
						.addOption("jumps-only", "Jump controls only")
						.addOption("off", "Off")
						.setValue(s.longBlockControls)
						.onChange(async (value) => {
							s.longBlockControls = value as MicaSettings["longBlockControls"];
							await commit("longBlockControls");
						}),
				);
			},
		);

		add(
			"Dock clipboard target",
			"Follow the stable reading context, always copy the whole block, or change scope only through the dock picker.",
			(setting) => {
				setting.addDropdown((dropdown) =>
					dropdown
						.addOption("contextual", "Follow reading context")
						.addOption("block", "Always copy the whole block")
						.addOption("manual", "Manual scope only")
						.setValue(s.dockCopyTargetMode)
						.onChange(async (value) => {
							s.dockCopyTargetMode = value as DockCopyTargetMode;
							await commit("dockCopyTargetMode");
						}),
				);
			},
		);

		add(
			"Floating dock surface",
			"Choose an opaque Obsidian surface, the current frosted treatment, a block-accent tint, or custom colors.",
			(setting) => {
				setting.addDropdown((dropdown) =>
					dropdown
						.addOption("theme", "Theme surface")
						.addOption("frosted", "Frosted glass")
						.addOption("accent", "Block accent")
						.addOption("custom", "Custom colors")
						.setValue(s.dockSurface)
						.onChange(async (value) => {
							s.dockSurface = value as DockSurfaceMode;
							await commit("dockSurface");
							this.refreshSettings();
						}),
				);
			},
		);

		if (s.dockSurface === "custom") {
			add(
				"Custom dock colors",
				"Background and foreground for the floating dock. The preview warns when contrast is low.",
				(setting) => {
					setting
						.setClass("mica-setting-stack")
						.addColorPicker((picker) =>
							picker.setValue(s.dockCustomBackground).onChange(async (value) => {
								s.dockCustomBackground = value;
								await commit("dockCustomBackground");
								this.paintDockContrast(setting.settingEl);
							}),
						)
						.addColorPicker((picker) =>
							picker.setValue(s.dockCustomForeground).onChange(async (value) => {
								s.dockCustomForeground = value;
								await commit("dockCustomForeground");
								this.paintDockContrast(setting.settingEl);
							}),
						)
						.then((setting) => {
							const preview = setting.settingEl.createDiv({ cls: "mica-dock-settings-preview" });
							preview.createSpan({ text: "Scope · Active tab" });
							const contrast = preview.createSpan({
								cls: "mica-dock-contrast",
								attr: { "aria-live": "polite" },
							});
							contrast.dataset.micaDockContrast = "1";
							this.paintDockContrast(setting.settingEl);
						});
				},
			);
		}

		add(
			"Traveling dock actions",
			"Choose and order block-wide controls. Hidden actions remain available from their normal block or entity controls.",
			(setting) => {
				setting
					.setClass("mica-setting-stack")
					.then((setting) => this.renderDockActionEditor(setting.controlEl));
			},
		);

		add(
			"Structural outlines",
			"Draw subtle borders around tabs, sections, and grid cells so the structure is always visible. Each block can override this via its appearance popover.",
			(setting) => {
				setting.addToggle((t) =>
					t.setValue(s.showOutlines).onChange(async (v) => {
						s.showOutlines = v;
						await commit("showOutlines");
					}),
				);
			},
		);

		add("Tab spacing", "Gap between tab chips in the tab bar.", (setting) => {
			setting.addSlider((sl) =>
				sl
					.setLimits(0, 24, 1)
					.setValue(s.tabGapPx)
					.then(showSliderValue)
					.onChange(async (v) => {
						s.tabGapPx = v;
						await commit("tabGapPx");
					}),
			);
		});

		add(
			"Cap content height",
			"Limit a tab or grid cell's height and scroll past it, instead of letting it grow unbounded.",
			(setting) => {
				setting.addToggle((t) =>
					t.setValue(s.limitContentHeight).onChange(async (v) => {
						s.limitContentHeight = v;
						await commit("limitContentHeight");
						this.refreshSettings(); // reveal/hide the height knob
					}),
				);
			},
		);

		if (s.limitContentHeight) {
			add("Content max height", "Height (px) at which a tab/cell starts scrolling.", (setting) => {
				setting.addSlider((sl) =>
					sl
						.setLimits(120, 1200, 20)
						.setValue(s.contentMaxHeightPx)
						.then(showSliderValue)
						.onChange(async (v) => {
							s.contentMaxHeightPx = v;
							await commit("contentMaxHeightPx");
						}),
				);
			});
		}

		add(
			"",
			"Finer visual tuning — colors, radii, control sizes — is exposed as CSS custom properties on `body` (see the plugin's styles.css). Override them with the Style Settings plugin or your theme.",
		);

		// ---------- Copying ----------
		group("Copying");

		add(
			"Include Mica layout syntax",
			"Keep tab, grid, and cell wrapper lines in section copies. Standard Markdown such as callouts and code fences is always preserved.",
			(setting) => {
				setting.addToggle((t) =>
					t.setValue(s.copyIncludeMicaSyntax).onChange(async (v) => {
						s.copyIncludeMicaSyntax = v;
						await commit("copyIncludeMicaSyntax");
					}),
				);
			},
		);

		add(
			"Wrap copies in an outer Mica block",
			"Put copied content inside a safely sized Mica code fence. The source block id and appearance attributes are never copied.",
			(setting) => {
				setting.addToggle((t) =>
					t.setValue(s.copyIncludeOuterContainer).onChange(async (v) => {
						s.copyIncludeOuterContainer = v;
						await commit("copyIncludeOuterContainer");
					}),
				);
			},
		);

		add(
			"Include line numbers",
			"Prefix copied lines with aligned plain-text numbers, such as “10 │ text”.",
			(setting) => {
				setting.addToggle((t) =>
					t.setValue(s.copyIncludeLineNumbers).onChange(async (v) => {
						s.copyIncludeLineNumbers = v;
						await commit("copyIncludeLineNumbers");
						this.refreshSettings();
					}),
				);
			},
		);

		if (s.copyIncludeLineNumbers) {
			add(
				"Lines to number",
				"Number authored content only, or every final line including Mica wrappers.",
				(setting) => {
					setting.addDropdown((d) =>
						d
							.addOption("content", "Content only")
							.addOption("output", "Complete copied output")
							.setValue(s.copyLineNumberScope)
							.onChange(async (v) => {
								s.copyLineNumberScope = v as MicaSettings["copyLineNumberScope"];
								await commit("copyLineNumberScope");
							}),
					);
				},
			);
		}

		// ---------- Editors ----------
		group("Editors");

		add(
			"Clicking outside an editor",
			"What happens to an open inline editor when you click elsewhere: keep editing, discard, or save & close (also prevents several cells editing at once).",
			(setting) => {
				setting.addDropdown((d) =>
					d
						.addOption("nothing", "Keep editing")
						.addOption("cancel", "Discard changes")
						.addOption("save", "Save & close")
						.setValue(s.editorClickOutside)
						.onChange(async (v) => {
							s.editorClickOutside = v as MicaSettings["editorClickOutside"];
							await commit("editorClickOutside");
						}),
				);
			},
		);

		add(
			"Editor save shortcut",
			"The key that saves and closes an editor. New editors, placeholders, and tooltips use the selected shortcut. Esc always cancels.",
			(setting) => {
				setting.addDropdown((d) =>
					d
						.addOption("mod-enter", "Ctrl/Cmd+Enter")
						.addOption("mod-s", "Ctrl/Cmd+S")
						.addOption("shift-enter", "Shift+Enter")
						.addOption("none", "None (buttons only)")
						.setValue(s.saveShortcut)
						.onChange(async (v) => {
							s.saveShortcut = v as MicaSettings["saveShortcut"];
							await commit("saveShortcut");
						}),
				);
			},
		);

		add(
			"Editor grows with content",
			"The inline editor expands as you type (up to its max); off = a fixed height with a scrollbar.",
			(setting) => {
				setting.addToggle((t) =>
					t.setValue(s.editorAutosize).onChange(async (v) => {
						s.editorAutosize = v;
						await commit("editorAutosize");
					}),
				);
			},
		);

		add(
			"Editor max height",
			"Where the inline editor stops growing and scrolls (px). Drag its corner to resize within this bound.",
			(setting) => {
				setting.addSlider((sl) =>
					sl
						.setLimits(120, 1200, 20)
						.setValue(s.editorMaxHeightPx)
						.then(showSliderValue)
						.onChange(async (v) => {
							s.editorMaxHeightPx = v;
							await commit("editorMaxHeightPx");
						}),
				);
			},
		);

		add(
			"Line numbers",
			"Show line numbers in every Mica source editor: text, cells, combined sections, callouts, code blocks, whole blocks, and version branches. Also toggleable from editor chrome.",
			(setting) => {
				setting.addToggle((t) =>
					t.setValue(s.editorLineNumbers).onChange(async (v) => {
						s.editorLineNumbers = v;
						await commit("editorLineNumbers");
					}),
				);
			},
		);

		add("Whitespace characters", "Render spaces and tabs visibly in every Mica source editor.", (setting) => {
			setting.addToggle((t) =>
				t.setValue(s.editorWhitespace).onChange(async (v) => {
					s.editorWhitespace = v;
					await commit("editorWhitespace");
				}),
			);
		});

		add(
			"Style Markdown while editing",
			"Keep source markers visible while applying bold, italic, comment, link, quote, and heading styling.",
			(setting) => {
				setting.addToggle((t) =>
					t.setValue(s.editorLiveSyntaxStyling).onChange(async (v) => {
						s.editorLiveSyntaxStyling = v;
						await commit("editorLiveSyntaxStyling");
					}),
				);
			},
		);

		group("Editor toolbar");
		add(
			"Toolbar layout",
			"Compose the Markdown authoring ribbon shown in quick editors and full lightboxes. Built-ins remain Markdown-only; custom buttons can target Markdown editors, code editors, or both.",
			(setting) => {
				setting.setClass("mica-setting-stack").then((setting) => this.renderToolbarEditor(setting.controlEl));
			},
		);
		items.push(...this.customToolDefinitions());

		// ---------- Migration ----------
		group("Migration");

		add(
			"Import callouts as versions",
			"When migrating from obsidian-tabs, callouts of these comma-separated types become version history. Defaults to every built-in Obsidian type; leave empty to import ANY type (including custom ones), or narrow it (e.g. “success, bug, todo”).",
			(setting) => {
				setting
					.setClass("mica-setting-stack")
					.addTextArea((t) => {
						t.setPlaceholder(OBSIDIAN_CALLOUT_TYPES)
							.setValue(s.versionCalloutTypes)
							.onChange(async (v) => {
								s.versionCalloutTypes = v;
								await commit("versionCalloutTypes");
							});
						t.inputEl.rows = 3;
						t.inputEl.addClass("mica-settings-wide");
					})
					.addExtraButton((b) =>
						b
							.setIcon("reset")
							.setTooltip("Reset to all built-in Obsidian callout types")
							.onClick(async () => {
								s.versionCalloutTypes = OBSIDIAN_CALLOUT_TYPES;
								await commit("versionCalloutTypes");
								this.refreshSettings();
							}),
					);
			},
		);
		return groups;
	}

	/** A compact two-pane chooser. Preferences hide action groups rather than
	 * storing a whitelist, so future actions remain discoverable by default. */
	private renderSectionActionEditor(containerEl: HTMLElement): void {
		const s = this.micaPlugin.settings;
		const hidden = new Set(s.hiddenSectionActions);
		const ids = SECTION_ACTION_OPTIONS.map(({ id }) => id);
		actionComposer(containerEl, {
			className: "mica-section-action-editor",
			options: SECTION_ACTION_OPTIONS,
			current: ids.filter((id) => !hidden.has(id)),
			defaults: ids,
			available: "Hidden",
			chosen: "Shown on sections",
			empty: ["No actions hidden", "Only drag and drop remains"],
			add: "Show selected action",
			remove: "Hide selected action",
			bulk: ["Show every section action", "Hide every optional section action"],
			reset: "Reset section actions",
			save: (shown) => {
				const active = new Set(shown);
				return this.saveChoice(
					"hiddenSectionActions",
					ids.filter((id) => !active.has(id)),
				);
			},
		});
	}

	private renderDockActionEditor(containerEl: HTMLElement): void {
		const s = this.micaPlugin.settings;
		actionComposer(containerEl, {
			className: "mica-dock-action-editor",
			options: DOCK_ACTION_OPTIONS,
			current: s.dockActionLayout,
			defaults: DEFAULT_DOCK_ACTION_LAYOUT,
			available: "Available controls",
			chosen: "Your dock (in order)",
			add: "Add selected control",
			remove: "Remove selected control",
			reset: "Reset dock controls",
			move: ["Move selected control up", "Move selected control down"],
			save: (layout) => this.saveChoice("dockActionLayout", layout),
		});
	}

	private paintDockContrast(containerEl: HTMLElement): void {
		const preview = containerEl.querySelector<HTMLElement>(".mica-dock-settings-preview");
		const status = containerEl.querySelector<HTMLElement>("[data-mica-dock-contrast]");
		if (!preview || !status) return;
		const { dockCustomBackground: background, dockCustomForeground: foreground } = this.micaPlugin.settings;
		preview.style.background = background;
		preview.style.color = foreground;
		const ratio = contrastRatio(background, foreground);
		status.setText(
			ratio === null ? "Invalid color" : `${ratio.toFixed(1)}:1${ratio < 4.5 ? " · low contrast" : ""}`,
		);
		status.toggleClass("is-warning", ratio !== null && ratio < 4.5);
	}

	private renderToolbarEditor(containerEl: HTMLElement): void {
		const s = this.micaPlugin.settings;
		const catalog = s.customTools;
		actionComposer(containerEl, {
			className: "mica-toolbar-action-editor",
			options: [
				{ id: "|", icon: "separator-vertical", label: "Separator" },
				...builtinTools(),
				...catalog.map((c) => ({ id: "custom:" + c.id, icon: c.icon || "sparkles", label: c.name })),
			],
			current: s.toolbarLayout,
			defaults: DEFAULT_TOOLBAR_LAYOUT,
			available: "Available",
			chosen: "Your toolbar (in order)",
			add: "Add selected",
			remove: "Remove selected",
			bulk: ["Add everything", "Empty the toolbar"],
			reset: "Reset to the default layout",
			move: ["Move up", "Move down"],
			repeat: "|",
			save: (layout) => this.saveToolbar(layout, catalog),
		});
	}

	private async saveToolbar(layout: string[], catalog: CustomTool[]): Promise<boolean> {
		let stale = false;
		const saved = await this.writeChoice("toolbarLayout", (settings) => {
			if (catalog === settings.customTools) {
				settings.toolbarLayout = layout;
				return;
			}
			// The editor was still displaying the previous catalog. Don't bring
			// back a deleted button or discard one the user never saw in this list.
			stale = true;
			const placed = new Set(layout);
			const known = new Set(catalog.map((tool) => "custom:" + tool.id));
			const current = new Set(settings.customTools.map((tool) => "custom:" + tool.id));
			settings.toolbarLayout = [
				...layout.filter((id) => !known.has(id) || current.has(id)),
				...settings.toolbarLayout.filter((id) => current.has(id) && !known.has(id) && !placed.has(id)),
			];
		});
		if (stale) this.refreshSettings();
		return saved;
	}

	private async changeTools(edit: (s: MicaSettings) => void): Promise<boolean> {
		const saved = await this.writeChoice("customTools", edit);
		if (saved) this.refreshSettings();
		return saved;
	}

	private openCustomTool(existing: CustomTool | null): void {
		new CustomToolModal(this.micaPlugin, existing, (draft) =>
			this.changeTools((s) => {
				if (existing) {
					if (!s.customTools.some((tool) => tool.id === existing.id))
						throw new Error("This button no longer exists.");
					s.customTools = s.customTools.map((tool) =>
						tool.id === existing.id ? { ...draft, id: existing.id } : tool,
					);
					return;
				}
				const base =
					draft.name
						.toLowerCase()
						.replace(/[^a-z0-9]+/g, "-")
						.replace(/(^-|-$)/g, "") || "button";
				const ids = new Set(s.customTools.map((tool) => tool.id));
				let id = base;
				for (let suffix = 2; ids.has(id); suffix++) id = `${base}-${suffix}`;
				s.customTools = [...s.customTools, { ...draft, id, icon: draft.icon || "sparkles" }];
				s.toolbarLayout = [...s.toolbarLayout, `custom:${id}`];
			}),
		).open();
	}

	private customToolDefinitions(): MicaSettingDefinition[] {
		const s = this.micaPlugin.settings;
		const items: MicaSettingDefinition[] = [];
		const add = (name: string, desc: string, render: (setting: Setting) => void): void => {
			items.push({ name, desc, render });
		};

		add(
			"Custom buttons",
			"Your own Markdown/code insert buttons. Templates support {selection}, {all}, {date}, {time}, {datetime}, and {cursor} (where the caret lands).",
			(setting) => {
				setting.addButton((b) =>
					b.setButtonText("New custom button…").onClick(() => {
						this.openCustomTool(null);
					}),
				);
			},
		);
		for (const tool of s.customTools) {
			add(
				tool.name,
				`${tool.surface === "both" ? "Markdown + code" : tool.surface === "code" ? "Code" : "Markdown"} · ${
					tool.template.length > 80 ? tool.template.slice(0, 80) + "…" : tool.template
				}`,
				(setting) => {
					setting
						.addExtraButton((b) =>
							b
								.setIcon("pencil")
								.setTooltip("Edit")
								.onClick(() => {
									this.openCustomTool(tool);
								}),
						)
						.addExtraButton((b) =>
							b
								.setIcon("trash-2")
								.setTooltip("Delete")
								.onClick(async () => {
									await this.changeTools((s) => {
										s.customTools = s.customTools.filter((t) => t.id !== tool.id);
										s.toolbarLayout = s.toolbarLayout.filter((id) => id !== `custom:${tool.id}`);
									});
								}),
						);
				},
			);
		}
		return items;
	}
}

/** Create/edit one custom template button: name, Lucide icon (live preview), template. */
class CustomToolModal extends Modal {
	private name: string;
	private icon: string;
	private template: string;
	private surface: "markdown" | "code" | "both";

	constructor(
		plugin: MicaPlugin,
		private readonly existing: CustomTool | null,
		private readonly save: (draft: Omit<CustomTool, "id">) => Promise<boolean>,
	) {
		super(plugin.app);
		this.name = existing?.name ?? "";
		this.icon = existing?.icon ?? "sparkles";
		this.template = existing?.template ?? "";
		this.surface = existing?.surface ?? "markdown";
	}

	onOpen(): void {
		this.titleEl.setText(this.existing ? "Edit custom button" : "New custom button");
		const { contentEl } = this;

		let preview: HTMLElement;
		new Setting(contentEl).setName("Name").addText((t) =>
			t.setValue(this.name).onChange((v) => {
				this.name = v;
			}),
		);
		new Setting(contentEl)
			.setName("Icon")
			.setDesc("Choose an icon from lucide.dev, such as rocket, stamp, or wand-2.")
			.addText((t) =>
				t.setValue(this.icon).onChange((v) => {
					this.icon = v.trim();
					preview.empty();
					const icon = this.icon && getIcon(this.icon) ? this.icon : "sparkles";
					setIcon(preview, icon);
					preview.toggleClass("is-invalid", Boolean(this.icon) && icon === "sparkles");
				}),
			)
			.then((st) => {
				preview = st.controlEl.createSpan({ cls: "mica-icon-preview" });
				const icon = this.icon && getIcon(this.icon) ? this.icon : "sparkles";
				setIcon(preview, icon);
				preview.toggleClass("is-invalid", Boolean(this.icon) && icon === "sparkles");
			});
		new Setting(contentEl)
			.setName("Template")
			.setDesc("Placeholders: {selection} {all} {date} {time} {datetime} {cursor}")
			.addTextArea((t) => {
				t.setValue(this.template)
					.setPlaceholder("> [!quote] {date}\n> {selection}{cursor}")
					.onChange((v) => {
						this.template = v;
					});
				t.inputEl.rows = 5;
				t.inputEl.addClass("mica-settings-wide");
			});
		new Setting(contentEl)
			.setName("Show in")
			.setDesc("Choose which editor ribbons expose this button.")
			.addDropdown((d) =>
				d
					.addOption("markdown", "Markdown editors")
					.addOption("code", "Code editors")
					.addOption("both", "Markdown and code editors")
					.setValue(this.surface)
					.onChange((v) => {
						this.surface = v as typeof this.surface;
					}),
			);

		new Setting(contentEl)
			.addButton((b) =>
				b.setButtonText("Cancel").onClick(() => {
					this.close();
				}),
			)
			.addButton((b) =>
				b
					.setCta()
					.setButtonText(this.existing ? "Save" : "Create")
					.onClick(async () => {
						const name = this.name.trim();
						if (!name) {
							new Notice("Give the custom button a name.");
							return;
						}
						if (!this.template.trim()) {
							new Notice("Give the custom button something to insert.");
							return;
						}
						if (this.icon && !getIcon(this.icon)) {
							new Notice(`“${this.icon}” is not an available Lucide icon in this Obsidian version.`);
							return;
						}
						b.setDisabled(true);
						try {
							const saved = await this.save({
								name,
								icon: this.icon,
								template: this.template,
								surface: this.surface,
							});
							if (saved) this.close();
						} finally {
							b.setDisabled(false);
						}
					}),
			);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

function contrastRatio(background: string, foreground: string): number | null {
	const bg = relativeLuminance(background);
	const fg = relativeLuminance(foreground);
	if (bg === null || fg === null) return null;
	const lighter = Math.max(bg, fg);
	const darker = Math.min(bg, fg);
	return (lighter + 0.05) / (darker + 0.05);
}

function relativeLuminance(color: string): number | null {
	const match = color.trim().match(/^#([\da-f]{6})$/i);
	if (!match) return null;
	const hex = match[1];
	const channel = (start: number): number => {
		const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
		return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	};
	return channel(0) * 0.2126 + channel(2) * 0.7152 + channel(4) * 0.0722;
}
