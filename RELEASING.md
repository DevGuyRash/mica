# Releasing Mica

This guide separates automated GitHub publication from official Community review and desktop and touch-emulation qualification. Record actual results for each stage; success at one does not establish the others.

## Update delivery

Pushes to `review` and `main` run validation and scanner-rule preflight under the shared [release contract](docs/RELEASE-CONTRACT.md). Only `main` can publish. A new version must exceed every stable published version. An existing stable version skips publication only when all three asset hashes match. Changed bytes under the same version, an ambiguous draft, or a prerelease with the same tag require investigation, never replacement. See [releaseNeeded](scripts/release.mjs). Manual dispatch remains available for retries and explicit dry runs.

Viewgram is the canonical release bundle; this repository carries an identical
hash-checked snapshot pinned to a full Viewgram commit. `pnpm run test:release`
tests the protocol, and `pnpm run release:parity` checks local/upstream drift.
`pnpm run release:validate` is the hosted publication gate: production audits,
build, aggregate checks, Obsidian preflight, protocol tests, stress corpus,
Rust format/Clippy/CLI build, asset checks and WASM smoke checks.

`pnpm run release:qualify` also runs current-stable desktop and mobile emulation. `pnpm run release:advisory` is an optional earlier-version compatibility probe, not a release gate.
Existing-vault storage cutover and official Community review remain separately recorded acceptance evidence. They are not implied by a GitHub upload and do not require a manual evidence entry on every source push. Do not skip unavailable checks and then claim they passed. Never copy owner credentials into hosted jobs to obtain an unavailable app download.

Only the initial Community directory submission is needed. The directory
periodically detects and reviews each matching GitHub Release. Publication
must not be reported as official acceptance until that actual review completes.
Existing releases, including 0.2.2, are preserved. Installed community plugins
do not update automatically: users select **Settings → Community plugins →
Check for updates**, then **Update** or **Update all**.

## Storage format 1 cutover

Since 0.3.0, the plugin and CLI use one visible vault-relative store, defaulting to
`mica-data/`. The fixed vault-root `mica.json` is the routing authority shared
by both hosts, including plain directories without Obsidian or Git.
`--store-dir` must agree with an existing locator. Treat this as a coordinated
storage-format change: every participating client must understand the locator,
marker, note bindings and shared object addresses before it writes. Old
note-local sidecars are not an automatic import or fallback path. The release
must not claim existing-vault cutover until an independent backup, writer quiescence (including Sync if in use), a staged run in real Obsidian, exact object/reference verification, and history, restore and rollback checks have succeeded. Until they have, keep the original ledgers, journals, captured copies, and accepted and rejected stages. Preserve old state for rollback outside the live vault. The
one-off owner transfer is external to product code; do not add a permanent
migration framework, dual writes, or shared-object garbage collection.

Custom-folder selection uses **Settings → Mica → Storage → Apply after restart**.
Stop CLI/watch writers before restarting. Startup records a pending route and
moves the whole existing folder before admitting engine or bridge work; the
destination retains the original store UUID and all history bytes. Only a
verified destination becomes active. A pending route prevents ordinary writes
until recovery identifies one matching store; conflicting copies are preserved.
First initialization records its UUID and `initializing:true` before directory
creation, so an interrupted setup can resume only that recorded identity and
clear the intent through an exact locator guard. Existing unrelated contents
remain a conflict. This location change moves the current central store and
does not import old note-local sidecars. Record any unperformed routing,
relocation, or recovery compatibility checks as outstanding; source changes
alone establish none of those outcomes.

Qualify the new source independently of a review-fix release. Record the exact
source and separate results for the production WASM/plugin and native CLI
builds, required typecheck, local Obsidian preflight, and decoded asset/notice
review. Existing storage fixtures must use that source's generated WASM and
real store bindings; an older qualified bundle or mocked path policy is not
storage evidence. Do not run checks outside the owner's authorized scope.

