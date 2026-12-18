# Mica — Architecture

> Living document. How Mica is built. Pairs with `PRD.md` (what/why) and `DESIGN.md` (UX & syntax).

## Shape

One Rust core, two hosts. The core defines block grammar, the concrete syntax tree (CST), the structural edit reducer, snapshot policy, hashing, diffs, and legacy content conversion. It compiles to WebAssembly for the Obsidian plugin and native code for the standalone `mica` CLI. The hosts own different I/O and interaction policies: a plugin can see an unsaved buffer; a CLI reading disk cannot.

```text
crates/mica-core (pure Rust)         hosts
  fence scanner + CST                 TypeScript plugin (src/)
  serializer + fence normalizer         WasmBridge (serde boundary)
  ops reducer (apply_op)                block shell (header/tabs/grids/regions)
  snapshot gate (content signature)     CM6 editors (quick + lightbox) + toolbar
  ledger fold (+labels)                 pointer DnD engine
  diff (similar) · BLAKE3 · UUIDv7      versions timeline · settings · window.mica
  block edits · header attrs            file-bridge
  migration                           mica CLI (crates/mica-cli, native)
                                        vault discovery · central-store I/O (byte-
                                        compatible) · watch daemon · doctor
```

## Core principle: revalidate before writing

Caches make reads and rendering cheaper. A cached position or display label is not permission to write.

- **Editing.** Resolve the target against the live document, check the expected source, and compute the `{from,to,insert}` change at dispatch time. A stale offset is not an edit target.
- **Versioning.** Current state is a fold over an append-only `ledger.jsonl`; version objects are immutable and content-addressed, while logical checkpoint IDs distinguish separate history points that share identical bytes. Restore appends a forward checkpoint; reset and visibility changes append state events. Nothing is rewritten.
- **Identity.** A note’s `mica-id` and a block’s ID associate them with history. A rename can update the path hint without moving objects. [Reconciliation](src/identity/reconcile.ts) gives duplicate notes new IDs except for the note matching the stored path hint, or the first sorted path if none matches. For duplicate blocks it prefers an occurrence with history, breaking ties by path and then position in the note. These choices do not establish which copy was the original. The plugin can copy history to the new identities.

## Rust → WASM core

- A **context-tracking line scanner** (`None` / inside-a-foreign-fence / inside-a-mica-block) delimits blocks in one O(bytes) pass — replacing backtick-counting. Per CommonMark, everything inside any fence is literal until that fence's closer, so a ` ```mica ` example _quoted_ inside a longer documentation fence is never treated as a real block. Every guarded block-content write scans replacement closers and atomically grows the original opener and closer when necessary; a nested editor can therefore introduce a longer fence without terminating its Mica block. Inside a block, tabs use the friendly closer-free `tab:` delimiter (each `tab:` line auto-closes at the next one); colon-fence directives (`:::tabs` / `:::tab` / `:::grid` / `:::cell` / reversible `:::section`) provide grids, explicit nesting, and logical section grouping. Saving several paragraph leaves through one prose editor promotes that replacement into one `section`; existing wrappers are reused rather than nested, and their opener/closer grow atomically above payload colon runs. Both forms are parsed by one recursive descent that treats inner code fences as opaque and stores exact source strings, so every untouched shape round-trips byte-for-byte.
- The parse result is a **CST of containers and opaque leaves**; every node stores its exact source strings, so `serialize(parse(x)) == x` byte-for-byte for unedited trees. Leaf content is never re-flowed; Mica parses structure, not markdown inline syntax.
- **Boundary.** Structured data crosses through `serde-wasm-bindgen`. Common edit paths use coarse text APIs (`apply_op_text`, `apply_ops_text`, and exact-range block/header edits), so the CST stays in Rust instead of being cloned into JavaScript and back. Offsets crossing to CodeMirror are converted to UTF-16 in a single forward pass. The `.wasm` is inlined into `main.js` as a `Uint8Array` (esbuild `binary` loader) and instantiated once.

## Rendering (three modes)

