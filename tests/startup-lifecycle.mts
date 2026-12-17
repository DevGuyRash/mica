import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { build } from "esbuild";
import type { TFile as ObsidianFile, Vault } from "obsidian";
import type MicaPlugin from "../src/main.ts";
import type * as Core from "../src/wasm/bridge.ts";
import type * as Host from "./fixtures/startup-host.mts";

type Runtime = typeof Core &
	typeof Host & {
		MicaPlugin: new (app: unknown) => MicaPlugin & Host.Plugin;
		getBlockUi: typeof import("../src/render/blockUiState.ts").getBlockUi;
		rememberDefault: typeof import("../src/ui/toolSpec.ts").rememberDefault;
	};
const fixturePath = path.resolve("tests/fixtures/startup-host.mts");
const bundle = await build({
	stdin: {
		contents: `export { default as MicaPlugin } from "./src/main.ts";
			export { getBlockUi } from "./src/render/blockUiState.ts";
			export { rememberDefault } from "./src/ui/toolSpec.ts";
			export * from "./src/wasm/bridge.ts";
			export * from "./tests/fixtures/startup-host.mts";`,
		resolveDir: path.resolve("."),
		loader: "ts",
	},
	bundle: true,
	format: "esm",
	platform: "node",
	target: "node22.12",
	loader: { ".wasm": "binary" },
	write: false,
	plugins: [
		{
			name: "startup-host-boundaries",
			setup(buildApi) {
				buildApi.onResolve({ filter: /^obsidian$/ }, () => ({ path: fixturePath }));
				buildApi.onResolve(
					{
						filter: /\/(?:ui\/(?:quickEdit|mdEditor|toolbarView|actionMenu|responsiveActionStrip|versionsModal)|cm\/(?:micaLivePreview|micaSourceHighlight)|render\/readingRenderer|api\/mica)$/,
					},
					() => ({ path: fixturePath }),
				);
			},
		},
	],
});
const source = bundle.outputFiles[0]?.text;
assert.ok(source, "startup fixture bundle must be generated");
// A temporary module keeps failures readable instead of printing a multi-megabyte data URL.
const temporary = await mkdtemp(path.join(tmpdir(), "mica-startup-"));
let runtime: Runtime;
try {
	const modulePath = path.join(temporary, "startup.mjs");
	await writeFile(modulePath, source);
	runtime = (await import(pathToFileURL(modulePath).href)) as Runtime;
} finally {
	await rm(temporary, { recursive: true, force: true });
}
await runtime.initCore();
const candidate = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as {
	version: string;
};
assert.equal(runtime.coreVersion(), candidate.version, "startup fixture requires this candidate's generated WASM");

type Entry = Host.TFile | Host.TFolder;
class MockVault {
	entries = new Map<string, Entry>();
	indexed = false;
	writes: string[] = [];
	readHook: (file: Host.TFile) => Promise<void> = async () => undefined;
	createHook: (filePath: string) => Promise<void> = async () => undefined;
	afterCreateHook: (filePath: string) => Promise<void> = async () => undefined;
	afterRenameHook: () => Promise<void> = async () => undefined;
	processHook: (file: Host.TFile) => Promise<void> = async () => undefined;
	reads: string[] = [];
	indexScans = 0;
	listeners = new Map<object, string>();
	add(entry: Entry, text = ""): Entry {
		if (entry instanceof runtime.TFile) {
			entry.text = text;
			entry.stat.size = Buffer.byteLength(text);
			entry.vault = this;
		}
		this.entries.set(entry.path, entry);
		const parent = this.entries.get(entry.path.slice(0, entry.path.lastIndexOf("/")));
		if (parent instanceof runtime.TFolder) parent.children.push(entry);
		return entry;
	}
	getAbstractFileByPath(filePath: string): Entry | null {
		return this.indexed ? (this.entries.get(filePath) ?? null) : null;
	}
	getAllLoadedFiles(): Entry[] {
		this.indexScans += 1;
		return this.indexed ? [...this.entries.values()] : [];
	}
	getMarkdownFiles(): Host.TFile[] {
		return this.getAllLoadedFiles().filter(
			(file): file is Host.TFile => file instanceof runtime.TFile && file.extension === "md",
		);
	}
	async read(file: Host.TFile): Promise<string> {
		this.reads.push(file.path);
		await this.readHook(file);
		return file.text;
	}
	async create(filePath: string, text: string): Promise<Entry> {
		await this.createHook(filePath);
		assert.ok(!this.entries.has(filePath), "Vault.create must not replace an existing file");
		this.writes.push(`create:${filePath}`);
		const file = this.add(new runtime.TFile(filePath), text);
		await this.afterCreateHook(filePath);
		return file;
	}
	async createFolder(filePath: string): Promise<Entry> {
		assert.ok(!this.entries.has(filePath));
		this.writes.push(`mkdir:${filePath}`);
		return this.add(new runtime.TFolder(filePath));
	}
	async process(file: Host.TFile, update: (text: string) => string): Promise<string> {
		await this.processHook(file);
		const text = update(file.text);
		this.writes.push(`process:${file.path}`);
		file.text = text;
		file.stat.size = Buffer.byteLength(text);
		file.stat.mtime += 1;
		return text;
	}
	async append(file: Host.TFile, content: string): Promise<void> {
		await this.process(file, (text) => text + content);
	}
	async rename(entry: Entry, next: string): Promise<void> {
		this.writes.push(`rename:${entry.path}:${next}`);
		const previous = entry.path;
		const moved = [...this.entries.values()].filter(
			(candidate) => candidate === entry || candidate.path.startsWith(previous + "/"),
		);
		for (const candidate of moved) this.entries.delete(candidate.path);
		for (const candidate of moved) {
			candidate.path = next + candidate.path.slice(previous.length);
			this.entries.set(candidate.path, candidate);
		}
		await this.afterRenameHook();
	}
	on(name: string, _callback: (...args: unknown[]) => void): object {
		const ref = {};
		this.listeners.set(ref, name);
		return ref;
	}
	offref(ref: object): void {
		this.listeners.delete(ref);
	}
}