Before cutover, verify plain non-Git roots and explicit vault selection,
default and custom nested folders, and conflicting `--store-dir` rejection.
Exercise initialization recovery, whole-folder relocation with unchanged UUID
and history bytes, and refusal of unmarked existing folders or competing
default storage. Verify plugin/CLI snapshot, read and restore interoperability,
gzip objects, stable history after note rename, duplicate identities, and
retained orphan records. Pending/stale routes must block publication and
rollback; bridge outcome retention and native journal recovery need their own
acceptance evidence. Keep every unrun check pending rather than treating source
review as that evidence.

## Review branch and promotion

1. Commit new work to the permanent lowercase `review` branch first. Preserve
   existing work and history. Run the product source validation and official
   scanner-rule preflight before merging.
2. Fix scanner errors. Warnings are advisory: correct defects and explain
   intentional capabilities or literal identifiers. Keep clipboard copy and
   the explicitly invoked clipboard instruction command. A disclosure is not
   a reason to remove an essential feature.
3. When Community access is available, select **Review branch**, enter the
   exact current SHA and select **Run preview scan**. Retain the actual report.
   A changed SHA invalidates the old preview. Local lint and GitHub checks are
   not official preview evidence, and no Obsidian status name is assumed.
4. Merge into `main` after source validation. Main pushes automatically validate
   and publish a new manifest version; an existing version is never replaced.
   The workflow binds the commit, version and asset hashes to verified build
   provenance. Manual preview/qualification reports are optional evidence, not
   invented prerequisites for every push.
5. After publication, inspect the actual full Community release review. The
   portal can request a release check immediately; otherwise periodic checks
   discover it. Record build, publication, review, installation and activation
   separately. Unavailable evidence remains pending.

