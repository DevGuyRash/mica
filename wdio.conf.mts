import * as path from "node:path";

const PROFILES = ["default", "desktop-latest", "mobile", "mobile-replay", "minimum", "pinned"] as const;
const DESKTOP_SPECS = "./tests/e2e/specs/**/*.e2e.ts";
const TOUCH_SPECS = [
	"./tests/e2e/mobile/10-navigation.e2e.ts",
	"./tests/e2e/mobile/20-editing.e2e.ts",
	"./tests/e2e/mobile/30-settings.e2e.ts",
];
type E2eProfile = (typeof PROFILES)[number];

// These older install-floor probes are optional. See RELEASING.md.
const MINIMUM_APP_VERSION = "1.13.4";
const MINIMUM_INSTALLER_VERSION = "1.5.8";
const PINNED_INSTALLER_VERSION = "1.6.5";

const requestedProfile = process.env.MICA_E2E_PROFILE ?? "default";
const profile = PROFILES.find((candidate) => candidate === requestedProfile);
if (!profile) {
	throw new Error(`unknown MICA_E2E_PROFILE=${requestedProfile}; expected ${PROFILES.join(", ")}`);
}

function capabilityFor(selected: E2eProfile): WebdriverIO.Capabilities {
	const older = selected === "minimum" || selected === "pinned";
	const mobile = selected === "mobile" || selected === "mobile-replay";
	const installer =
		selected === "minimum"
			? MINIMUM_INSTALLER_VERSION
			: selected === "pinned"
				? PINNED_INSTALLER_VERSION
				: "latest";
	return {
		browserName: "obsidian",
		browserVersion: older ? MINIMUM_APP_VERSION : "latest",
		"wdio:obsidianOptions": {
			...(mobile ? { emulateMobile: true } : {}),
			installerVersion: installer,
			plugins: ["."],
			vault: "tests/e2e/vault",
		},
		...(mobile
			? {
					"goog:chromeOptions": {
						mobileEmulation: {
							deviceMetrics: { width: 390, height: 844, pixelRatio: 3 },
						},
					},
				}
			: {}),
	};
}

/**
 * E2E harness: wdio-obsidian-service downloads a sandboxed Obsidian, installs
 * the built plugin (manifest.json + main.js + styles.css from the repo root),
 * and opens a throwaway copy of tests/e2e/vault. The default desktop inventory
 * remains intact. Mobile qualification has its own real-touch cases; optionally
 * replay the desktop inventory on the same emulated host for diagnosis.
 */
export const config: WebdriverIO.Config = {
	runner: "local",
	framework: "mocha",
	specs: profile === "mobile" ? TOUCH_SPECS : [DESKTOP_SPECS],
	maxInstances: 1,
	capabilities: [capabilityFor(profile)],
	services: ["obsidian"],
	reporters: ["obsidian"],
	cacheDir: path.resolve(".obsidian-cache"),
	waitforTimeout: 10_000,
	mochaOpts: {
		ui: "bdd",
		timeout: 120_000,
	},
	logLevel: "warn",
};
