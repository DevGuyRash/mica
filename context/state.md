# Mica — Active State

## Release and storage

- WHEN preparing a public release THEN you SHALL complete the full current stable desktop suite and dedicated touch-emulation suite in [RELEASING.md](../RELEASING.md). The older install minimum is best effort, not a desktop release gate. Physical-device smoke is optional. For private installation, require the technically qualified signed release, verified immutable assets and clean-vault smoke. Require the published version’s full Community review for Community delivery, not for private installation. Record each result separately from source checks.
- Existing-vault transfers need a current independent backup, a writer barrier (including Sync if used), real-Obsidian staging, and checks of history, restoration, and rollback. Retain original ledgers, journals, captured copies, and accepted/rejected stages until those checks pass. No automatic transfer of pre-0.3.0 histories or object garbage collection is available.
- For optional Sync coverage, record what was actually tested. A pair of synced devices is not a prerequisite for publication or activation.

## Open validation and compatibility risks

- Exercise editing, pointer drag/drop, folds, version history, and grid boundaries in day-to-day use. Test with a disposable vault before any live installation.
- The external 46-file legacy migration corpus and sustained 13k-line/60-fps performance claim still need recorded evidence; the PRD marks both as unverified.
- WHEN bumping the externalized CodeMirror/Lezer packages THEN you SHALL run a live-Obsidian highlighting check; TypeScript remains pinned to `~5.9` until its ESLint toolchain supports the next major.
- CLI `watch` and a concurrently running Obsidian instance remain an unverified operating mode; use `watch` with Obsidian closed until that concurrency case is exercised.
- Permanent checkpoint purging remains undecided: Sync-safe removal needs a durable tombstone and shared-object reachability rules; timeline removal is the only supported deletion path for now.
- Confirm optional icon pack search, selection, and rendering in a real vault. Twemoji and Iconoir have no name index in [the pack definitions](../src/icons/iconPacks.ts); use `pack:name` for those.
- For older ledgers without explicit parents, check that **Auto** selects the expected comparison base. The legacy inference path relies on evidence of a linear head progression.
- Check pointer dwell over mixed section kinds in a real editor. [Section tests](../tests/e2e/specs/70-sections.e2e.ts) exercise mixed grouping through the menu and dwell with a visible target. These are distinct cases: verify document order, loss of separate interactive controls while grouped, and source recovery on uncombine.
- Blocks written before 2026-07-12 may contain closers serialized onto a leaf
  (`a:::`). No current path produces this and diffs report it faithfully, but
  there is no repair command; deciding whether to offer one is open, since it
  would rewrite stored history.
- Check development dependency findings against the current [overrides](../pnpm-workspace.yaml) and [lockfile](../pnpm-lock.yaml). The `brace-expansion` 1.x and 2.x branches have separate pins. A production-only audit cannot certify the WDIO or ESLint development dependency graph.