- **Reading view.** `registerMarkdownCodeBlockProcessor("mica", …)` builds read-only interactive DOM; nested content renders by recursion via `MarkdownRenderer.render` under a `MarkdownRenderChild`.
- **Live Preview.** A CodeMirror `StateField<RevealState>` provides block replacement decorations when `editorLivePreviewField` is enabled. A view plugin cannot supply block-level replacements. Decoration ranges stop before the closing line’s newline. Reveal logic distinguishes intentional user selections and edits from programmatic cursor restoration or menu focus. The scanner caches the document for cursor-only transactions. Widget reuse checks the configuration epoch, ID, content, unnamed ordinal, and attributes, plus the starting offset for an unprepared block.
- **Source mode.** Widgets off; raw fence text; byte-exact round-trip.

## Guarded editing

Structural edits use the [shared Rust reducer](crates/mica-core/src/ops.rs). It moves tabs, cells, and groups with subtree-cycle checks, converts between flat and explicit tab forms, and reindexes same-parent moves. Prose, callouts, and fenced code have independently addressable regions. `combineRegions` and `uncombineSection` group and ungroup compatible regions. Other operations insert, rename, duplicate, or update nodes and attributes.

The host rescans the live document and applies the operation to a fresh parse. A `saveRegion` operation carries the region’s expected text. If that region no longer matches, the reducer refuses the edit. The check is not a blanket ban on changes elsewhere in the note.

Dependent gestures can use an all-or-nothing reducer batch: operations run on
one candidate CST, normalize once, and either all commit or the original bytes
are returned unchanged. By-id writers reject duplicate ids; identity repair is
the deliberate exception that identifies one exact UTF-16 occurrence and asks
Rust to rewrite only that header. Cross-block moves require stable ids, derive
both exact pre-images from one live document, and dispatch both replacements in
one ordered CodeMirror transaction.

The editors are CodeMirror 6 (`src/ui/mdEditor.ts`) — a compact Markdown quick
editor and one reusable full lightbox — with reconfigurable Markdown/code
language compartments, global live view-preference compartments, and an
explicit save lifecycle. The default shortcut is Ctrl/Cmd+Enter. In the lightbox, Esc closes search before handling unsaved edits. The inline editor’s click-away policy defaults to doing nothing and can be set to save or cancel. All editor surfaces
share a shadow-root gutter whose foreground, divider, active line, spacing, and
font size inherit documented `--mica-gutter-*` theme tokens. Incremental Lezer
highlighting styles markers and semantic Markdown without removing source or
changing heading line geometry; empty/unknown code stays plain, while `md` and
`markdown` deliberately opt into the Markdown projection. Full lightboxes own
one Blob worker for exact find ranges, Global/first-match scope, and ECMAScript replacement semantics. The worker also returns replacement projections for viewport-bounded Original/Changes/Result decorations; previews never mutate the editor document.
Generations discard stale replies, a 500 ms watchdog terminates pathological
regex, typed arrays retain O(matches) offsets, and CodeMirror creates
decorations only for visible matches. One shared `Intl.Segmenter`-backed service
computes Unicode words/graphemes/meaningful lines in O(text) on a debounced,
selection-aware path; exact UTF-16, UTF-8, and line-ending details are computed
only when their popover opens, so typing does not allocate a UTF-8 copy. Structured
callout and code adapters edit metadata plus a fence-free/quote-free body, then
rebuild standard Markdown. Unknown code languages fall back to plain text;
known languages load asynchronously with a request guard so a stale parser
cannot replace a newer selection. A single Lezer projection discovers nested
callouts and quoted code in O(bytes + syntax nodes); source ranges remain the
authority, and nested controls attach only when rendered DOM cardinality is
unambiguous. In-progress drafts live on the plugin keyed by block id, so widget
rebuilds and reading⇄editing flips reopen the editor with nothing lost.
Destructive ops capture the immediate pre-image and offer an Undo toast instead
of a confirm dialog. Undo and raw-source saves carry an exact expected value;
conflicts preserve the newer document and remain visible to the user. Block ids
are auto-stamped on a debounced maintenance path (setting-gated), independently
of automatic content snapshots. Built-in commands and `createBlockSource` stamp
UUIDv7 identities before insertion.

