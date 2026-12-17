# Mica — Product Requirements (PRD)

> Forward-looking product document — what Mica builds toward, not a claim that
> every item ships in the current release. Current behavior is documented in
> `README.md` and `ARCHITECTURE.md`; planned or not-yet-verified items are marked
> explicitly below.

## 1. Problem

Users author rich, deeply structured notes (prompt engineering, playbooks, specs) with the `obsidian-tabs` plugin and hit three walls:

1. **Corruption.** The tab editor's periodic autosave appends/duplicates content instead of replacing it, because it feeds a stale cached line offset into a range replace. Deeply nested code fences make it worse.
2. **Manual, drift-prone versioning.** A version is hand-synced across frontmatter, a callout title, and the content body; old versions are copied by hand into "Archived" tab sections.
3. **Monolithic notes.** All versions and variants accumulate in one file — the largest real note is 701 KB / 13,385 lines — degrading search, editing, and navigation.

## 2. Vision

**Mica is a versioned, structured content-block system for Obsidian.** Tabs and grids are _views_ over addressable, versioned **blocks**. Content stays markdown-native and portable; history is real, diffable, and externalized; edits must verify their target against the current source before writing. Core operations should be available to scripts without recreating the UI.

Design values, in priority order: **correctness → speed → intuitive UX → deep customizability → portability.**

## 3. Users & modes

Mica serves three ways of working, matching Obsidian's own view modes:

- WHEN a note is in **Reading view** THEN Mica SHALL render fully-interactive, read-only tabs/grids (switch tabs, view versions and diffs).
- WHEN a note is in **Live Preview** THEN Mica SHALL render tabs/grids as inline-editable widgets with GUI affordances.
- WHEN a note is in **Source mode** THEN Mica SHALL show raw, hand-editable markdown and round-trip it losslessly.

Non-coders can live entirely in Reading/Live Preview; power users and agents can edit Markdown directly or use the documented API.

## 4. Feature set

### 4.1 Blocks, tabs, grids

- A `mica` block is a fenced code block. An unprepared block can lack an ID. A stable block ID anchors its history once prepared.
- Layout primitives — tab groups, grids/menus, cells, callouts — nest through 128 structural levels via colon-fence directives, without increasing backtick depth. Deeper input remains byte-exact but is treated as opaque content.
- When generating a block, Mica sizes its outer fence above the backtick runs in the body.
- WHEN a user inserts a grid THEN Mica SHALL create an empty two-column grid and SHALL present an explicit first-cell affordance without opening an editor.
- WHEN a user copies a block, group, tab, grid, cell, section, callout, nested callout, or folded unit THEN Mica SHALL preserve standard Markdown content and SHALL remove Mica layout wrappers by default.
- WHEN “Include Mica layout syntax” is enabled THEN Mica SHALL preserve the selected unit's exact recognized `tab:` and `:::` wrappers.
- WHEN “Wrap copies in an outer Mica block” is enabled THEN Mica SHALL use an identity-free fence longer than any inner backtick run and SHALL NOT copy the source block id.
- WHEN Mica removes structural wrappers THEN Mica SHALL preserve nonblank authored whitespace and source line endings and SHALL retain one semantic blank-line boundary between adjacent nonempty structural children.

### 4.2 Versioning (first-class)

- Automatic snapshots record the current content after an edit, skipping empty initial content and layout-only changes. An explicit save can record a layout change. Guarded content updates can also preserve the pre-edit bytes. The vault’s central store holds immutable, content-addressed objects shared across notes and an append-only ledger per note.
- Cycle between versions; revert; edit a previous version as a branch; view lineage. **Planned:** explicit amend-in-place.
- **Planned:** auto version-bump for template-derived blocks.

### 4.3 Diffing (Meld-class)

- Char-, word-, and line-level diffs with intra-line emphasis.
- Compare a whole block or selected scopes across versions against a common base. Inline and split layouts show up to four targets beside that base. Stacked unified patches do not have the grid’s column cap.

### 4.4 Identity & self-healing

- Identity is content-carried (block UUID in the fence; note `mica-id` in frontmatter), so history survives rename/move — even outside Obsidian.
- Reconciliation must retain unmatched history for recovery. The plugin can separate duplicate identities using [history and path tie-breaks](ARCHITECTURE.md), even when original ownership cannot be proven. Unresolved conflicts must be reported rather than silently merged. CLI `repair` refreshes proven path hints; it is not a duplicate-ID resolver.

### 4.5 Scriptable API

- Core block editing, versioning, migration, preparation, and repair are reachable through `window.mica` and a file bridge (inbox/outbox JSON). The standalone `mica` CLI provides the native shell surface.

### 4.6 Migration

- Preview conversion of recognized legacy `tabs` blocks in one note or across the vault. Migration can import matching archive callouts as versions. A retained journal supports interrupted-operation recovery. Backups remain necessary for rollback. This does not import old note-local history folders.

### 4.7 Customization

- Everything visual is themeable via CSS custom properties; behavior is configurable via settings; syntax and API are stable contracts.

## 5. Non-goals (for now)

- Not a general Git replacement; history is per-block, in-vault, markdown-native.
- Not a real-time collaborative editor.
- Not a markdown-inline parser — Obsidian renders markdown; Mica parses _structure_.

## 6. Acceptance status

- **Implemented and regression-tested:** live edits use guarded, freshly scanned ranges instead of cached document offsets.
- **Partially verified:** cursor-only transactions skip WASM. A sustained 60 fps claim for the 13k-line note still needs a recorded performance run on release hardware.
- **Not verified from this repository:** the external 46-file legacy corpus migrates losslessly. The checked-in migration fixtures and synthetic regressions are the current automated evidence.
- **Implemented for the documented core API:** UUID-addressed block/version verbs, migration, preparation, and repair. UI preferences and presentation-only actions are not claimed as headless API surface.