function installDom(): void {
	const classes = new Set<string>();
	const body = {
		classList: classes,
		addClass: (name: string): void => {
			classes.add(name);
		},
		removeClass: (name: string): void => {
			classes.delete(name);
		},
		toggleClass: (name: string, on: boolean): void => {
			if (on) classes.add(name);
			else classes.delete(name);
		},
		setAttribute(): void {},
		removeAttribute(): void {},
		style: { setProperty(): void {}, removeProperty(): void {} },
	};
	Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
	Object.defineProperty(globalThis, "document", { configurable: true, value: { body, dispatchEvent(): void {} } });
}

function fixture(hot = false): {
	vault: MockVault;
	plugin: MicaPlugin & Host.Plugin;
	note: Host.TFile;
	ready(): void;
	views: Host.MarkdownView[];
} {
	installDom();
	runtime.observations.events.length = 0;
	runtime.observations.notices.length = 0;
	const vault = new MockVault();
	vault.indexed = hot;
	const storeId = "0192a110-4545-7111-8111-111111111111";
	vault.add(new runtime.TFolder("mica-data"));
	vault.add(new runtime.TFile("mica-data/root.json"), JSON.stringify({ format: 1, storeId }));
	vault.add(
		new runtime.TFile("mica.json"),
		JSON.stringify({ format: 1, folder: "mica-data", storeId, previousFolder: null, initializing: false }),
	);
	const note = new runtime.TFile("Existing.md");
	vault.add(note, runtime.setNoteId("Existing history\n", null, "existing-note"));
	const callbacks: (() => void)[] = [];
	const views = [new runtime.MarkdownView(), new runtime.MarkdownView()];
	const workspace = {
		onLayoutReady(callback: () => void): void {
			if (vault.indexed) callback();
			else callbacks.push(callback);
		},
		getLeavesOfType: () => views.map((view) => ({ view })),
	};
	const plugin = new runtime.MicaPlugin({ vault: vault as unknown as Vault, workspace });
	return {
		vault,
		plugin,
		note,
		views,
		ready(): void {
			vault.indexed = true;
			for (const callback of callbacks.splice(0)) callback();
		},
	};
}

// All mocked I/O resolves through promises, so one event-loop turn drains startup.
async function flush(): Promise<void> {
	await new Promise<void>((resolve) => setImmediate(resolve));
}

function deferred(): { promise: Promise<void>; resolve(): void } {
	let resolve!: () => void;
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

async function bounded<T>(work: Promise<T>, description: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			work,
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => reject(new Error(`Timed out: ${description}`)), 2000);
			}),
		]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}

type Fixture = ReturnType<typeof fixture>;
async function unload(test: Fixture): Promise<void> {
	test.plugin.unload();
	await flush();
}

function assertInactive(test: Fixture): void {
	assert.equal(test.plugin.engine, undefined, "cancelled startup must not create an engine");
	assert.equal(test.plugin.api, undefined, "cancelled startup must not create an API");
	assert.equal((globalThis.window as unknown as { mica?: unknown }).mica, undefined);
	assert.equal(
		test.vault.listeners.size,
		0,
		"cancelled startup must not install a storage lifecycle or event handlers",
	);
	assert.deepEqual(test.plugin.commands, [], "cancelled startup must not register commands");
	assert.ok(!runtime.observations.events.includes("register-reading"));
	assert.ok(!runtime.observations.events.includes("register-editor"));
	assert.deepEqual(runtime.observations.notices, [], "ordinary unload cancellation must be silent");
}

function assertActive(test: Fixture): void {
	assert.ok(test.plugin.engine, "ready startup must create the real version engine");
	assert.ok(test.plugin.api, "ready startup must create the API");
	assert.equal(
		test.plugin.commands.filter((command) => command.id === "run-instruction").length,
		1,
		"the essential clipboard instruction command must remain registered exactly once",
	);
	assert.equal(runtime.observations.events.filter((event) => event === "register-reading").length, 1);
	assert.equal(runtime.observations.events.filter((event) => event === "register-editor").length, 2);
	assert.equal(runtime.observations.events.filter((event) => event === "refresh-views").length, 1);
	assert.ok(
		runtime.observations.events.lastIndexOf("register-editor") <
			runtime.observations.events.indexOf("refresh-views"),
		"existing views must refresh after renderer/extension registration",
	);
	for (const view of test.views) {
		assert.equal(view.refreshes, 1, "startup must rerender an already-open Reading view");
		assert.equal(view.dispatches.length, 1, "startup must refresh an already-open Live Preview editor");
	}
	assert.deepEqual(runtime.observations.notices, []);
}

function fileAt(test: Fixture, filePath: string): Host.TFile {
	const file = test.vault.entries.get(filePath);
	assert.ok(file instanceof runtime.TFile, `fixture must contain ${filePath}`);
	return file;
}