Open editors also own a bounded, session-only block history keyed by stable
block id. Mica transactions record exact outer-block pre/post images; compound
cross-block operations remain one entry, while consecutive raw-source typing
groups for 750 ms. Undo/Redo re-scan the live document and replace only exact
expected block images, so unrelated note edits are never rolled back. The
controller retains at most 100 entries/8 MiB per editor and is deliberately
separate from the durable version ledger.

## Storage & versioning

- Current version stays inline (portable plain markdown). History lives in one **visible vault-relative folder**, defaulting to `mica-data/`. The portable vault-root `mica.json` selects that folder for both hosts; the selected folder's `root.json` identifies storage format 1 and the store UUID. The shared `objects/` pool contains verified full-BLAKE3-addressed immutable objects (plain Markdown through 4 KiB; gzip above it in every host). Independent note records under `notes/<safe-note-key>/` hold an append-only `ledger.jsonl` authoritative under `(ts, eid)` ordering, a `manifest.json` summary, and operation journals. A safe key is a domain-separated full hash of the original stable note identity; arbitrary identity text never becomes a path component. Note-scoped `object-aliases.json` resolves retained legacy short hashes against verified full objects without changing ledger or journal bytes. Legacy `add-version` rows retain hash lineage and append-only `replace-version` normalization. New `checkpoint` rows use a stable logical version ID plus content hash, parent version ID, optional restore source, and cause. `move-head`, `version-label`, and `version-visibility` target logical IDs, so identical content hashes remain distinct checkpoints and hidden versions retain their original lineage. The folded model keeps both the raw ledger HEAD and the effective visible HEAD: dirty checks and new checkpoint parentage use raw HEAD, while timeline display and explicit visible-Head comparison use effective HEAD. Effective visible parents and HEAD splice over hidden ancestors without changing live bytes or falsely dirtying a working copy that still matches a hidden raw HEAD. Conflicting IDs, absent/cross-block targets, inconsistent legacy replacements, or ambiguous hash references fail closed. Original events and objects remain immutable and readable. Note renames serialize with snapshots and refresh only the current path hint; history directories never follow note paths. Duplicate live note identities block writable bindings. The manifest refreshes on metadata-only maintenance without timestamp-only rewrites. UUIDs alone anchor block lineage. Note paths and block names are current non-versioned metadata, so the content ledger intentionally cannot reconstruct historical renames. Hosts recompute the plaintext hash on every object read/write, reject malformed identities and oversized/decompression-bomb objects, and share the same 128 MiB limit. Repair enumerates central note records by manifest identity and retains orphaned history for recovery. There is no shared-object deletion or garbage collection. The ledger, not a derived cache, is authoritative.
- Storage routing is owned by `mica.json`, with schema
  `{format:1,folder,storeId,previousFolder,initializing}`. `folder` is a
  validated visible vault-relative path. Missing nullable fields become null;
  missing `initializing` becomes false. A null `storeId` is valid only for an
  uninitialized active route with no existing store directory. First setup
  records a chosen UUID with `initializing:true` before creating directories,
  writes that exact UUID to the marker, then clears the flag through an exact
  locator guard. Only this recorded intent permits interrupted setup to
  resume with an absent or empty directory, or a marker with that UUID;
  unknown children remain a conflict. Non-null `previousFolder` records a
  pending move and requires the existing UUID and `initializing:false`.
  An unmarked preexisting directory, even an empty one, is not initialization
  intent. A custom route also rejects any competing reserved `mica-data` entry;
  relocation permits that entry only when it is the recorded source or target.
  Ordinary operations fail closed while initialization or a move is pending.
  Plugin routing initialization waits for `onLayoutReady`, so initial Vault
  discovery cannot be mistaken for missing storage. Runtime services register
  only after routing and settings settle, then refresh already-open views.
  Unload cancels deferred startup at recovery publication boundaries; any
  interrupted initialization or relocation retains its recorded recovery intent.
  Plugin preferences hold the requested location; `--store-dir` must agree with the
  active locator. Neither can select a competing store. **Apply after restart**
  validates and saves the request, then startup performs the move before the
  identity index, engine, bridge, or renderers start. CLI/watch writers must be
  stopped first. A guarded pending locator precedes the whole-folder move;
  verifying the destination UUID precedes activation. Objects, ledgers, aliases,
  manifests, and journals retain their bytes. Interrupted moves resume only
  when the recorded source/destination state identifies one matching store;
  conflicting copies remain untouched. Below, `<store>` denotes the selected
  folder.
