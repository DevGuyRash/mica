# Mica

**Versioned, structured content blocks for Obsidian — with a real command line.** Fast nested tabs and grids, first-class per-block version history, Meld-class diffing, a full markdown editor with toolbar, and a standalone `mica` CLI that drives your vault with Obsidian closed — all in plain, portable Markdown. Mica is a modern replacement for the `obsidian-tabs` plugin, built around guarded source transformations and recoverable version history.

- **Tabs & grids** that nest deeply (up to 128 structural levels), without stacking backticks.
- **Real Markdown and code editors.** Click prose to edit Markdown in place, or expand callouts and fenced code into structured lightboxes. Code blocks expose their optional language/info string and use matching syntax highlighting. By default, clicking away doesn’t save or discard your edits. Conflicts stay visible.
- **Block-level versioning.** Give a block an id and Mica snapshots semantic content changes into one vault-wide history store you can inspect, diff, label, and restore — from the app or the shell.
- **Rearrange content.** Drag tabs, cells, sections, and whole groups with insertion indicators and spring-loaded tabs. Use the keyboard to navigate and reorder tabs.
- **Shared Rust core.** The Obsidian plugin and the `mica` CLI use the same block grammar, structural edits, and history format. The CLI works on disk, not on unsaved editor buffers.

---

## Install

### The plugin

Use the current stable version of Obsidian for desktop support. Older releases that allow installation are best effort. An install minimum is not a support promise.