function writeFixtureLocation(test: Fixture, update: Record<string, unknown>): void {
	const file = fileAt(test, "mica.json");
	file.text = JSON.stringify({ ...(JSON.parse(file.text) as Record<string, unknown>), ...update });
	file.stat.size = Buffer.byteLength(file.text);
}

let passed = 0;
async function check(name: string, run: () => Promise<void>): Promise<void> {
	await run();
	passed += 1;
	console.log(`startup-lifecycle: ${name}`);
}

await check("cold startup binds unchanged history first revealed at layout readiness", async () => {
	const cold = fixture();
	await bounded(Promise.resolve(cold.plugin.onload()), "onload must return without waiting for layout readiness");
	assert.equal(Boolean(cold.plugin.engine), false);
	assert.deepEqual(cold.vault.reads, [], "cold startup must not inspect storage before the vault index is ready");
	assert.equal(cold.vault.indexScans, 0, "cold startup must not build an incomplete identity index");
	assert.equal(cold.vault.listeners.size, 0);
	assert.deepEqual(cold.vault.writes, []);
	cold.ready();
	await flush();
	assertActive(cold);
	const store = await cold.plugin.engine.historyStore(cold.note as unknown as ObsidianFile);
	assert.equal(store?.noteId, "existing-note");
	assert.equal(store?.storeId, "0192a110-4545-7111-8111-111111111111");
	assert.deepEqual(cold.vault.writes, [], "binding existing history must remain read-only");
	await unload(cold);
});

async function requestRepair(test: Fixture): Promise<void> {
	const repair = test.plugin.commands.find((command) => command.id === "repair");
	assert.ok(repair?.callback);
	repair.callback();
	await flush();
}

await check("blocks without recorded history are not startup errors, even in large numbers", async () => {
	const test = fixture(true);
	test.plugin.loadDataHook = async () => ({ reconcileOnLoad: true });
	const content = Array.from({ length: 54 }, (_, n) => "```mica id=draft-" + n + "\nNew content\n```").join("\n\n");
	test.vault.add(new runtime.TFile("Drafts.md"), content);
	await test.plugin.onload();
	await flush();
	assertActive(test);
	await requestRepair(test);
	assert.deepEqual(runtime.observations.notices, ["Mica repair: 54 blocks without recorded history."]);
	assert.deepEqual(test.vault.writes, [], "reporting missing history must not create it");
	await unload(test);
});

await check("a quiet startup still reports retained history for a removed block", async () => {
	const test = fixture(true);
	test.plugin.loadDataHook = async () => ({ reconcileOnLoad: true });
	test.vault.add(new runtime.TFile("Drafts.md"), "```mica id=draft\nNew content\n```");
	const paths = runtime.notePaths("existing-note");
	test.vault.add(new runtime.TFolder(runtime.storageLayout().notes));
	test.vault.add(new runtime.TFolder(paths.dir));
	test.vault.add(
		new runtime.TFile(paths.manifest),
		JSON.stringify({ noteId: "existing-note", path: test.note.path }),
	);
	const event: Core.LedgerEvent = {
		type: "add-version",
		eid: "first",
		ts: 1,
		block: "gone",
		hash: "b3:" + "a".repeat(64),
	};
	test.vault.add(new runtime.TFile(paths.ledger), JSON.stringify(event) + "\n");
	await test.plugin.onload();
	await flush();
	assert.deepEqual(runtime.observations.notices, ["Mica history: 1 missing block still has saved history."]);
	await requestRepair(test);
	assert.deepEqual(runtime.observations.notices, [
		"Mica history: 1 missing block still has saved history.",
		"Mica repair: 1 missing block still has saved history; 1 block without recorded history.",
	]);
	assert.deepEqual(test.vault.writes, [], "reports must preserve the orphaned history");
	await unload(test);
});

await check("hot enable initializes once and refreshes already-open views", async () => {
	const hot = fixture(true);
	await hot.plugin.onload();
	await flush();
	assertActive(hot);
	assert.ok(await hot.plugin.engine.historyStore(hot.note as unknown as ObsidianFile));
	assert.deepEqual(hot.vault.writes, []);
	await unload(hot);
});

await check("a legacy null custom button list is normalized before Settings indexing and edits", async () => {
	const test = fixture(true);
	const { plugin } = test;
	plugin.loadDataHook = async () => ({ reconcileOnLoad: false, customTools: null });
	plugin.onload();
	await flush();
	assertActive(test);
	assert.deepEqual(plugin.readAcceptedSetting("customTools"), []);
	await plugin.saveSettings((draft) => {
		draft.customTools.push({ id: "stamp", name: "Stamp", icon: "stamp", surface: "both", template: "{date}" });
	});
	assert.equal(lastSettingsWrite(test).customTools[0]?.id, "stamp");
	await unload(test);
});

function rejectFirstSettingsWrite(test: Fixture) {
	const entered = deferred();
	const released = deferred();
	test.plugin.saveDataHook = async () => {
		test.plugin.saveDataHook = async () => undefined;
		entered.resolve();
		await released.promise;
		throw new Error("Rejected settings write");
	};
	return { entered: entered.promise, release: released.resolve };
}

function lastSettingsWrite(test: Fixture): Fixture["plugin"]["settings"] {
	return test.plugin.saves.at(-1) as Fixture["plugin"]["settings"];
}