- The plugin retains validated locator and marker file generations and checks
  their visible Vault identity, path, mtime and size after asynchronous I/O and
  inside publication callbacks. Plugin and CLI marker reads share a 4096-byte
  limit. An engine retains its startup root. Each live-note publication/rollback
  guard pins the selected `TFile` and path when captured; a route replacement or
  later file rename/replacement invalidates that guard. Owned initialization
  advances only its own verified generations; other pending intent remains
  blocked. Startup folder
  moves pin their source and destination markers at each publication boundary.
  Vault metadata cannot reveal every external write, and no adapter operation
  atomically compares the locator, marker and another file together.
- Legacy migrations additionally retain `<store>/notes/<note-key>/migration.json`, a shared
  plugin/CLI transaction record with schema
  `{format,status,note,original,migrated,events}`. `original` and `migrated`
  name verified whole-note objects; stable event ids make a `pending` record
  resumable after an ambiguous append, and `complete` preserves a durable
  recovery reference instead of turning successful migration evidence into an
  unreachable object.
- Logical-section history normalization retains a separate
  `<store>/notes/<note-key>/section-normalization.json` transaction record with exact
  pre/post whole-note hashes and stable `replace-version` events. The command
  writes and verifies immutable objects first, publishes a pending journal,
  compare-and-swaps the note, appends only missing events, verifies the folded
  result, and then marks the journal complete. It never repurposes the legacy
  migration record or refreshes the manifest.
- Prompt-collection consolidation retains
  `<store>/notes/<note-key>/tab-consolidation.json`. It replaces the selected live prompt
  collection with one fresh unnamed block, maps source blocks to tabs, and
  composes each source legacy version or identity-bearing checkpoint into a
  whole-target checkpoint while preserving source timestamps, labels,
  visibility, logical parents, objects, and ledger events. Top-level callouts
  and fenced code remain native leaves; only
  contiguous ordinary Markdown runs receive reversible `:::section` wrappers.
  Exact note and manifest generations make interrupted publication resumable.
  Completed-journal inspection validates the immutable original/result objects,
  recorded manifest and first ledger prefix containing its exact events. Later
  note edits, HEAD moves, metadata refreshes and identical event replays do not
  change that historical boundary. Retained path hints remain contained relative
  metadata independently of later storage-folder moves. Pending publication
  still requires the exact current note and manifest generations before
  completing a transaction.
- Native journal publishers share the existing append-only ledger lock with
  appenders and revalidate their retained route after acquiring it. New pending
  transactions claim the exact bytes observed during planning or absence.
  Completion requires a matching logical payload and fresh read-only checks of
  its source, events, objects and operation-specific result under the lock;
  same-state replays preserve existing bytes. A new claim still publishes pending
  when a completed predecessor has the same payload. Identical intervening byte
  cycles are not distinguished. Writers that bypass the lock and portable
  compare-to-rename races remain outside that cooperative guarantee.
- The managed root is visible because hidden dot-folders do not participate in the normal Vault event model and Obsidian Sync excludes them. Sync must include other file types for JSON/JSONL/gzip state. The selected folder and reserved default `mica-data` namespace are excluded from live-note scans, rendering mutations, snapshots, migration and watch, so object files never produce history of history. Git is an optional transport/backup tool and never selects the root.
- Snapshot-on-save is change-gated by a domain-separated, length-framed full BLAKE3 content signature (no structural snapshot storms or leaf-boundary collisions). Per-note plugin work is serialized; exact-content preconditions and guarded rollback protect the note when a ledger append fails. The CLI stages replacements beside their target, syncs them, atomically publishes them, and verifies the result. Append-only + content-addressed means Sync/git normally see additions rather than object rewrites.
- The editor and history use one streaming grammar. The editor builds the owned CST; snapshot checks borrow leaf spans as the parser advances. Presence stops at the first nonblank leaf (one forward pass at worst, bounded nesting, no line index). A signature collects only the `k` nonempty spans, sorts references in `O(k log k)` string comparisons and feeds their original bytes to the hash. Auxiliary space is `O(k)` plus bounded nesting, excluding the source copied across WASM. On a first automatic save, the Obsidian plugin checks presence before hashing raw bytes; the native CLI hashes before applying the snapshot policy. Both compare the exact hash against an existing head before reading its object or comparing signatures. Debounce handles belong only to pending plugin paths; admitted work continues in the per-file queue.
- Explicit snapshots return the block ids whose `checkpoint`/`move-head` pairs
  reached the ledger. A block status control targets only its own id; the
  command-palette action remains note-wide. Manifest refreshes and identity
  maintenance never count as saved versions. Revert-to-HEAD force-snapshots the
  exact working body first, then restores the prior verified head, making the
  discarded body recoverable. Restore-as-checkpoint creates a distinct forward
  checkpoint even when its object hash appeared earlier; Reset HEAD appends a
  logical head move to the selected checkpoint. Timeline removal and restoration
  append visibility events and never delete objects.