If you already have note-local `.mica` folders from before 0.3.0, read [Versioning](#versioning) before you upgrade. Back up the vault and finish the offline transfer before allowing new writes.

For manual installation:

1. Choose one [published Mica release](https://github.com/DevGuyRash/mica/releases) that meets the [private GitHub installation checks](RELEASING.md#5-build-and-publish-artifacts). Verify all three files from that same release. The Obsidian Community listing and its review are separate.
2. With Obsidian closed, copy `manifest.json`, `main.js`, and `styles.css` into `.obsidian/plugins/mica/` inside your vault.
3. Reopen Obsidian and enable **Mica** under **Settings → Community plugins**.

### The CLI (optional, recommended)

```sh
# From the matching Mica source checkout:
cargo build --release -p mica-cli --locked   # → target/release/mica
```

The CLI is a separate build, not one of the plugin’s three runtime files. Put the binary on your PATH, then run `mica ls "My Note"` from inside a vault containing `My Note.md`. Close Obsidian and stop any other writers before changing vault files from the CLI. Git is optional.

---

## Quick start

**1. Make a block.** Run **Mica: Insert block (tabs) here** from the command palette, or paste the example below. Each `tab:` starts a new tab. Only the outer code fence needs a closing line:

````markdown
```mica
tab: Overview
This is the **first** tab. Regular Markdown works: lists, links, code, callouts.

> [!tip] Callouts render normally inside tabs.

tab: Details
The second tab. Click the tab bar to switch (or arrow keys when focused).
```
````

Already have markdown you want inside a block? Select it and run **Mica: Wrap selection in a block**.

**2. Edit it.** In **Live Preview**, click prose to open the **quick source editor** — marker-preserving Markdown styling, a formatting ribbon (bold, italic, lists, callout picker, code blocks, …), and Save/Cancel that never move out from under your pointer. Clicking a callout or fenced code section opens its structured lightbox; code gets an optional language/info field and language-aware highlighting. The section-type menu switches standard Markdown among prose, callout, and fenced-code representations, while **Rendered Markdown** and **Source** remain views of that content rather than extra file formats. Open the section's ⋮ menu (or **Ctrl/Cmd+click** the text) for the **full-screen source lightbox** with line numbers, preview/whitespace controls, Unicode-aware selection/total statistics, and off-thread find/replace. Search exposes Global, Match case, Multiline, Dot matches newline, and runtime-supported advanced ECMAScript flags. Global-off intentionally limits the result set to the first match; Replace all is available only with Global on. The Original / Changes / Result control previews replacements without editing the document, using the same deletion/addition language as version diffs. A timeout terminates pathological patterns instead of freezing the app. The default save shortcut is `Ctrl/Cmd+Enter`. In the lightbox, `Esc` closes search first and asks before discarding changes. For inline editors you can choose whether clicking away saves, cancels, or does nothing (the default).

**3. Restructure it.** Add a tab with **`+`**, rename with a double-click, right-click a tab for icons/duplicate/delete, and **drag** tabs, cells, sections, or whole groups wherever they should live — insertion lines show exactly where things land, and hovering a tab mid-drag springs it open so you can drop inside. Hold prose, a callout, or fenced code over a compatible section until a **+** outline appears. Dropping groups the content in document order at the target. **Uncombine section** removes the wrapper in place. Use **Undo** to reverse the move itself. The ordinary section menu provides previous/next combine actions for keyboard and touch use. Deletions, conversions, combines, and uncombines offer conflict-guarded **Undo** instead of nagging with confirms. Hover between any two sections for a quiet **+** that inserts prose, a callout, a code block, or a whole new group right there.

**4. Check your history.** By default, after five seconds without another edit, Mica adds missing IDs and checks for content to snapshot. Click **History** to open the timeline. The count is the number of visible checkpoints. **Changed** means the working block differs from the saved bytes, even when a layout-only edit didn’t trigger a new checkpoint. Right-click the chip to change the global save mode or idle interval.

In manual mode, **Save version** checks just this block. Contextual Undo/Redo affects this block, not unrelated Markdown. **Revert all block changes to HEAD** preserves a changed working copy as a recoverable version before restoring HEAD.

> **Coming from `obsidian-tabs`?** This is a content conversion, not a history-store upgrade. Back up the vault, run **Mica: Migrate legacy tabs (dry run, whole vault)**, review the report, then run **Mica: Migrate legacy tabs (whole vault)**. You can also preview with `mica migrate --dry-run`. Archive callout types matching the migration settings are imported as versions. An empty list means all types, not none. The migration journal at `notes/<note-key>/migration.json` in the selected store records progress, original and migrated object hashes, and replayable ledger events for recovery.

---

## Writing blocks

Make tabs the easy way: inside a ` ```mica ` block, a `tab: Title` line starts each tab, running until the next `tab:`. Close the outer fence after the last tab.

The extras:

- **Block header attrs** (managed for you, editable by hand): ` ```mica id=… name="…" accent=#7c5cff density=compact tabstyle=pill radius=8 ` — `id` anchors history. Click the name to rename an editable block. Use **⋮ → Block appearance…** to change its appearance.
- **Per-tab icons**: `tab: Deploy {icon=rocket}` shows a Lucide icon in the chip (set via right-click → _Set icon…_).
- **Callouts** — any Obsidian callout works, rendered natively.
- **Code blocks** — ordinary backtick or tilde fences, with an optional language/info string; rendered by Obsidian and editable as language + body, including when quoted inside a callout.
- **Grids** — `:::grid {cols=3}` … `:::` containing `:::cell` … `:::` cells.
- **Combined sections** — `:::section` … `:::` is the reversible wrapper Mica creates when compatible Markdown sections are combined. It changes layout grouping, not the Markdown inside, and **Uncombine section** removes only the wrapper. Saving several paragraphs from one text editor also uses one logical wrapper, so blank lines stay inside that section instead of silently creating draggable siblings. Mica grows the colon fence above closer-like `:::` lines in the payload.
- **Nesting** — the flat `tab:` form can't nest, so nested groups use the explicit `:::tabs` / `:::tab Title` form. You'll rarely type it: the insert menus and drag-and-drop build (and convert) nesting for you, correctly, every time.

Mica sizes generated fences automatically. If you edit the source by hand and include a triple-backtick code block, use a longer outer fence, such as four backticks.

### The three view modes

- **Reading view** — rendered, read-only: switch tabs, browse history, use the navigator. The active tab is **shared** with editing mode.
- **Live Preview** — rendered and editable: the full direct-manipulation experience. A pencil glyph in the block header tells you it's editable (a book means read-only).
- **Source mode** — plain Markdown, byte-exact round-trips, nothing hidden.

### Finding a tab

Click **All tabs** (the count and chevron in narrow panes) to search a group by title or jump directly to a position such as `#14`. The numbers distinguish duplicate titles. In editable groups, use Alt+Left/Right to move a focused tab. Use Up/Down and Enter to choose, or Escape to return without switching. Scrolling over a long strip pans across labels without activating them. At either end, the note scrolls normally.

In a wide pane, **Side index** puts the group’s tabs in a numbered list beside the content. Child groups and tabs appear indented directly below their parent. Nested tabs use the same tab controls and actions menu as top-level tabs. Select their title to reveal the tab, or open its actions by right-clicking or pressing Shift+F10, or use the trailing dots when shown. The active branch opens by default; use the chevron beside a parent to expand or collapse it without changing tabs. You can jump to a group or open an individual tab from the same list. The index follows the group as you scroll in Reading view and Live Preview. Use Up/Down for the vertical list and Left/Right for the row; Home and End move to the first and last sibling tab in either layout. Narrowing the pane restores the row without losing the active tab. The block’s **Navigate** menu still reaches nested destinations without the index. This is a view choice, not written to the note.

When a horizontal tab row overflows, vertical wheel motion pans its tabs. At either end, Mica briefly catches the remaining motion so the note does not immediately shift. A new wheel gesture at the edge scrolls the note as usual.

### The block header and action menus

Use the chevron beside the block name to collapse or expand it. The **⋮** menu includes copy and navigation. Editable blocks also offer source editing and appearance controls. Open history from its chip or, if the chip is hidden, from **⋮**. An unnamed block displays its note title without writing a `name=` attribute; additional unnamed blocks display ` · 2`, ` · 3`, and so on. Those suffixes are presentation only—stable ids remain authoritative. Sections, tabs, tab groups, grids, cells, nested callouts/code, and folded rows follow the same rule: the drag grip stays direct where useful and secondary actions live in one consistent menu. Menus default to click; optional delayed hover is disabled automatically on touch/coarse pointers, while click, Enter, Space, context menus, and folded-row activation remain available. The **Section actions** settings composer can hide copy, editing, conversion, combine, fold, or delete commands from semantic sections without changing editor, block, tab, grid, or cell controls; drag always remains available.

Copy actions exist on blocks, tab groups, individual tabs, grids, cells, text/code sections, callouts, nested callouts, nested code, combined sections, and folded sections in both Reading view and Live Preview. By default they copy portable Markdown content with Mica layout wrappers removed. Four independent preferences can retain selected Mica layout syntax, add a fresh identity-free outer `mica` fence, add aligned line numbers, and choose whether numbers cover authored content only or every generated output line. Projection preserves authored indentation, tabs, blank runs, trailing bytes, and LF/CRLF style; generated wrappers use a safe fence and never copy source ids or appearance attributes.

---

## Versioning

- **Smart auto-snapshots.** A short while after a block's _content_ changes, it's snapshotted. Structure-only churn — adding empty tabs, reordering, renaming — never mints a version. Toggle auto/manual and the idle interval from the version chip's right-click menu.
- **Pre-image safety.** Content-changing CLI/API mutations first ensure the current semantic content is represented in history. Structure-only layout changes intentionally do not mint versions; destructive editor controls instead offer exact-source, conflict-guarded Undo.

> **Storage format change in 0.3.0:** the plugin and CLI use the central store together. Old note-local `.mica` directories are not imported automatically, and old clients must not write after cutover. Back up existing data and complete a verified offline transfer before enabling this version on an existing setup. The product has no automatic layout migration or dual-write mode. Shared objects are retained; this change adds no garbage collection.

- **Where it lives.** One visible folder inside the vault, defaulting to `mica-data/`, holds shared immutable objects under `objects/` and independent note histories under `notes/<note-key>/`. The vault-root `mica.json` is the shared routing authority for the plugin and CLI, including plain directories without Obsidian or Git. Each note record has an append-only `ledger.jsonl`, a human-readable `manifest.json`, and any existing operation journals. Safe note keys derive from the stable `mica-id`; current note paths are metadata, so renames do not move history. Objects use full plaintext BLAKE3 addresses and are stored once across notes: Markdown through 4 KiB, gzip above it in every supported host. Note-scoped `object-aliases.json` records retain any legacy short-hash references without rewriting ledger or journal bytes. Git is optional. When using Obsidian Sync, enable **Sync all other types** so JSON, JSONL and gzip state travels with the Markdown files; dot-prefixed stores are excluded by Sync. [Official Sync settings](https://obsidian.md/help/sync/settings)
- **Choose the storage folder.** In **Settings → Mica → Storage**, enter a visible vault-relative path such as `Archive/Mica` and select **Apply after restart**. Stop Mica CLI/watch writers before restarting Obsidian. Startup moves the entire existing store and preserves its UUID, objects, histories, aliases, and journals. A pending move blocks storage operations; recovery resumes an unambiguous interrupted move and preserves conflicting copies for attention. The destination must be absent and separate from existing storage; `mica-data` descendants remain reserved. Interrupted first setup resumes only its recorded store identity; an unrelated existing folder is never adopted.
- **Checkpoint identity.** Each checkpoint has a stable version ID separate from its content hash, so restoring identical bytes can still create a distinct point in history. Parents, HEAD, labels, and visibility use that ID. Visible `vN` numbers are presentation labels and may change when checkpoints are removed from or restored to the timeline; automation should use a version ID or an unambiguous hash.
- **Coordinated upgrade.** Identity-bearing checkpoints, HEAD moves, labels, and visibility are new typed ledger events. Older readers fail closed instead of guessing. Upgrade the Mica plugin and CLI on every device that touches the vault before creating or managing these checkpoints.
- **Append-only structural normalization.** `replace-version` events can point an existing `add-version` event at a structure-only replacement object without rewriting the original event or object. Labels, timestamps, origins, lineage, version order, and version count stay attached to the original addition. This ledger event requires a Mica build that understands it: upgrade the plugin and CLI on every device before normalizing history or editing normalized stored history.
- **Identity and rename contract.** Stable note and block identities own history. A note rename refreshes its manifest path hint through the same serialized queue; its history directory and shared objects stay in place. Duplicate note identities block writes until repaired, preventing copied notes from mixing ledgers. Explicit block-name changes update current metadata without creating a `vN` row. History does not reconstruct historical note names. Moving or exporting a note with history must include its note record and referenced shared objects; copying the Markdown alone carries its current content.

### The timeline

Click **History** to see checkpoints in 100-row pages with labels, ages, optional local timestamps, a head marker, and previews. The timeline checks content changes for its **working copy** row. A layout-only change can mark the chip **Changed** without adding that row. In **Auto**, a working copy compares with the current head, a stored version with its parent, and a branch with its branch point. The first version compares with the empty “before first version” baseline. Head and pinned versions remain explicit overrides. The searchable picker finds exact `v123` ordinals, labels, hash prefixes, and dates without loading every object or rendering an unbounded menu.

In **Diff**, compare up to four targets against one base. **Inline** and **Split** can refine line changes to words or characters. **Patch** shows whole-line changes. Use **Show all as patch** when the selection exceeds the interactive comparison limit.

In **Inspect**, navigate the snapshot’s rendered tabs and select up to eight disjoint elements. Ctrl/Cmd-click toggles elements. Shift selects a compatible sibling range. Compare the same scopes across the selected versions. Each comparison stays separate, so unrelated sections never appear as one continuous file. Copy a single patch or a Markdown report with one headed patch per comparison.

Cross-version matching walks actual parent lineage and accepts reciprocal one-to-one mappings supported by exact content, mapped parents, stable labels, structural shape, neighbors, or bounded content resemblance—never numeric position or resemblance alone. Ordered token trigrams, token frequencies, and line anchors improve candidate ranking without turning similarity into identity. It reports changes, conversions, adjacent splits/combines, additions, removals, and unresolved ambiguity. Missing or ambiguous counterparts require an explicit pairing or disposition; indistinguishable empty or duplicated elements are intentionally never guessed. Ambiguities show rendered, keyboard-navigable candidate cards with evidence, neighboring context, and expandable bounded previews. Long lineage walks stream through adjacent snapshots without retaining the entire history. The authoritative whole-block timeline always remains visible. Interactive scope inspection is capped at 2 Mi UTF-16 code units per snapshot; larger comparisons stay available through whole-block diff and the interruptible CLI instead of blocking Obsidian's UI.

**Restore as new checkpoint** does nothing if the live bytes already match. Otherwise, the plugin preserves a changed working copy first and creates a child of the resulting HEAD with the selected content. **Reset head here** is the deliberate branching operation: it restores the selected bytes and moves HEAD to that existing checkpoint. **Remove from timeline** appends a visibility event without deleting ledger lines or objects; descendants compare against their nearest retained ancestor, hidden gaps remain visible as counts, and the Removed versions view restores original lineage. Removing the visible current checkpoint leaves live content and the raw ledger HEAD alone, moves only the effective visible HEAD to the nearest retained ancestor, and does not falsely mark unchanged content dirty. The next real edit remains parented to the hidden raw checkpoint, while its visible lineage is spliced cleanly in the timeline.

**Navigate** and **Copy** are separate controls on rendered blocks in Reading view and Live Preview. **Tab Navigator** searches all tabs in that block, including nested tabs, and shows ancestor paths so repeated titles are distinguishable. **Object Navigator** jumps to a group itself or to other objects. A group’s own All tabs picker still uses that group’s positions. Blocks taller than both 800 px and 1.25× their nearest scrollport use the contextual dock by default: it travels from header to middle dock to footer, and its arrow buttons jump to the current Mica block’s ends, not the note’s ends. When there isn’t room for an arrow, the same jump appears in More. Mica doesn’t duplicate Save or History. Adjust shortcuts in **Settings → Mica → Appearance → Traveling dock actions**. Saved omissions and custom ordering are preserved; hiding the floating dock does not force you to show a Side Index.

The compact **Copy** chooser displays the current scope inside the menu. Copy **this tab**, the **tab group**, or the **whole block**, or pin a structural scope. Explicit tab activation or keyboard focus sets rendered scope; scrolling or hovering doesn’t reassign it. Source mode follows its caret or selection. Stale or ambiguous scopes fail instead of copying something else. Mini-editor drafts and the full in-memory Source buffer participate in the projection.

The same setting controls a CodeMirror companion dock in full Source mode and for raw fences exposed in Live Preview. It stays associated with the long block containing the primary selection while scrolling, without moving the caret or recreating its controls. History reads the exact in-memory buffer, and mutations first save and verify that generation before touching the ledger. ID-less blocks retain jumps but explain why History is unavailable. Settings can reduce either dock to jump-only controls or turn them off, choose contextual/block/manual copy targeting, compose the dock actions, and select theme, frosted, accent, or contrast-checked custom floating surfaces. Nested scroll panes, touch targets, safe-area insets, reduced motion, and theme-overridable dock variables are respected.

The floating dock keeps **Navigate** separate from **Copy**. Navigate opens the Tab Navigator or Object Navigator when enabled; Copy shows the current target and offers explicit tab contents, tab group, and whole block choices where applicable. Less-used actions remain in the overflow menu. An existing custom dock layout keeps its enabled controls; change them in Mica settings.

In the block navigator (also available under **Navigate → Object Navigator** in the rendered block's floating dock), each object kind has a distinct icon and type description. The chevron beside a branch hides or shows its descendants. **Collapse all** and **Expand all** change the whole list. The row itself still jumps to the object. When a row has focus, Up/Down and Home/End move between visible rows, Left/Right collapse or expand branches, and Enter jumps to the row. Collapsing only changes the open navigator, never the note or its fold settings.

---

## The `mica` CLI

Use the CLI with Obsidian closed. These are examples, not a script to run in order. They assume a scratch note named `My Note.md` with the single block from [Quick start](#quick-start). That example has no block ID: run `mica prepare "My Note"` before editing it or using history unless the plugin already added IDs. For `mica set`, supply an existing `new.md` containing the replacement block body. History examples require the indicated versions. Before hiding a version, record its stable ID from `mica versions` so you can bring it back later.

```sh
mica ls "My Note" --tree              # show the structure and paths
mica cat "My Note" --tab Overview     # print one tab’s body
mica prepare "My Note"                # add missing IDs
mica snapshot "My Note"               # check for content changes
mica set "My Note" -b 1 -f new.md     # replace the first block’s body from a file
mica tab add "My Note" --title Notes  # add a tab
mica versions "My Note"               # list visible checkpoints, newest first
mica diff "My Note" --base v1 --to v2 # compare two visible checkpoints
mica restore "My Note" v3             # restore as a new checkpoint
mica reset-head "My Note" v3          # restore and move HEAD to v3
mica label "My Note" v3 "Golden"      # name a version
mica remove-versions "My Note" v2     # hide a checkpoint without deleting it
mica restore-versions "My Note" "$version_id"  # set version_id to the hidden checkpoint’s ID first
mica watch                            # watch the vault until stopped
mica migrate --dry-run                # preview legacy tab conversion
mica doctor                           # inspect history and object health
mica repair                           # refresh proven path hints and report unresolved identities
```

Without `--to`, `mica diff` compares against the working block. Without `--base`, it uses the second-newest visible checkpoint, or the sole checkpoint if there’s only one. This is different from **Auto** in the plugin. Like the plugin, `mica restore` creates no checkpoint for identical bytes. The CLI uses the HEAD from before its safety snapshot as the new checkpoint’s parent; the plugin uses the HEAD after that snapshot. CLI `repair` is not the plugin’s duplicate-ID reconciliation command.

For a collection in a directory called `Prompts`, start with a backup and preview each change separately:

```sh
mica --json normalize-sections Prompts --history --dry-run
mica --json consolidate-tabs Prompts --history --dry-run
```

After reviewing the dry-run JSON, repeat `normalize-sections` without `--dry-run` while Obsidian is closed. The command accepts one note or a directory, wraps each selected body in exactly one logical `:::section`, and uses append-only replacements for stored history. It preserves original objects and ledger lines and can resume an interrupted note transaction from `section-normalization.json`.

`consolidate-tabs` is the recoverable follow-up for prompt collections that were imported as several independent blocks. It creates one unnamed target block with one tab per logical prompt, preserves source history as full target snapshots, and promotes top-level callouts and fenced code to native sections. Single-block notes retain their UUID while receiving the same semantic section correction. The command preserves all source objects/events and resumes from `tab-consolidation.json`.

Global flags: `--vault DIR` accepts any existing plain directory; otherwise Mica walks up to the portable `mica.json` locator, a default `mica-data/root.json` marker, or `.obsidian`. `--store-dir FOLDER` is vault-relative and must agree with an existing `mica.json`; it does not relocate an existing store. Pending or inconsistent routing stops the command. Git does not select the root. The selected storage folder and default `mica-data` namespace are reserved for managed state: pass the containing vault to `--vault`. `--json` requests structured results where available. `cat`, `show`, and `diff` still emit text. `mica --json versions` lists stored checkpoints oldest first and can print a plain-text notice if there’s no history. Blocks are addressed by id, `name`, or 1-based index. Interactive version selectors accept visible `vN`, labels, stable version IDs, or unambiguous hash prefixes; durable scripts should use the version ID.

## Scripting & AI agents

The plugin's core block-editing and versioning surface is also programmatic.

**From the console or a scripting plugin:** With Mica running, this example creates a string without inserting it, then compares the last two visible checkpoints of the first block if available.

```js
const source = window.mica.createBlockSource({
	name: "Prompt", // optional; omit it to inherit the note title in the UI
	body: "tab: Prompt\n\nWrite here.\n",
});
console.log(source);

const note = "My Note.md";
const [block] = await window.mica.blockList(note);
if (block?.id) {
	const versions = await window.mica.versionsList(note, block.id);
	if (versions.length >= 2) {
		const [base, other] = versions.slice(-2);
		console.log(await window.mica.versionsDiff(note, base.hash, other.hash, "word"));
	}
}
```

`createBlockSource` is the canonical template path: it returns a complete Mica fence with a UUIDv7, validates an optional user-authored name, and sizes the outer backtick fence above every run in the body. Names containing double quotes, backticks, line breaks, or control characters are rejected with a clear error rather than silently changed. Template code should not reconstruct the header grammar itself.

`versionsDiff` and `versionsPatch` take two content hashes from this note’s history. To change history, use the checkpoint’s `versionId`, not its display number. `versionsRestoreCheckpoint(note, blockId, versionId)` restores as a new checkpoint only when the live bytes differ. `versionsResetHead(note, blockId, versionId)` moves HEAD. `versionsSetVisible(note, blockId, versionIds, visible)` takes an array and a boolean. For compatibility, `versionsRevert`, `versionsEdit`, and `versionsLabel` also accept a full content hash when it identifies exactly one checkpoint.

For live edits, use `blockUpdate(note, blockId, body)` to replace a body, `blockApply(note, blockId, op)` for a structural edit, or `blockSetAttr(note, blockId, key, value)` to change a header attribute. Check the [API implementation](src/api/mica.ts) for arguments and return values.

**From another process:** Wait for Mica to finish startup and initialize the store. Create a new JSON file with a unique name in `<store>/bridge/inbox/`. For example, `{ "verb": "block.list", "args": ["My Note.md"] }` lists the note’s blocks. Read the reply under the same filename in `<store>/bridge/outbox/`. Here `<store>` is the folder selected by `mica.json`, normally `mica-data`. Only accept instructions from trusted sources: this interface can change notes and history.

Bridge arguments are strings. For `block.apply`, pass the operation as a JSON-encoded string. For `versions.set-visible`, pass the note, block ID, `"true"` or `"false"`, then one or more version IDs. `versions.visibility` remains a compatibility alias.

- Blocks: `block.source`, `block.list`, `block.read`, `block.update`, `block.apply`, `block.attr`.
- History: `versions.list`, `versions.removed`, `versions.snapshot`, `versions.revert`, `versions.restore-checkpoint`, `versions.reset-head`, `versions.set-visible`, `versions.diff`, `versions.patch`, `versions.edit`, `versions.label`.
- Maintenance: `migrate.scan`, `migrate.run`, `prepare`, `repair`.

---

## Commands

Open the command palette and type **Mica:**. The names below follow that prefix.

| Command                                        | What it does                                                                                              |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **Insert block (tabs) here**                   | Insert a new block at the cursor.                                                                         |
| **Wrap selection in a block**                  | Wrap selected Markdown in a tab, with a correctly sized fence.                                            |
| **Collapse / expand all blocks in this note**  | Toggle the block overview.                                                                                |
| **Prepare note (add ids)**                     | Add missing note and block IDs for versioning.                                                            |
| **Save versions now**                          | Check the active note’s blocks, including layout changes. Unchanged blocks don’t need another checkpoint. |
| **Compare block versions**                     | Open the timeline for the first block with an ID.                                                         |
| **Repair history (reconcile)**                 | Reconcile identities and report retained history. This can change IDs and history.                        |
| **Migrate legacy tabs (dry run, active note)** | Preview conversion in this note.                                                                          |
| **Migrate legacy tabs (active note)**          | Convert this note.                                                                                        |
| **Migrate legacy tabs (dry run, whole vault)** | Preview conversion across the vault.                                                                      |
| **Migrate legacy tabs (whole vault)**          | Convert eligible notes across the vault.                                                                  |
| **Run instruction (JSON from clipboard)**      | Run a trusted bridge instruction manually.                                                                |

**Reconcile history on startup** is on by default. Like **Repair history (reconcile)**, it can change duplicate IDs in notes and copy their history. The plugin uses [deterministic tie-breaks](ARCHITECTURE.md) if it cannot identify the original. Back up your vault before bringing in copies. Startup stays quiet about blocks without recorded history, but still reports conflicts and retained history with no matching block. The manual repair report includes the count of blocks without a saved version.

## Settings

Settings are grouped by task. Use the available and active lists to add or remove editor tools and long-block controls, or to show or hide section actions. Double-clicking moves an item between lists. The move buttons reorder editor tools and long-block controls.

- **Storage** — choose a visible folder inside the vault with **Apply after restart**. The active store stays in place until startup can safely move it; the portable `mica.json` keeps the plugin and CLI on the same history.
- **Versioning** — control automatic IDs, automatic snapshots, and the idle interval.
- **Appearance** — **Match Obsidian** follows the host by default. **Graphite** pairs cool neutrals with violet, and **Paper** pairs warm neutrals with teal. Both adapt to light and dark mode without changing the vault theme. Preview these or Slate, Ocean, Forest, Sunset, Grape, Rose, Carbon, Cyber and Solar. Other controls include an accent override; density; corner radius; tab style (connected / underline / pill); **block header** visibility (hover / always / never); animations; version chip; tab spacing; editor sizing. Any single block can override accent/density/tab style/radius from its ⋮ menu.
- **Copying** — independently retain `tab:` / `:::` layout syntax, wrap copies in an outer Mica block, add aligned line numbers, and number authored content or complete output. Generated outer fences are sized around nested code blocks and never duplicate a block id.
- **Editors** — choose line numbers, whitespace visualization, marker-preserving Markdown styling, autosize/max height, and save/click-away behavior.
- **Editor toolbar** — customize the formatting ribbon. Custom buttons validate their name/template/icon, avoid id collisions, update already-open toolbars, and can target Markdown, code, or both. Entity actions promote only while they fit; a tab’s hover/focus dots, right-click, and Shift+F10 open its actions in Live Preview and Reading view. To copy the selected tab without finding those dots, open **Copy tab or tab group…** at the end of the tab bar or inside **Tab group actions**, then choose **Copy tab “…” contents**. The same chooser offers **Copy tab group contents**; **Copy block contents** stays on the block. The hover dots can be disabled without removing keyboard/context-menu access.
- **Comparing** — choose diff defaults and optionally append exact local timestamps to relative version ages.
- **Icon packs** — Obsidian's built-in Lucide icons are always available and need no network. Extra packs (Bootstrap Icons, Tabler, Simple Icons, Iconoir, Twemoji) are **off by default and never bundled**; enabling one downloads it from [jsDelivr](https://www.jsdelivr.com/) (falling back to [unpkg](https://unpkg.com/) for npm-hosted packs) the first time an icon is needed, from a version-pinned URL. Downloaded SVG is rebuilt through an allowlist rather than inserted as markup. Each pack's licence is shown beside its toggle, and packs requiring credit (Twemoji, CC-BY 4.0) surface that attribution in settings. Disabling a pack releases everything it loaded.
- **Appearance → Controls for long blocks** — choose the contextual traveling cluster, jump-only navigation, or no extra controls; select contextual, whole-block, or manual clipboard targeting; compose the dock actions; and choose theme, frosted, accent, or custom floating colors.
- **Appearance → Rendered action layout** — direct copy/edit/fold controls appear on hover while they fit and progressively collapse into one vertical-ellipsis menu as a block, section, tab, grid, cell, or editor narrows. Drag and editor line numbers stay direct. Rendered entities can instead keep every secondary action in the ellipsis; menus open by click or delayed hover, while touch remains click-only. A two-pane section-action composer hides or restores contextual section commands live; its hidden-list storage means newly introduced commands remain visible by default.
- **Migration** — choose which archive callout types to import as versions. The default includes built-in types. An empty list includes custom types too.

Themes and CSS snippets can override Mica’s custom properties in [styles.css](styles.css). [preview.html](preview.html) is a static sample of some palettes and layouts, not a live preview of every plugin setting.

### Network use

Core block editing and history work offline. Mica requests icon packs only if you enable them. Mica has no telemetry, analytics, or built-in updater.

## How it works (in one breath)

The same Rust core parses blocks, applies structural edits, hashes content, and computes diffs in the plugin (WebAssembly) and the CLI (native). The plugin checks the live buffer before applying edits. The CLI reads and writes files directly. See [Architecture](ARCHITECTURE.md), [Product requirements](PRD.md), and [Design](DESIGN.md).

## Development

Use Node 22.13 or newer, pnpm 11.3.0, Rust 1.97.1 with the `wasm32-unknown-unknown` target, and `wasm-pack` 0.15.0. The release checks also require `cargo-deny`. See [RELEASING.md](RELEASING.md) for the pinned tools and qualification steps.

```sh
pnpm install --frozen-lockfile
rustup target add wasm32-unknown-unknown
pnpm run build       # generate WASM and bundle main.js before running checks
pnpm run check       # formatting, types, lint, contract fixtures, Rust tests and metadata
pnpm run smoke       # exercise the WASM boundary in Node
pnpm run e2e         # full desktop suite in current stable Obsidian, disposable vault
pnpm run e2e:mobile  # dedicated real-touch interactions in phone emulation
```

The [justfile](justfile) provides optional shortcuts. `just link` targets a specific development vault, not the vault you happen to have open. Use the disposable test vault for development instead of linking a checkout into a live vault.

Release WASM uses Rust’s speed-optimized profile, LTO, and a single codegen unit. The optional Binaryen `wasm-opt` pass is disabled to keep the build independent of an ambient optimizer.

The workflow validates pushes to `review` and `main`. Only a new manifest version on `main` can publish a new immutable release. An existing version is never overwritten. Release qualification requires the full current-stable desktop suite and dedicated touch-emulation suite. [Physical-device smoke](RELEASING.md#optional-physical-device-smoke) is optional and reported separately. GitHub checks and publication are not proof of those tests, Community acceptance, installation, or activation. See [RELEASING.md](RELEASING.md).

For directory-installed plugins, use **Community plugins → Check for updates → Update** or **Update all**.

## License

[MIT](LICENSE)