await check("a rejected Paper save stays out of Density's accepted write", async () => {
	const test = fixture(true);
	const { plugin } = test;
	plugin.loadDataHook = async () => ({ reconcileOnLoad: false, unrelatedData: ["keep"] });
	plugin.onload();
	await flush();
	assertActive(test);
	const initial = structuredClone(plugin.settings);
	const gate = rejectFirstSettingsWrite(test);
	plugin.settings.theme = "paper";
	const failure = assert.rejects(plugin.saveSettings(), /Rejected settings write/);
	await bounded(gate.entered, "Paper save");
	plugin.settings.density = "compact";
	const saved = plugin.saveSettings();
	gate.release();
	await bounded(Promise.all([failure, saved]), "independent settings edits");
	assert.deepEqual(lastSettingsWrite(test), { ...initial, density: "compact" });
	assert.equal(plugin.settings.theme, initial.theme);
	assert.equal(plugin.settings.density, "compact");
	await unload(test);
});

for (const next of ["mica-data", "later-history"]) {
	await check(`a slow first storage preflight cannot overtake a subsequent Apply for ${next}`, async () => {
		const test = fixture(true);
		const { plugin, vault } = test;
		plugin.onload();
		await flush();
		assertActive(test);
		const entered = deferred();
		const release = deferred();
		vault.readHook = async (file) => {
			if (file.path !== "mica.json") return;
			vault.readHook = async () => undefined;
			entered.resolve();
			await release.promise;
		};
		const before = plugin.saves.length;
		const first = plugin.changeStorageFolder("earlier-history");
		await bounded(entered.promise, "first Apply is reading the locator");
		const second = plugin.changeStorageFolder(next);
		try {
			await flush();
		} finally {
			release.resolve();
		}
		await bounded(Promise.all([first, second]), "both storage preflights");
		const expected = next === "mica-data" ? null : next;
		assert.deepEqual(
			plugin.saves.slice(before).map((value) => (value as typeof plugin.settings).pendingStorageFolder),
			["earlier-history", expected],
		);
		assert.equal(plugin.settings.pendingStorageFolder, expected);
		assert.deepEqual(vault.writes, [], "Apply must never move history before a restart");
		await unload(test);
	});
}

await check("a repeated folder request performs its own durable write after the first fails", async () => {
	const test = fixture(true);
	test.plugin.onload();
	await flush();
	const gate = rejectFirstSettingsWrite(test);
	const failure = assert.rejects(test.plugin.changeStorageFolder("new-history"), /Rejected settings write/);
	await bounded(gate.entered, "first folder request");
	const retry = test.plugin.changeStorageFolder("new-history");
	await flush();
	gate.release();
	await bounded(Promise.all([failure, retry]), "folder retry");
	assert.equal(lastSettingsWrite(test).pendingStorageFolder, "new-history");
	assert.equal(test.plugin.settings.pendingStorageFolder, "new-history");
	assert.deepEqual(test.vault.writes, [], "the preference must not move the store before a restart");
	await unload(test);
});

for (const race of ["destination appeared", "locator changed", "unchanged"] as const) {
	await check(`queued storage Apply revalidates immediately before saving: ${race}`, async () => {
		const test = fixture(true);
		const { plugin, vault } = test;
		plugin.onload();
		await flush();
		assertActive(test);

		const entered = deferred();
		const release = deferred();
		plugin.saveDataHook = async () => {
			plugin.saveDataHook = async () => undefined;
			entered.resolve();
			await release.promise;
		};
		const before = plugin.saves.length;
		plugin.settings.density = "compact";
		const queued = plugin.saveSettings();
		await bounded(entered.promise, "the unrelated write reaches host persistence");
		const change = plugin.changeStorageFolder("new-history");
		const result =
			race === "unchanged"
				? change
				: assert.rejects(
						change,
						race === "destination appeared" ? /destination already exists/ : /location changed/,
					);
		try {
			await flush();
			assert.equal(
				plugin.settings.pendingStorageFolder,
				"new-history",
				"Apply is queued after its first preflight",
			);
			assert.equal(
				plugin.saves.length,
				before + 1,
				"Apply must not reach the host while the preceding write is held",
			);
			if (race === "destination appeared") {
				vault.add(new runtime.TFolder("new-history"));
				vault.add(new runtime.TFile("new-history/keep.md"), "leave this folder alone");
			} else if (race === "locator changed") {
				writeFixtureLocation(test, { folder: "later-root" });
			}
		} finally {
			release.resolve();
		}
		await bounded(Promise.all([queued, result]), "queued folder decision");
		const expected = race === "unchanged" ? "new-history" : null;
		assert.equal(lastSettingsWrite(test).pendingStorageFolder, expected);
		assert.equal(plugin.settings.pendingStorageFolder, expected);
		assert.equal(lastSettingsWrite(test).density, "compact");
		assert.equal(plugin.saves.length, before + (race === "unchanged" ? 2 : 1));
		assert.equal(
			runtime.observations.notices.some((notice) => notice.startsWith("Mica: folder change saved.")),
			race === "unchanged",
		);
		assert.deepEqual(vault.writes, [], "Apply must not move history or overwrite another folder");
		if (race === "destination appeared") {
			assert.equal(fileAt(test, "new-history/keep.md").text, "leave this folder alone");
		}
		await unload(test);
	});
}