## Diff

The Rust `similar` crate provides char/word/line granularity, intra-line emphasis, grouped hunks, and unified patches. The plugin renders pairwise comparisons against one base. Inline and split layouts support intra-line refinement. Patch uses whole lines. The synchronous plugin path enforces combined-size, line-count, long-line, and granularity-specific budgets before preprocessing or diffing; larger comparisons are directed to the interruptible CLI. The timeline materializes at most 100 rows at once, and explicit base search replaces an unbounded menu.

Focused history inspection reuses the ordinary block renderer with an
inspection presentation contract that suppresses edit/copy/fold/drag chrome and
external navigation while leaving tab activation available. Auto comparison
resolves working copy → head, stored version → recorded parent, and root →
empty baseline; ordinary plugin and CLI snapshots persist the previous logical
HEAD as `parentVersionId`. Explicit Head never substitutes another version.

Each loaded version gets a linear `ScopeIndex`: exact source ranges,
kind/family/path/ancestry, parent and sibling context, normalized metadata,
structural shape, a polynomial rolling range hash backed by two `Uint32Array`
prefix tables, and neighbor fingerprints. Indexing is O(source units + CST
nodes). Adjacent parent→child transitions use indexed, capped candidate edges,
reciprocal one-to-one validation, and exact-byte verification. Unique exact
content, mapped parents, stable labels, structural shape, neighboring anchors,
and linear resemblance sketches can support a mapping. Candidate resemblance is
45% ordered token-trigram Dice, 25% token-frequency Dice, and 30% normalized
line-anchor Dice (short content falls back to token frequency); numeric
position, resemblance alone, or one weak neighbor cannot establish identity.
Adjacent section windows are indexed once
for split/combine recognition rather than rescanned per section. Unmatched
scopes become Added/Removed only when no plausible edge remains; duplicate or
empty ambiguities stay Needs matching.

Arbitrary comparisons route lazily through recorded parents and the nearest
common ancestor. At most two adjacent objects need loading for each streamed
transition; the 12-object/index/transition LRUs remain bounded, and traversal
stops at the first unsafe or unavailable edge. Interactive indexing is capped at
2 Mi UTF-16 code units; larger snapshots stay available to whole-block diff/CLI
paths. Ambiguous candidate materialization is capped at 64, with rendered
snapshot selection as the complete fallback. Manual pairings are scoped to one
modal, version pair, and selected locator. The inspection selection model keeps
up to eight scopes in source order, eliminates parent/descendant overlaps, and
builds one independently resolved, lazily rendered comparison row per scope. No
inner scope ids or historical rewrites are involved.

One comparison plan answers what the history window is comparing: a base, the
targets derived from the timeline selection, and an optional element scope.
Element focus and several-version comparison compose — each focused element owns
a row spanning every target. A picked version never becomes a column of itself;
it is reported as the base instead. Grid layouts cap at four columns and name
what they dropped, while stacked patches are uncapped. Rendering and copying
both walk the plan's ordered cells, so the clipboard cannot describe a different
comparison than the surface. Element names come from location, type, and
position among same-kind siblings, never from content: a leaf's label is its
first source line, which is neither stable nor able to tell siblings apart.