The official [management guide](https://docs.obsidian.md/community-directory/manage-entry)
states that warnings do not block submission. The official
[FAQ](https://docs.obsidian.md/community-directory/faq) explains the scanner's
build-command selection and preview controls.

## Local preflight boundaries

`pnpm run lint:obsidian` runs the official recommended TypeScript rules, with
native DOM creation promoted to an error, the official scanner's CSS rules via
`pnpm run lint:scanner-css`, then `pnpm run lint:review-css`. The CSS config is
vendored from [obsidian-workflows v1.2.3](https://github.com/obsidianmd/obsidian-workflows/blob/8167caed39664214d82c86fdfa32e06d8d55f61d/src/lint.ts)
with its upstream Electron 39 floor for the manifest-declared install minimum. Stylelint
17.6.0 and its unsupported-browser-features plugin 8.1.1 are pinned. Preserve
upstream warning severity; do not use `--max-warnings=0` to turn disclosures
into blocking errors.

The [pinned release bundle](.github/release-bundle.json) is shared with Viewgram. The [shared contract’s warning policy](docs/RELEASE-CONTRACT.md) is not a description of Mica’s local command flags. [Mica’s validation scripts](package.json) run the direct ESLint and Stylelint checks without a zero-warning threshold. Preserve findings for review. The [hosted scanner action](.github/workflows/release.yml) is a separate check, not evidence of official Community acceptance.

The dependency-free CSS tripwires report source locations for priority
overrides, `:has()` and the previously rejected decoration longhands, ignoring
comments and quoted values. They scan the shipping root stylesheet; they are
not a full CSS parser or browser compatibility database. The preflight does not
establish reproducible builds, required release attestations or an official preview
pass. When recording a Community preview, use the exact current SHA; an old
preview cannot be reused after a source change.

Preserve these component contracts without priority overrides:

- Dock `hidden` selectors apply to original controls/groups. Responsive copies
  receive separate packing styles; do not make the two states compete.
- Existing drag body classes own `--mica-drag-cursor`. Owned controls use their
  normal cursor as its fallback; removing the class restores that fallback.
  Scope native-content cursor coverage to Mica and its portals/previews.
- Explicit user style overrides retain ordinary cascade priority. A warning
  count is not an accepted baseline; review each new component finding.
- The nested Side index uses the [custom-property equality subset of style queries](https://developer.chrome.com/docs/css-ui/style-queries), supported in Chromium since 111 and [WebKit since Safari 18](https://webkit.org/blog/15865/webkit-features-in-safari-18-0/). Stylelint reports partial implementation of the larger feature. This rule only clips uncapped wrappers; engines without it retain normal overflow and scrolling, with the older nested sticky behavior.

Review sentence-case advisories against the actual text rather than applying
capitalization suggestions to identifiers or names:

- [codeBlockEditor](src/ui/codeBlockEditor.ts) shows the literal fence language
  IDs `markdown`, `md`, and `javascript`; keep those lowercase examples.
  [lightboxSearch](src/ui/lightboxSearch.ts) likewise displays case-sensitive
  regex flag tokens. Neither example list is prose to title-case.
- [toolbarView](src/ui/toolbarView.ts) names the **Enter** key in its language
  placeholder. Preserve the key spelling. Notices in [main](src/main.ts)
  preserve the product names `obsidian-tabs` and Templater, and use the normal
  acronym casing ID/IDs. These names and tokens are intentional; unrelated
  sentence-case findings still need correction or their own reviewed reason.

## 1. Establish a release candidate

WHEN you prepare a release candidate THEN you SHALL put all source and metadata
changes on `review`. Use that candidate for source validation and any preview,
and record the merged `main` commit used for release artifacts.
A changed candidate requires fresh evidence; an unrun gate remains pending.

WHEN you choose the release version THEN you SHALL set the same version in
`package.json`, `manifest.json`, the Rust workspace package metadata, the
`mica-core` and `mica-cli` entries in `Cargo.lock`, and the corresponding
`versions.json` key. Preserve historical released mappings in `versions.json`.
Use `x.y.z` semantic versions. There is no package version lifecycle hook that
synchronizes these files; `npm version` or `pnpm version` alone is insufficient
and may create a tag before the candidate is ready.

WHEN you choose `minAppVersion` THEN you SHALL map that exact value from the
release version in `versions.json`.

WHEN you change the sidecar or ledger format THEN you SHALL document backward
compatibility and test the plugin and CLI from the same candidate against
existing stored histories before tagging.

WHEN the candidate can write `checkpoint`, `move-head`, `version-label`,
`version-visibility`, or `replace-version` events THEN you SHALL upgrade every
plugin and CLI participant in the compatibility test before the first
identity-bearing checkpoint operation or history normalization, because
pre-upgrade readers cannot interpret those events.

WHEN testing typed-ledger compatibility THEN you SHALL verify that an unknown
typed ledger event fails closed, original event lines and objects remain
readable, stale line-union inputs do not expose the unwrapped version, and the
plugin and CLI agree on version order, labels, parents, heads, visibility, and
counts.

## 2. Validate source and record native acceptance

The [workflow](.github/workflows/release.yml) uses Node 22.13.0, pnpm 11.3.0, Rust 1.97.1 with Clippy, rustfmt and the `wasm32-unknown-unknown` target, `wasm-pack` 0.15.0, and `cargo-deny` 0.20.2. Check [package.json](package.json) and [rust-toolchain.toml](rust-toolchain.toml) before changing these pins.

WHEN publishing from a main push THEN the workflow SHALL run `pnpm run release:validate` and the official scanner-rule preflight. For native qualification after installing dependencies, use `pnpm run release:qualify` or the equivalent commands below. The repository’s E2E wrapper handles the virtual display.

```sh
pnpm install --frozen-lockfile
pnpm run audit:prod
cargo deny check advisories
pnpm run build
pnpm run check
pnpm run lint:obsidian
pnpm run test:release
pnpm run test:version-stress
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo build --release -p mica-cli --locked
pnpm run check:release:assets
pnpm run smoke
pnpm run e2e:latest
pnpm run e2e:mobile
```

The aggregate `check` includes `pnpm run test:startup-lifecycle`. Build WASM
from the candidate source first. This typed integration fixture exercises the
real plugin entry point, storage routing, version engine, and WASM against a
controlled Obsidian host/UI boundary. It covers cold/hot startup, unload and
reload races, guarded recovery publication, authority changes, essential command
registration, and refreshing already-open views. It is source-level regression
evidence; it does not establish native rendering or real-device acceptance.

Stop if a required command fails. Run one full desktop suite on the current public stable Obsidian app and installer, then run the full dedicated mobile-emulation suite on the same candidate. Record the actual versions, platform, tests executed and results; neither a configured target nor an already-installed app is test evidence.

### Tested desktop version and install minimum

The desktop release gate is the current public stable Obsidian app and installer, not a Catalyst build. `pnpm run e2e` defaults to that pair, and `pnpm run e2e:latest` explicitly selects it for qualification. `pnpm run e2e:mobile` uses the same stable pair in mobile emulation, not a physical device. Verify the resolved versions against the [official changelog](https://obsidian.md/changelog/) rather than treating `latest` or a cached download as sufficient evidence.

The current Mica **0.4.x** releases declare [Obsidian **1.13.4**](https://obsidian.md/changelog/2026-07-30-desktop-v1.13.4/) as its install minimum. Older versions between that floor and the current stable release are best effort and are not the release test target. Published version mappings stay unchanged. The [declarative Settings API](https://docs.obsidian.md/plugins/guides/migrate-declarative-settings) began in 1.13.0; 1.13.4 was the first public stable app in that series. On 2026-12-17 the exact [1.13.0 release record](https://api.github.com/repos/obsidianmd/obsidian-releases/releases/tags/v1.13.0) and [indexed ASAR](https://releases.obsidian.md/release/obsidian-1.13.0.asar.gz) returned HTTP 404 anonymously. That does not establish account eligibility or runtime compatibility.

### Required touch emulation

`pnpm run e2e:mobile` runs the dedicated touch suite in a disposable vault on actual current-stable desktop Obsidian with a coarse 390×844 emulated phone viewport. The launch inventory is checked by `pnpm run test:e2e-config`. The full desktop gate stays separate and unchanged.

- [Navigation](tests/e2e/mobile/10-navigation.e2e.ts): rendering in Reading and Live Preview, 40px tab target, a scrollable tab rail without a false drag, a late duplicate behind overflow, exact tab copy through the group chooser (direct and under Menu only), child-menu teardown when its tab widget is removed, All tabs from the traveling Reading dock, traveling Navigator with visible and hidden native chrome, Navigator in dock overflow, dirty-block Revert through traveling More, bulk and individual disclosure, same-point fold and unfold, and reveal of a folded region without changing its source.
- [Editing and history](tests/e2e/mobile/20-editing.e2e.ts): true touch drag and dwell on a reachable Combine target, exact durable source after Combine and Uncombine, a real editor save, checkpoint labels and restoring an earlier checkpoint without losing its identity.
- [Settings](tests/e2e/mobile/30-settings.e2e.ts): trusted touch on native controls, dependent rows across reopen, actual persisted settings, rollback after a deliberately rejected write, and a successful retry.

Use `pnpm run e2e:mobile:replay` for the original full desktop inventory against that same emulated host. This is diagnostic, not a gate or a passing result by definition. Its mouse, keyboard, wheel and detached-window journeys can depend on desktop capabilities. Record failures and distinguish unsupported harness interactions from product defects through a representative touch reproduction. Don't exclude a genuine defect to make qualification pass.

IF the mobile-emulation profile demonstrates an actual mobile incompatibility THEN you SHALL fix it or set `isDesktopOnly` to `true`. An unrun profile remains unverified; do not claim that it passed.

### Optional physical-device smoke

A physical Android or iOS smoke test is not required for release or activation. Emulation does not exercise the native mobile app, iOS WebKit, or mobile filesystem behavior. Report any physical-device results separately; if not run, do not claim physical-device coverage.

For an optional physical smoke, use an actual Android or iOS device in a new local test vault with no Sync and no copy of a personal vault. Stage the exact three candidate files (`main.js`, `manifest.json`, `styles.css`) with their SHA-256 hashes. Use an approved local configuration-folder transfer, not an emulator or a different version. [Obsidian’s configuration-folder guide](https://obsidian.md/help/Files%2Band%2Bfolders/Configuration%2Bfolder) explains hidden-folder access on each platform. Use the native app to open an overflowing sample, navigate, save a touch edit and checkpoint, reopen, and restore the original; check the actual note afterward. Record the candidate identity, file hashes, OS/app versions, and each observed outcome. This is an isolated acceptance test, not an installation or activation in someone's existing vault.

### Optional earlier-version probes

`pnpm run e2e:minimum` tests app **1.13.4** with installer **1.5.8**, the oldest compatible installer in the [launcher-maintainer index at b3d917e](https://github.com/jesse-r-s-hines/wdio-obsidian-service/blob/b3d917e33eef09ac65c9550beee8b6f8a85ba6bc/obsidian-versions.json). `pnpm run e2e:pinned` retains app **1.13.4** with the previous **1.6.5** installer pin. Those two profiles are optional; a pass on one app/installer pair is not evidence for another. `pnpm run test:e2e-config` checks profile selection against the pinned launcher evidence without starting Obsidian.

For optional older probes, use the official [1.13.4 app ASAR](https://github.com/obsidianmd/obsidian-releases/releases/download/v1.13.4/obsidian-1.13.4.asar.gz) and the separate official Linux installer for the selected pair ([1.5.8](https://github.com/obsidianmd/obsidian-releases/releases/download/v1.5.8/Obsidian-1.5.8.AppImage) or [1.6.5](https://github.com/obsidianmd/obsidian-releases/releases/download/v1.6.5/Obsidian-1.6.5.AppImage)). Verify the exact app archive using the digest in its [release record](https://api.github.com/repos/obsidianmd/obsidian-releases/releases/tags/v1.13.4) where available. With `appPath`, use only a verified copy of the real nominated app. Keep earlier-version results separate from the current stable gate and do not claim support from a probe or an unrun test.

## 3. Report multi-device coverage accurately

Two-device Obsidian Sync testing is optional. Neither publication nor activation requires a Sync account or a pair of synced devices. Do not claim this behavior was verified unless it was actually tested. The storage cutover requirements still apply.

If any check reveals unexpected divergence in live notes, ledgers, stored objects or restored content, stop affected promotion or activation and preserve the copies for diagnosis.

## 4. Verify the public repository

WHEN preparing the first public release THEN you SHALL publish or select the
canonical public repository before creating the GitHub release.

WHEN the canonical repository exists THEN you SHALL add only its verified URL
to package metadata and generated-bundle source metadata.

WHEN submitting to Obsidian community plugins THEN you SHALL confirm that the
public repository root contains `README.md`, `LICENSE`, `manifest.json`, and the
source used to produce the release.

You SHALL NOT publish placeholder, private, or unverified repository URLs.

## 5. Build and publish artifacts

WHEN creating the GitHub release THEN you SHALL first merge the validated
candidate into `main`, verify that its source and root manifest match the
built candidate, and use a tag exactly equal to `manifest.json`'s `x.y.z`
version, without a `v` prefix.

WHEN attaching plugin assets THEN you SHALL attach exactly the candidate's
non-empty `main.js`, `manifest.json`, and `styles.css`. The WASM remains inlined
in `main.js`.

WHEN publishing the CLI from the same tag THEN you SHALL build it from the same
commit and SHALL NOT combine it with plugin artifacts built from another
revision.

WHEN building plugin assets THEN you SHALL use the existing `pnpm run build`,
which rebuilds WASM before the production JavaScript bundle. The build maps
source, user home, Cargo home and Rustup home to fixed WASM paths, including
overridden cache homes, while preserving Rust flag precedence and explicitly
empty encoded flags. Reproduce with the pinned toolchain and locked dependencies
and compare `main.js` bytes with the selected release; path remapping alone does
not establish equality. The public default branch's committed root manifest and
source SHALL match the selected release candidate. Demo files, private settings/evidence and standalone CLI binaries
are separate from the three Obsidian runtime attachments.

WHEN publication finishes THEN you SHALL download the three release attachments
and compare their bytes and SHA-256 hashes with the reviewed candidate; verify
the tag target and public release access. Use supported `gh release verify` and
`gh release verify-asset` commands and retain their actual reports. A workflow
artifact upload is not a GitHub Release attachment.

An exact branch preview does not verify the future release's attachments or
attestations. GitHub's immutable `release/v0.2` attestations bind the tag, commit
and asset digests; they do not establish SLSA workflow build provenance. Keep
unverified build-provenance claims explicit.

WHEN installing an update privately from GitHub THEN you SHALL require recorded technical qualification, the verified signed source, verified build provenance and passing immutable release and asset integrity checks. Install those exact assets rather than a development symlink into a clean vault first and smoke-test block creation, tabs, grids, editing, the versions timeline, restore, and the CLI before changing a live vault. Pending Obsidian Community review does not block this private installation path.

WHEN delivering a release through the Obsidian Community directory THEN you SHALL require its completed full Obsidian release review with zero errors and every warning fixed or justified by a reviewed necessity. A private installation does not establish Community acceptance.

WHEN GitHub and Obsidian verification disagree THEN you SHALL preserve both reports, release protections and published assets and stop the affected delivery path pending diagnosis. Never fabricate provenance or weaken checks to force agreement. Record build, publication, installation, activation and directory review separately.

## 6. Submit and observe

WHEN submitting the first release THEN you SHALL use the Obsidian Community
directory at <https://community.obsidian.md>, following the current official
[submission instructions](https://docs.obsidian.md/Plugins/Releasing/Submit%20your%20plugin)
and [account setup instructions](https://docs.obsidian.md/community-directory/set-up-and-claim).

WHEN preparing the submission THEN you SHALL verify that the default branch's
committed `manifest.json` matches the release version and that the matching tag
has the candidate's `main.js`, `manifest.json`, and `styles.css` attachments.

WHEN the release owner signs in THEN they SHALL review and authorize any new
GitHub account connection themselves. Under **Plugins → New plugin**, they
SHALL provide the verified canonical repository URL and choose the maintaining
owner.

WHEN the submission asks for agreement to the Developer policies and continued
support, removal, or transfer commitment THEN the release owner SHALL review
and accept those commitments personally before selecting **Submit**. Automation
SHALL NOT accept them on the owner's behalf.

WHEN review feedback arrives THEN you SHALL address the directory's automated
and human review. Submission does not establish acceptance or installability.

WHEN the community release becomes installable THEN you SHALL repeat the clean
vault smoke test using the community-installed copy.

IF diagnosis requires source or asset changes after publication THEN you SHALL
preserve the original artifacts and evidence and publish a corrected version;
you SHALL NOT replace assets under an existing tag.

## Official references

- [Preview scans and entry management](https://docs.obsidian.md/community-directory/manage-entry)
- [Community review FAQ](https://docs.obsidian.md/community-directory/faq)
- [Submission and later releases](https://docs.obsidian.md/Plugins/Releasing/Submit%20your%20plugin)
- [Manifest](https://docs.obsidian.md/Reference/Manifest)
- [Official sample: release metadata and versions.json](https://github.com/obsidianmd/obsidian-sample-plugin#releasing-new-releases)
- [Community plugin updates](https://obsidian.md/help/Extending%2BObsidian/Community%2Bplugins)

Future releases also require the shared [build-provenance gate](docs/RELEASE-CONTRACT.md):
attest the three exact qualified assets and verify repository, source commit,
signing workflow and hashes before publication. Preserve immutable-release
verification afterward as a separate gate. Workflow preparation does not prove
provenance exists; keep activation approval and actual verification explicit.

## Hosted Actions allowlist

Enable Actions for this repository and allow these specific external action
repositories. The workflow itself pins exact commits; `@*` in the repository
allowlist permits reviewed pin upgrades without allowing unrelated actions.
After saving, verify each pattern still ends in the literal `@*`; a bare `@`
does not match the workflow commit pins.

- `actions/attest@*`
- `actions/checkout@*`
- `actions/download-artifact@*`
- `actions/setup-node@*`
- `actions/upload-artifact@*`
- `dtolnay/rust-toolchain@*`
- `obsidianmd/obsidian-workflows@*`
- `pnpm/action-setup@*`
- `taiki-e/install-action@*`

Keep the default workflow token read-only. The workflow grants narrowly scoped
permissions only to its separate attestation and publication jobs. Before the
first publication, verify release immutability in repository settings and set
`OBSIDIAN_IMMUTABLE_RELEASES_CONFIRMED=true`; the publisher also checks the actual
published release. Never store credentials in that variable.