await check("a later fold in the same block does not persist a rejected fold", async () => {
	const test = fixture(true);
	test.plugin.onload();
	await flush();
	const gate = rejectFirstSettingsWrite(test);
	const ui = runtime.getBlockUi(test.plugin, "deck");
	ui.folded.add("n:1");
	ui.persistFolds!();
	await bounded(gate.entered, "first fold");
	ui.folded.add("n:2");
	ui.persistFolds!();
	gate.release();
	await flush();
	assert.deepEqual(lastSettingsWrite(test).foldState, { deck: ["n:2"] });
	// Session folds remain visible. Their next independent edit must still
	// describe only that edit, not smuggle the previous failed one to disk.
	ui.folded.add("n:3");
	ui.persistFolds!();
	await flush();
	assert.deepEqual(lastSettingsWrite(test).foldState, { deck: ["n:2", "n:3"] });
	await unload(test);
});

await check("replaying a fold after a failed eviction still respects the persistence cap", async () => {
	const test = fixture(true);
	const initial = Object.fromEntries(Array.from({ length: 256 }, (_, n) => ["deck-" + n, ["n:0"]]));
	test.plugin.loadDataHook = async () => ({ reconcileOnLoad: false, foldState: initial });
	test.plugin.onload();
	await flush();
	const gate = rejectFirstSettingsWrite(test);
	const ui = runtime.getBlockUi(test.plugin, "new-deck");
	ui.folded.add("n:1");
	ui.persistFolds!();
	await bounded(gate.entered, "first fold with eviction");
	ui.folded.add("n:2");
	ui.persistFolds!();
	gate.release();
	await flush();
	const accepted = lastSettingsWrite(test).foldState;
	assert.equal(Object.keys(accepted).length, 256);
	assert.equal(accepted["deck-0"], undefined);
	assert.deepEqual(accepted["new-deck"], ["n:2"]);
	await unload(test);
});

await check("toolbar defaults and re-enabled packs replay individual membership exactly once", async () => {
	const test = fixture(true);
	const { plugin } = test;
	plugin.loadDataHook = async () => ({ reconcileOnLoad: false, enabledIconPacks: ["tabler"] });
	plugin.onload();
	await flush();
	let gate = rejectFirstSettingsWrite(test);
	runtime.rememberDefault("heading", "h2");
	await bounded(gate.entered, "first toolbar default");
	runtime.rememberDefault("list", "ordered");
	gate.release();
	await flush();
	assert.deepEqual(lastSettingsWrite(test).toolbarDefaults, { list: "ordered" });
	gate = rejectFirstSettingsWrite(test);
	plugin.settings.enabledIconPacks = [];
	const failure = assert.rejects(plugin.saveSettings(), /Rejected settings write/);
	await bounded(gate.entered, "first icon-pack write");
	plugin.settings.enabledIconPacks = ["tabler"];
	const enabled = plugin.saveSettings();
	gate.release();
	await bounded(Promise.all([enabled, failure]), "icon-pack re-enable");
	assert.deepEqual(lastSettingsWrite(test).enabledIconPacks, ["tabler"]);
	assert.deepEqual(plugin.settings.enabledIconPacks, ["tabler"]);
	await unload(test);
});

await check("toolbar insertion intent does not copy a rejected optimistic separator", async () => {
	const test = fixture(true);
	const { plugin } = test;
	plugin.onload();
	await flush();
	const initial = [...plugin.settings.toolbarLayout];
	const gate = rejectFirstSettingsWrite(test);
	const add = () =>
		plugin.saveSettings((draft) => {
			draft.toolbarLayout.push("|");
		});
	const failure = assert.rejects(add(), /Rejected settings write/);
	await bounded(gate.entered, "first separator");
	const accepted = add();
	gate.release();
	await bounded(Promise.all([failure, accepted]), "second separator");
	assert.deepEqual(lastSettingsWrite(test).toolbarLayout, [...initial, "|"]);
	assert.deepEqual(plugin.settings.toolbarLayout, [...initial, "|"]);
	await unload(test);
});

await check("a replacement plugin waits for old settings to settle and rejects disposed writers", async () => {
	const test = fixture(true);
	const { plugin } = test;
	plugin.onload();
	await flush();
	const gate = rejectFirstSettingsWrite(test);
	const initial = structuredClone(plugin.settings);
	plugin.settings.theme = "paper";
	const failure = assert.rejects(plugin.saveSettings(), /Rejected settings write/);
	await bounded(gate.entered, "old pending save");
	plugin.settings.density = "compact";
	const accepted = plugin.saveSettings();
	await unload(test);
	let ranLate = false;
	await assert.rejects(
		plugin.saveSettings(() => {
			ranLate = true;
		}),
		/settings are no longer active/,
	);
	assert.equal(ranLate, false);
	const replacement = { ...test, plugin: new runtime.MicaPlugin(plugin.app) };
	let read = false;
	replacement.plugin.loadDataHook = async () => {
		read = true;
		return structuredClone(lastSettingsWrite(test));
	};
	replacement.plugin.onload();
	try {
		await flush();
		assert.equal(read, false, "replacement must not read while old writes are pending");
		assert.equal(replacement.plugin.engine, undefined);
	} finally {
		gate.release();
	}
	await bounded(Promise.all([failure, accepted]), "old instance drain");
	await flush();
	assert.ok(replacement.plugin.engine);
	assert.equal(replacement.plugin.settings.theme, initial.theme);
	assert.equal(replacement.plugin.settings.density, "compact");
	await unload(replacement);
});