Very tall blocks register with one controller per actual scroll container. A
single status cluster is reparented between header, middle dock, and footer,
preventing duplicate Save/History controls. Reading view uses a zero-height
sticky host. Live Preview moves the same middle cluster into a stationary
CodeMirror-owned overlay, outside community-theme clipping and virtualized
widget geometry. Registration waits until a detached `WidgetType.toDOM` result
enters Obsidian’s live DOM, then binds explicitly to `.cm-scroller`. Managers
share scroll/resize observation, use a bounded timer fallback when animation
frames are throttled, and remove themselves with the render component.

The dock clipboard consumes the existing `ScopeIndex` rather than adding
another structural parser. One transient controller records automatic, focused,
or pinned intent. Automatic reading targeting samples a stable band after
scroll idle; the outermost tab or grid boundary owns that context, so parallel
cells are never guessed. Focus and Source-mode caret/selection may select a
deeper exact scope. Pinned locators reconcile conservatively through the same
scope resolver used by history, and copy reparses the current working source
immediately before projecting it. A stale or ambiguous locator fails closed;
there is no ancestor fallback. Mini-editor drafts are applied as one guarded
working-copy overlay before indexing and copying.

When a CodeMirror primary selection is inside a long raw fence in full Source
mode or exposed Live Preview source, a single per-editor companion dock listens
to the actual scroll DOM as well as CodeMirror viewport updates and uses the
same bounded scheduling fallback. It reads the current editor buffer as a
`WorkingCopyProvider`. Read-only history can inspect that buffer immediately.
Before Restore, branch-edit, or explicit Save mutates version state, the provider
flushes through `MarkdownView.save()` and verifies both the editor generation
and vault bytes; a concurrent edit cancels the mutation rather than operating on
stale source.

Dock action order, target mode, and floating surface are settings-backed. The
rendered and raw-source presenters share action IDs, scope labels, clipboard
projection, and pin state even though CodeMirror requires its own DOM host.
The traveling docks reserve their primary controls and send only eligible
actions that cannot fit to More. The shared strip uses the actual capped
surface width, retains configured action order and packing priorities, and
reflows the primary controls and More when they cannot share one row.
Theme/frosted/accent/custom treatments resolve through documented
`--mica-long-dock-*` variables and apply only while controls float.

## Clipboard projection

Every rendered structural unit exposes the same CST-backed copy path in Reading view and Live Preview. A pure TypeScript projection walks the selected exact CST once and retains source-aware authored/generated segments: syntax mode serializes stored Mica container lines; portable mode emits authored leaves with exact indentation, tabs, blank runs, trailing bytes, and line endings. Optional outer wrapping synthesizes a backtick fence longer than every inner run and deliberately omits source fence attributes so pasted blocks cannot duplicate identity. Content-scope numbering prefixes only authored physical lines while leaving generated directives/fences untouched; output-scope numbering runs after serialization and covers every line. Number width is computed once, blank authored lines count, and numbering remains continuous across semantic fragments. The projection is O(bytes) time and O(bytes) output space and never scrapes rendered DOM text.

## UI actions and settings

[Tab navigation](src/ui/tabNavigation.ts) searches titles and one-based `#number` positions in pages of 60. Groups with at least two tabs expose the picker independently of overflow. A side index is available for two or more tabs in a wide pane. Its rail is sticky within the owning group; the existing dock observer publishes one usable height per pane resize, and an inner capped tab or cell supplies its actual padded scrollport height through the shared size observer. One scrollport holds actual sibling tab controls and their indented CST-backed branches, rather than splitting the rail into two scrolling sections. Nested tab projections reuse the tab chip and menu lifecycle without taking on the real tab’s panel or drag identity. Disclosure overrides are view state scoped to the mounted source bytes. A changed block invalidates path-based overrides instead of assigning them to another tab. Both rendered modes provide navigation for identity-free blocks. Their bounded view state has no persistent fold hook or version chip. Scope dock visibility is selected by the pane scrollport; explicit focus or activation controls copy scope within that owner, never scroll geometry. Scope commands resolve against current exact CST content rather than rendered labels or stale positions. The rendered dock reuses the same picker with a source-ordered tab-only projection of the mounted CST; results use the Navigator’s reveal path, not a second structural selection or parse. A vertical wheel over an overflowing strip pans it only while there is room in that direction.

