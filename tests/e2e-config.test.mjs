import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
// Frozen launcher-maintainer evidence, not a claim that the app was downloaded
// or that a browser profile ran. Update deliberately if the minimum changes.
const compatibility = JSON.parse(
	await readFile(new URL("./fixtures/obsidian-1.13.4-compatibility.json", import.meta.url), "utf8"),
);
const versionOrder = new Intl.Collator("en", { numeric: true });

function profileConfig(profile) {
	const env = { ...process.env };
	if (profile === undefined) delete env.MICA_E2E_PROFILE;
	else env.MICA_E2E_PROFILE = profile;
	return spawnSync(
		process.execPath,
		[
			"--import",
			"tsx",
			"--input-type=module",
			"--eval",
			'const {config} = await import("./wdio.conf.mts"); console.log(JSON.stringify({capabilities:config.capabilities, specs:config.specs}));',
		],
		{ cwd: new URL("..", import.meta.url), env, encoding: "utf8" },
	);
}

for (const profile of ["minimum", "pinned"]) {
	test(`${profile} retains an optional, exact install-floor pair`, () => {
		const result = profileConfig(profile);
		assert.equal(result.status, 0, result.stderr);
		const {
			capabilities: [capability],
			specs,
		} = JSON.parse(result.stdout);
		assert.deepEqual(specs, ["./tests/e2e/specs/**/*.e2e.ts"]);
		assert.equal(
			compatibility.version,
			manifest.minAppVersion,
			"a minimum change needs a reviewed compatibility snapshot",
		);
		assert.equal(
			capability.browserVersion,
			manifest.minAppVersion,
			"an optional pinned profile must still use the exact older app",
		);
		assert.equal(compatibility.isBeta, false);
		const options = capability["wdio:obsidianOptions"];
		assert.equal(
			options.installerVersion,
			profile === "minimum" ? compatibility.minInstallerVersion : "1.6.5",
			"the optional probes retain the oldest compatible installer and the established 1.6.5 pin",
		);
		assert.ok(
			versionOrder.compare(options.installerVersion, compatibility.minInstallerVersion) >= 0 &&
				versionOrder.compare(options.installerVersion, compatibility.maxInstallerVersion) <= 0,
			"the selected installer must be in the launcher-maintainer compatibility range",
		);
		assert.deepEqual(options.plugins, ["."]);
		assert.equal(options.vault, "tests/e2e/vault");
		assert.equal(options.emulateMobile, undefined);
	});
}

for (const profile of [undefined, "desktop-latest", "mobile", "mobile-replay"]) {
	test(`${profile ?? "default"} uses the current stable app and installer`, async () => {
		const result = profileConfig(profile);
		assert.equal(result.status, 0, result.stderr);
		const {
			capabilities: [capability],
			specs,
		} = JSON.parse(result.stdout);
		const emulated = profile === "mobile" || profile === "mobile-replay";
		assert.equal(capability.browserVersion, "latest");
		const options = capability["wdio:obsidianOptions"];
		assert.equal(options.installerVersion, "latest");
		assert.deepEqual(options.plugins, ["."]);
		assert.equal(options.vault, "tests/e2e/vault");
		assert.equal(options.emulateMobile, emulated ? true : undefined);
		assert.deepEqual(
			capability["goog:chromeOptions"]?.mobileEmulation?.deviceMetrics,
			emulated ? { width: 390, height: 844, pixelRatio: 3 } : undefined,
		);
		if (profile !== "mobile") {
			assert.deepEqual(specs, ["./tests/e2e/specs/**/*.e2e.ts"]);
			return;
		}
		const directory = new URL("./e2e/mobile/", import.meta.url);
		const actual = (await readdir(directory)).filter((file) => file.endsWith(".e2e.ts")).sort();
		assert.deepEqual(actual, ["10-navigation.e2e.ts", "20-editing.e2e.ts", "30-settings.e2e.ts"]);
		assert.deepEqual(
			specs,
			actual.map((file) => "./tests/e2e/mobile/" + file),
		);
		for (const file of actual) assert.ok((await stat(new URL(file, directory))).size > 0);
	});
}

test("unknown profiles fail instead of selecting a convenient fallback", () => {
	const result = profileConfig("current-instead-of-minimum");
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /unknown MICA_E2E_PROFILE/);
});