await check("background snapshots retain only outstanding debounce handles", async () => {
	const test = fixture(true);
	const notes = Array.from({ length: 64 }, (_, i) => {
		const note = new runtime.TFile(`Note ${i}.md`);
		test.vault.add(note, "Plain note without a versioned block.\n");
		return note as unknown as ObsidianFile;
	});
	await test.plugin.onload();
	await flush();
	const engine = test.plugin.engine;
	test.vault.reads.length = 0;
	for (const file of notes) {
		engine.handleModify(file);
		engine.handleModify(file);
	}
	assert.equal(runtime.pendingDebounces.size, notes.length, "bursts coalesce separately by note");
	for (const fire of [...runtime.pendingDebounces.values()]) fire();
	await engine.settled();
	for (const file of notes) assert.ok(test.vault.reads.includes(file.path));
	assert.deepEqual(test.vault.writes, []);
	engine.resetDebouncers();
	assert.equal(
		runtime.observations.events.filter((event) => event === "cancel-debounce").length,
		0,
		"settings changes must not revisit a vault's worth of spent timers",
	);

	const file = notes[0];
	test.vault.reads.length = 0;
	engine.handleModify(file);
	const [stale] = runtime.pendingDebounces.values();
	engine.forgetFile(file.path);
	engine.handleModify(file);
	stale();
	await engine.settled();
	assert.deepEqual(test.vault.reads, [], "a stale timer cannot start work for its replacement");
	assert.equal(runtime.pendingDebounces.size, 1);
	await unload(test);
	assert.equal(runtime.pendingDebounces.size, 0, "unload still cancels the replacement");
});

await check("a tabbed image deck versions content but not scaffolding, reordering or renaming", async () => {
	const test = fixture(true);
	const file = test.note as unknown as ObsidianFile;
	const tabs = Array.from({ length: 14 }, (_, i) => `tab: Panel ${i}\n`);
	const deck = tabs.map((tab, i) => tab + `![[Sample-${i}.png]]\n` + (i < 10 ? `\n![[Sample-${i + 14}.png]]\n` : ""));
	const setBody = (body: string) =>
		test.vault.process(test.note, () =>
			runtime.setNoteId("```mica id=deck\n" + body + "```\n", null, "existing-note"),
		);
	await setBody(tabs.join(""));
	await test.plugin.onload();
	await flush();
	const engine = test.plugin.engine;
	assert.equal((await engine.snapshot(file)).versionsCreated, 0);
	const original = deck.join("");
	await setBody(original);
	assert.deepEqual((await engine.snapshot(file)).blockIds, ["deck"]);
	const reordered = deck.reverse().join("").replace("Panel 13", "🐉");
	await setBody(reordered);
	assert.equal((await engine.snapshot(file)).versionsCreated, 0);
	const changed = reordered.replace("Sample-23.png", "Edited.png");
	await setBody(changed);
	assert.equal((await engine.snapshot(file)).versionsCreated, 1);
	const { versions } = (await engine.freshState(file)).deck;
	assert.equal(versions.length, 2);
	assert.equal(versions[1].parentVersionId, versions[0].versionId);
	assert.deepEqual(
		versions.map(({ hash }) => fileAt(test, runtime.objectPaths(hash).plain).text),
		[original, changed],
	);
	assert.equal((await engine.snapshotBlock(file, "deck")).versionsCreated, 0, "a forced identical save is a no-op");
	await setBody(tabs.join(""));
	assert.equal((await engine.snapshot(file)).versionsCreated, 1, "clearing existing content is a real change");
	await unload(test);
});

await check("a manual first snapshot still accepts an empty tab scaffold", async () => {
	const test = fixture(true);
	const file = test.note as unknown as ObsidianFile;
	await test.vault.process(test.note, () =>
		runtime.setNoteId("```mica id=deck\ntab: A\ntab: B\n```\n", null, "existing-note"),
	);
	await test.plugin.onload();
	await flush();
	assert.deepEqual((await test.plugin.engine.snapshotBlock(file, "deck")).blockIds, ["deck"]);
	await unload(test);
});

for (const authority of ["mica.json", "mica-data/root.json"]) {
	for (const change of ["identity", "mtime", "size", "path"] as const) {
		await check(`${authority} ${change} change still rejects history after successful startup`, async () => {
			const test = fixture(true);
			await test.plugin.onload();
			await flush();
			assert.ok(await test.plugin.engine.historyStore(test.note as unknown as ObsidianFile));
			const file = fileAt(test, authority);
			if (change === "identity") {
				const replacement = new runtime.TFile(authority);
				replacement.text = file.text;
				replacement.stat = { ...file.stat };
				replacement.vault = test.vault;
				test.vault.entries.set(authority, replacement);
			} else if (change === "mtime") file.stat.mtime += 1;
			else if (change === "size") file.stat.size += 1;
			else file.path += ".moved";
			await assert.rejects(
				test.plugin.engine.historyStore(test.note as unknown as ObsidianFile),
				/storage authority changed after validation/,
			);
			assert.deepEqual(test.vault.writes, []);
			await unload(test);
		});
	}
}

await check("unload before layout readiness prevents delayed startup", async () => {
	const test = fixture();
	await test.plugin.onload();
	await unload(test);
	test.ready();
	await flush();
	assertInactive(test);
	assert.deepEqual(test.vault.reads, []);
	assert.deepEqual(test.vault.writes, []);
	assert.deepEqual(test.plugin.saves, []);
});

await check("unload during loadData prevents delayed startup", async () => {
	const test = fixture(true);
	const entered = deferred();
	const release = deferred();
	test.plugin.loadDataHook = async () => {
		entered.resolve();
		await release.promise;
		return { reconcileOnLoad: false };
	};
	await test.plugin.onload();
	await bounded(entered.promise, "settings read");
	await unload(test);
	release.resolve();
	await flush();
	assertInactive(test);
	assert.deepEqual(test.vault.reads, []);
	assert.deepEqual(test.vault.writes, []);
	assert.deepEqual(test.plugin.saves, []);
});