`ActionSpec` is the one typed definition used by responsive direct controls,
entity ellipsis menus, context menus, and keyboard-reachable paths. One shared
`ResizeObserver` fans width changes into local O(actions) packers; cached control
measurements are invalidated by theme, density, and toolbar changes. Direct
actions promote by bounded priority and retain source order, while drag and
editor line numbers stay pinned. Rendered entities construct only their local
action list, mount no document-wide listener, and dispose native menus/timers
with their render child. Optional hover-open has a short delay and leave grace,
checks fine-pointer capability at use time, and never replaces click/keyboard
behavior. Tabs keep activation/add/overflow direct.

Semantic section actions pass through one preference filter before either
responsive controls or context menus are built. Persisted
`hiddenSectionActions` stores grouped omissions (for example every contextual
`convert-*` action maps to `convert`) rather than a whitelist, so new action
types remain visible after upgrades. The filter is scoped to `sectionActions`;
drag and block/tab/grid/cell/editor commands never enter it.

[Settings persistence](src/settingsPersistence.ts) serializes writes per vault. Each submitted edit applies to the last accepted settings, not an arbitrary snapshot of the mutable UI. After a write fails, affected controls reflect accepted settings plus still-valid pending edits. The current session keeps its fold view, and rollback leaves newer live changes alone. An unrelated save does not resubmit the rejected edit.

`SETTING_LIFECYCLES` maps each persisted setting to runtime application, open-widget rerender, live toolbar repaint, read-at-use, next-open, next-startup, debouncer update, or storage relocation. The map is type-checked against `MicaSettings`, so a new preference cannot compile without a declared lifecycle. A History save-mode change updates the debouncer and repaints open widgets; rollback applies both again. Mounted toolbars subscribe to immutable configuration replacement and repaint their controls without replacing CodeMirror documents or undo history. Legacy duplicate custom-button ids are normalized deterministically once on load; existing buttons without a surface remain Markdown-only, while current configuration rejects empty names/templates and falls back safely for invalid icons.

## Section interaction

Stored content kind is source-derived (`markdown`, `callout`, or fenced `code`);
rendered/source is a separate view/edit axis and is never persisted as a
four-way mode enum. Explicit conversions use standard Markdown syntax and name
metadata loss in the Undo notice. Compatible prose, callouts, and fenced code expose a typed light-DOM combine contract. The pointer engine identifies candidates in the same block and promotes a central target only after a stationary dwell. Themes style the ready outline, tint, glow, plus, and motion through `--mica-combine-*` properties. The Rust reducer rechecks compatibility and both preimages before creating or extending a logical wrapper. Content keeps document order at the drop target, even when the source was earlier. Uncombining removes the wrapper in place; undoing the move restores its preimage.

## The standalone CLI

`crates/mica-cli` is a native binary over the same core: explicit `--vault DIR`
accepts an existing plain directory; automatic discovery recognizes the portable
`mica.json` locator, an Obsidian configuration marker, or the default
`mica-data/root.json`. `--store-dir FOLDER` is vault-relative and must agree with
an existing locator. Pending or inconsistent routing fails closed rather than
initializing another store. Shared Rust path and source-backed identity rules
select central storage independently of Git. Host
I/O is byte-compatible with the plugin (same paths,
same tab-indented manifest, same append-only ledger), the same snapshot gate,
and the same reducer for structural edits. Note, object, and manifest replacements
are guarded, atomic, and post-write verified; vault walks do not follow symlinks
outside the vault. Commands: ls/cat/set, tab/cell/
grid/mv, versions/show/diff/restore/reset-head/remove-versions/restore-versions/label, snapshot, watch (a polling
auto-snapshot daemon for when Obsidian is closed), migrate,
normalize-sections, consolidate-tabs, prepare, repair, doctor.
`normalize-sections` accepts a
note or directory; `--history` applies the same one-section wrapper to stored
versions through append-only replacement events, and `--dry-run` performs the
full validation without writes. `--json` everywhere for scripting. Exit codes: 1 I/O, 2 bad args,
3 not found, 4 corrupt state.
`consolidate-tabs` accepts the same note-or-directory scope and uses
`--history` to retain each source block's history in the fresh tabbed target.
Single-block notes keep their UUID and use append-only replacements when only
semantic leaf boundaries need correction.

`replace-version` and the identity-bearing checkpoint event family are
coordinated ledger-format upgrades. Readers fail closed on an unknown typed
event, but pre-upgrade binaries cannot interpret a future event they do not
know about. Every plugin and CLI instance on every device that can touch the
vault must therefore be upgraded before the first structural history
normalization or identity-bearing checkpoint operation.

## Scriptable API

The plugin exposes camelCase methods on `window.mica`. [The API implementation](src/api/mica.ts) defines their arguments and return types; [the README](README.md#scripting--ai-agents) has examples. `createBlockSource({name?, body})` returns a full UUIDv7-addressed block, validates the optional name through the core header writer, and sizes the outer fence above body backticks. Revert, branch edit, and label selectors resolve a stable checkpoint ID first, with a full content hash accepted only for a unique checkpoint. Diff and patch take two content hashes from that note’s history.

The file bridge dispatches named verbs with string arguments. For example, `block.source` calls the constructor, `block.apply` parses a serialized structural operation, and `versions.set-visible` accepts the visibility string before the IDs. `versions.visibility` remains an alias. The palette exposes a subset of workflows and a command to run one clipboard instruction, not an individual command for every method.

After layout readiness, the bridge serializes new create/modify events through a bounded queue. It checks the file generation and selected `<store>/bridge/inbox/` before dispatch. It replaces the executed bytes with a non-executable consumed marker and writes `<store>/bridge/outbox/<same-name>.json`. The marker retains the serialized reply if publishing the response fails. Newer content is preserved. Execution and marking are not one atomic transaction. The bridge needs a running plugin and a trusted inbox, not an HTTP server. This protocol is not evidence of device or Sync qualification.

## Build & distribution

[esbuild](esbuild.config.mjs) bundles `src/main.ts` into CommonJS `main.js` with the release WASM from `wasm-pack`. It externalizes Obsidian, Electron, and specific host-provided CodeMirror and Lezer packages, not every language package. The [release guide](RELEASING.md) separates source validation, desktop and touch-emulation qualification, provenance, immutable publication, Community acceptance, and installation. A source checkout is not a release installation.

## Load-bearing files

- Rust: [scanner](crates/mica-core/src/scanner.rs), [parser](crates/mica-core/src/parser.rs), [edit guards](crates/mica-core/src/edit.rs), [reducer](crates/mica-core/src/ops.rs), [versions](crates/mica-core/src/versions.rs), [checkpoints](crates/mica-core/src/checkpoints.rs), [store](crates/mica-core/src/store.rs), and [WASM exports](crates/mica-core/src/lib.rs).
- Plugin: [entry point](src/main.ts), [Live Preview](src/cm/micaLivePreview.ts), [Reading view](src/render/readingRenderer.ts), [block UI](src/ui/blockShell.ts), [view state](src/render/blockUiState.ts), [store routing](src/storage/location.ts), [store operations](src/storage/store.ts), [ledger](src/storage/ledger.ts), [version engine](src/version/engine.ts), and [reconciliation](src/identity/reconcile.ts).
- Native CLI: [arguments](crates/mica-cli/src/cli.rs) and [command dispatch](crates/mica-cli/src/commands.rs).

## Testing tiers

1. `cargo test --workspace --locked` exercises the core, CLI, integration, adversarial-depth/scaling, and documentation tests.
2. Build from the current source with `pnpm run build` before `pnpm run check` and `pnpm run smoke`. The Node smoke suite exercises WASM and guarded transformations, not a running Obsidian instance.
3. `pnpm run e2e` defaults to current stable Obsidian against a disposable vault. `pnpm run release:qualify` runs source validation, the whole current-stable desktop suite, and the dedicated phone touch suite on that same Obsidian app and installer. Earlier app/installer pairs and the former all-desktop spec replay under phone emulation are diagnostic only. These are explicit commands, not a scheduled native run. Emulation is not physical-mobile evidence.
4. `just e2e-cli` — contract checks via the official Obsidian CLI against a running app using a scratch note. Use a test vault. The script skips with instructions when the CLI isn't activated.