for (const authority of ["mica.json", "mica-data/root.json"]) {
	await check(`unload during ${authority} read prevents lifecycle registration`, async () => {
		const test = fixture(true);
		const entered = deferred();
		const release = deferred();
		test.vault.readHook = async (file) => {
			if (file.path === authority) {
				entered.resolve();
				await release.promise;
			}
		};
		await test.plugin.onload();
		await bounded(entered.promise, authority);
		await unload(test);
		release.resolve();
		await flush();
		assertInactive(test);
		assert.deepEqual(test.vault.writes, []);
		assert.deepEqual(test.plugin.saves, []);
	});
}

await check("unload while normalized settings save drains prevents partial registration", async () => {
	const test = fixture(true);
	const entered = deferred();
	const release = deferred();
	test.plugin.loadDataHook = async () => ({ reconcileOnLoad: false, hiddenSectionActions: ["obsolete-action"] });
	test.plugin.saveDataHook = async () => {
		entered.resolve();
		await release.promise;
	};
	await test.plugin.onload();
	await bounded(entered.promise, "normalized settings save");
	assert.equal(test.vault.listeners.size, 0, "lifecycle ownership must wait for the last startup await");
	await unload(test);
	release.resolve();
	await flush();
	assertInactive(test);
	assert.deepEqual(test.vault.writes, []);
	assert.equal(test.plugin.saves.length, 1);
});

await check("unload inside pending relocation publication preserves the old route", async () => {
	const test = fixture(true);
	const entered = deferred();
	const release = deferred();
	const original = fileAt(test, "mica.json").text;
	test.plugin.loadDataHook = async () => ({ reconcileOnLoad: false, pendingStorageFolder: "archive/history" });
	test.vault.processHook = async (file) => {
		if (file.path === "mica.json") {
			entered.resolve();
			await release.promise;
		}
	};
	await test.plugin.onload();
	await bounded(entered.promise, "pending relocation publication");
	await unload(test);
	release.resolve();
	await flush();
	assertInactive(test);
	assert.equal(fileAt(test, "mica.json").text, original);
	assert.deepEqual(test.vault.writes, [], "publication callback must recheck cancellation before its first write");
	assert.deepEqual(test.plugin.saves, []);
});

await check("unload inside initialization completion preserves its recoverable intent", async () => {
	const test = fixture(true);
	const entered = deferred();
	const release = deferred();
	writeFixtureLocation(test, { initializing: true });
	const original = fileAt(test, "mica.json").text;
	test.vault.processHook = async (file) => {
		if (file.path === "mica.json") {
			entered.resolve();
			await release.promise;
		}
	};
	await test.plugin.onload();
	await bounded(entered.promise, "initialization completion publication");
	await unload(test);
	release.resolve();
	await flush();
	assertInactive(test);
	assert.equal(fileAt(test, "mica.json").text, original);
	assert.deepEqual(
		test.vault.writes,
		[],
		"initialization publication must recheck cancellation inside Vault.process",
	);
	assert.deepEqual(test.plugin.saves, []);
});

await check("unload after initialization directory creation prevents marker publication", async () => {
	const test = fixture(true);
	const entered = deferred();
	const release = deferred();
	writeFixtureLocation(test, { initializing: true });
	test.vault.entries.delete("mica-data/root.json");
	test.vault.entries.delete("mica-data");
	test.vault.readHook = async (file) => {
		if (file.path === "mica.json" && test.vault.entries.has("mica-data")) {
			entered.resolve();
			await release.promise;
		}
	};
	await test.plugin.onload();
	await bounded(entered.promise, "initialization marker preflight");
	assert.deepEqual(test.vault.writes, ["mkdir:mica-data"]);
	await unload(test);
	release.resolve();
	await flush();
	assertInactive(test);
	assert.deepEqual(
		test.vault.writes,
		["mkdir:mica-data"],
		"cancelled startup must leave an empty recoverable directory",
	);
	assert.equal(test.vault.entries.has("mica-data/root.json"), false);
	assert.equal((JSON.parse(fileAt(test, "mica.json").text) as { initializing: boolean }).initializing, true);
});

for (const phase of ["before-create", "after-create"] as const) {
	await check(`rapid reload recovers an initializing store with the old marker ${phase} suspended`, async () => {
		const test = fixture(true);
		const entered = deferred();
		const release = deferred();
		writeFixtureLocation(test, { initializing: true });
		test.vault.entries.delete("mica-data/root.json");
		const folder = test.vault.entries.get("mica-data");
		assert.ok(folder instanceof runtime.TFolder);
		folder.children = [];
		let first = true;
		const suspend = async (filePath: string): Promise<void> => {
			if (filePath === "mica-data/root.json" && first) {
				first = false;
				entered.resolve();
				await release.promise;
			}
		};
		if (phase === "before-create") test.vault.createHook = suspend;
		else test.vault.afterCreateHook = suspend;
		await test.plugin.onload();
		await bounded(entered.promise, `marker ${phase}`);
		await unload(test);
		const next = { ...test, plugin: new runtime.MicaPlugin(test.plugin.app) };
		await next.plugin.onload();
		await flush();
		assertActive(next);
		const published = fileAt(test, "mica.json").text;
		release.resolve();
		await flush();
		assert.equal(test.plugin.engine, undefined, "the old initializer must stay cancelled after its write settles");
		assert.equal(
			fileAt(test, "mica.json").text,
			published,
			"the old initializer must not republish a completed route",
		);
		assert.equal(test.vault.writes.filter((effect) => effect === "create:mica-data/root.json").length, 1);
		assert.equal(test.vault.writes.filter((effect) => effect === "process:mica.json").length, 1);
		assert.ok(await next.plugin.engine.historyStore(next.note as unknown as ObsidianFile));
		assert.deepEqual(runtime.observations.notices, []);
		await unload(next);
	});
}

await check("rapid reload completes a moved store while the old rename promise is draining", async () => {
	const test = fixture(true);
	const entered = deferred();
	const release = deferred();
	writeFixtureLocation(test, { folder: "archived-history", previousFolder: "mica-data" });
	const marker = fileAt(test, "mica-data/root.json").text;
	test.vault.afterRenameHook = async () => {
		entered.resolve();
		await release.promise;
	};
	await test.plugin.onload();
	await bounded(entered.promise, "moved store rename");
	await unload(test);
	const next = { ...test, plugin: new runtime.MicaPlugin(test.plugin.app) };
	await next.plugin.onload();
	await flush();
	assertActive(next);
	const published = fileAt(test, "mica.json").text;
	release.resolve();
	await flush();
	assert.equal(test.plugin.engine, undefined);
	assert.equal(fileAt(test, "mica.json").text, published);
	assert.equal(fileAt(test, "archived-history/root.json").text, marker);
	assert.equal(test.vault.writes.filter((effect) => effect.startsWith("rename:")).length, 1);
	assert.equal(test.vault.writes.filter((effect) => effect === "process:mica.json").length, 1);
	assert.equal(
		(await next.plugin.engine.historyStore(next.note as unknown as ObsidianFile))?.root.paths.root,
		"archived-history",
	);
	assert.deepEqual(runtime.observations.notices, []);
	await unload(next);
});

await check("a genuine startup failure reports once and cleans up instead of escaping the callback", async () => {
	const test = fixture(true);
	test.vault.readHook = async () => {
		throw new Error("fixture storage read failed");
	};
	const original = console.error;
	const errors: unknown[][] = [];
	console.error = (...args: unknown[]): void => {
		errors.push(args);
	};
	try {
		await test.plugin.onload();
		await flush();
	} finally {
		console.error = original;
	}
	assert.deepEqual(runtime.observations.notices, ["fixture storage read failed"]);
	assert.equal(errors.length, 1);
	assert.equal(test.plugin.engine, undefined);
	assert.equal(test.plugin.api, undefined);
	assert.equal(test.vault.listeners.size, 0);
	assert.deepEqual(test.vault.writes, []);
	assert.deepEqual(test.plugin.commands, []);
});

await check("same-instance reload ignores the old settings read when it settles last", async () => {
	const test = fixture(true);
	const entered = deferred();
	const release = deferred();
	let first = true;
	test.plugin.loadDataHook = async () => {
		if (first) {
			first = false;
			entered.resolve();
			await release.promise;
			return { reconcileOnLoad: false, theme: "ocean" };
		}
		return { reconcileOnLoad: false, theme: "forest" };
	};
	await test.plugin.onload();
	await bounded(entered.promise, "old settings read");
	await unload(test);
	await test.plugin.onload();
	await flush();
	assertActive(test);
	assert.equal(test.plugin.settings.theme, "forest");
	release.resolve();
	await flush();
	assert.equal(test.plugin.settings.theme, "forest", "the stale load must not overwrite the newest settings");
	assert.equal(runtime.observations.events.filter((event) => event === "register-bridge").length, 1);
	assert.ok(await test.plugin.engine.historyStore(test.note as unknown as ObsidianFile));
	await unload(test);
});

await check("a new initializer recovers the exact marker when two creates were already admitted", async () => {
	const test = fixture(true);
	const firstEntered = deferred();
	const secondEntered = deferred();
	const releaseFirst = deferred();
	const releaseSecond = deferred();
	writeFixtureLocation(test, { initializing: true });
	test.vault.entries.delete("mica-data/root.json");
	const folder = test.vault.entries.get("mica-data");
	assert.ok(folder instanceof runtime.TFolder);
	folder.children = [];
	let calls = 0;
	test.vault.createHook = async (filePath) => {
		if (filePath !== "mica-data/root.json") return;
		calls += 1;
		if (calls === 1) {
			firstEntered.resolve();
			await releaseFirst.promise;
		} else {
			secondEntered.resolve();
			await releaseSecond.promise;
		}
	};
	await test.plugin.onload();
	await bounded(firstEntered.promise, "first admitted marker create");
	await unload(test);
	const next = { ...test, plugin: new runtime.MicaPlugin(test.plugin.app) };
	await next.plugin.onload();
	await bounded(secondEntered.promise, "second admitted marker create");
	releaseFirst.resolve();
	await flush();
	assert.equal(test.plugin.engine, undefined);
	releaseSecond.resolve();
	await flush();
	assertActive(next);
	assert.equal(test.vault.writes.filter((effect) => effect === "create:mica-data/root.json").length, 1);
	assert.equal(test.vault.writes.filter((effect) => effect === "process:mica.json").length, 1);
	assert.ok(await next.plugin.engine.historyStore(next.note as unknown as ObsidianFile));
	await unload(next);
});

console.log(`startup-lifecycle: ${passed} scenarios passed`);
