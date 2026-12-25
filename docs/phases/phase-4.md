# Phase 4: Storage, sync and PWA (MVP release)

Status: **draft for the user's approval.** Sources:
- `docs/BUILD_PLAN.md`: "Decisions and defaults" (D1 to D3, D8, D9, and the open question "Which storage first?"); "Product scope" (Workspace, Saving and sync, Platform, Export); "Architecture" (State, the store/storage arrow); "Storage and sync"; "Phase 4"; "Testing and quality"; "Risks and mitigations"; "Claude Code execution plan".
- ADR-0001 (licence, Dexie, OpenSSL, Mycelium relicensing), ADR-0002 #13 (decoding), ADR-0003 #1 (invalid UTF-8 is left to Phase 4), ADR-0006 (Pages preview, base path, the service worker scope), ADR-0008 (one undo stack, preferences), ADR-0012 (update check), ADR-0013 (saving a new plan), ADR-0016 (test tiers, iPhone allowlist, CI rules, primitives), ADR-0017 (docs asset, to be precached), ADR-0018 (targets read on an old index, `changesSince`).
- `docs/phases/phase-3.md` (structure), `phase-3-gate.md` (open items), `phase-2.md` 18.10 (export in Phase 4), `phase-0-gate.md` (wasm code cache in Phase 4), `phase-2-polish.md` items 20 to 22, `docs/backlog.md`.
- Code: `src/lib/state/app.svelte.ts`, `storage.ts`, `src/lib/workspace/{workspace,paths,samples}.ts`, `src/lib/tjp/document.ts`, `src/engine/manifest.ts`, `src/lib/app/update-check.ts`, `public/manifest.webmanifest`, `astro.config.mjs`, `wrangler.jsonc`, `playwright.config.ts`, `scripts/ci/licenses.mjs`.

Section 18 lists the open questions, each with a recommended answer. Section 19 lists the conflicts with the build plan. This spec does not settle any of them silently.

## 1. Scope

The MVP is the build plan's "complete loop for one person": open a plan from a folder or GitHub, edit it, see the schedule and workload, and save it. It also has to survive a reload, work offline after one visit, and be installable. The Phase 4 gate is the MVP release.

| In scope | From |
| --- | --- |
| **Plans kept in the browser** (IndexedDB): every open plan is stored, autosaved and reopened after a reload. One tab owns a plan at a time | Phase 4 bullet 2 ("offline editing"); Architecture, State; ADR-0012 and ADR-0013 consequences |
| **Local folder**: open a folder and save in place where the File System Access API exists (Chromium). Elsewhere: open files, import a folder, export (download or share sheet) | Phase 4 bullet 1; Storage table; Product scope, Workspace (MVP) |
| **GitHub**: sign in, pick a repository, branch and folder, pull, commit and push, a generated commit message, and an offline queue | Phase 4 bullet 1; Saving and sync (MVP) |
| **Sync and conflicts**: three-way text merge, TJP-aware conflict hints, a conflict view, a schedule check before every commit | Phase 4 bullet 1; "Merging plans safely" |
| **Multi-file plans** (`include`d `.tji`) on every provider | Product scope, Workspace (MVP, include) |
| **Service worker and PWA**: precache, offline open, install, update flow, engine cache by content hash, persistent-storage request, the wasm code-cache spike | Phase 4 bullet 2; "Offline and caching"; phase-0 gate deviation 2 |
| **Security**: token storage and scopes, CSP and headers, no secrets in the repo or the bundle, a network allowlist | Implied by the GitHub provider; CLAUDE.md licensing |
| **The release**: an OpenSSL-free ruby.wasm, the licence checks clean, a deploy to the staging origin | Phase 4 gate; ADR-0001; ADR-0006 #3 |
| **Export**: copy the Gantt as PNG, and a CSV of tasks | Product scope, Export (MVP); phase-2 18.10 ("export in Phase 4 before the MVP release") |
| Phone, tablet and desktop layouts, light and dark, for every new UI | CLAUDE.md "Mobile counts" |

## 2. Non-goals

- **No OneDrive or Dropbox** in this gate. They come right after the MVP release, behind the same provider interface (18.1).
- **No GitLab or Bitbucket.** No schedule diff between branches and no pull requests (Later). Branches and past versions were moved into this phase on 2026-12-22 (section 44).
- **No real-time co-editing** (D9). Two devices meet only through the provider.
- **Files are not created or deleted from views** (amended 2026-11-23, section 21: "New file…" creates a `.tji`; nothing deletes or renames one). Edits never add or remove a file (`workspace.ts`). Phase 4 writes only the files that changed. The one exception is "Save to…", which writes every file of a plan that is not stored anywhere yet. Mainspring never deletes a file on a provider.
- **No schedule cache beyond ADR-0015** (amended 2026-12-17, section 35). Only stored plans and samples opened unchanged are cached, and only the engine's own result for identical text and build (and, for a plan whose `now` comes from the clock, the same day). A cached schedule is never synced, exported or committed, and is never shown for other text.
- **No templates gallery** (Phase 6 onboarding). "New plan…" stays as built (ADR-0013).
- **No change to `engine/tj/`, the bridge protocol or the edit API's intents.** Merges are text. A resolution is text, applied through `Workspace.apply` as one change.
- **No schedule outside the browser engine.** The schedule check is the app's own runner result for the exact text being committed.
- **Real devices.** The full real-device pass stays in Phase 6. A short release smoke is asked in 18.15.
- **No Lighthouse PWA score gate** (Phase 6).

## 3. Starting point

- **The workspace lives only in memory.**
  - It is seeded from bundled samples or "New plan…" (`app.svelte.ts` `#load`).
  - `dirty` makes `confirmSwitch` and `confirmReload` ask first.
  - The note says "Changes stay in this tab until saving arrives. Reloading the page discards them." (`strings.ts` 882). The landing copy says the same (`landing-copy-more.ts` 118, 156).
- **Persistence today** is UI preferences in `localStorage`, keyed per sample (`storage.ts`, ADR-0008 #3: "No plan text is ever stored").
- **Text fidelity.**
  - Files are decoded as UTF-8, with invalid bytes replaced and a BOM kept as U+FEFF (ADR-0002 #13).
  - Lines break on `\n` only, so CRLF round-trips (`document.ts`).
  - Paths are POSIX, relative to the workspace root. Includes resolve as TaskJuggler does, with `outside-workspace` and `not-found` (`paths.ts`).
  - `bridge-bom-invalid-utf8` cannot round-trip byte for byte (ADR-0003 #1).
- **History.** There is one undo stack per workspace. A change from outside the history clears both stacks (ADR-0008 #1). `Workspace.changesSince(version)` maps ranges across versions (ADR-0018).
- **PWA pieces.**
  - `public/manifest.webmanifest` exists (start `./app/`, scope `./`, icons). There is no service worker.
  - Builds are named, and `version.json` drives "New version · Reload" (ADR-0012 #6: Phase 4 reuses the signal).
  - The Pages preview runs under `/mainspring/`, so the service worker's scope and precache list must follow the base (ADR-0006).
- **Engine assets** (`ruby.<hash>.wasm.gz`, `tj-bundle.<hash>.json.gz`, `tj-docs.<hash>.json.gz`, `manifest.json`) are content-hashed and checked by SHA-256 in the worker (`manifest.ts`).
- **Not in the repo:** no Mycelium module (`auth`, `git`, `sync`, `store`), no Dexie, no git proxy configuration. `scripts/ci/licenses.mjs` fails a GPL-2.0-incompatible runtime dependency and reports OpenSSL inside ruby.wasm as its one embedded exception.
- **Budgets carried in.**
  - Visual-first first load: 329,562 of 340,000 bytes gzip.
  - **Text-first first load: 436,653 of 440,000, so about 3.3 KB of headroom.**
  - Total: 608,183 of 650,000.
  - The first schedule of a 200-task plan takes 4.6 to 5.1 s against 4 s (P3; "the wasm code cache is Phase 4").
  - CI takes 16 to 19 min (target waived 2026-11-23). The iPhone allowlist holds 5 of 6 entries.
- **Open from Phase 3:**
  - goldens provisional on Ruby 3.3.6;
  - real devices waived to Phase 6;
  - polish 20, 21 and 22;
  - "Find and replace offline on first use" (needs the precache);
  - Safari's failed-chunk retry.

## 4. What each platform can do

Stated plainly, because the UI must say where a plan really lives.

| Capability | Chrome, Edge (desktop) | Chrome Android | Safari macOS | Safari iOS and iPadOS | Firefox |
| --- | --- | --- | --- | --- | --- |
| Open a folder and save into it in place | Yes (File System Access) | The plan says 132+; unverified until Phase 6 (19.5) | No | **No** | No |
| Open files (a copy) | Yes | Yes | Yes | Yes: Files app, iCloud Drive, several files at once | Yes |
| Import a whole folder (a copy) | Yes | Unverified | Yes (`webkitdirectory`) | **No** | Yes |
| Keep plans in the app's own storage | Yes | Yes | Yes | Yes, but see eviction (9.5) | Yes |
| Export | Download `.tjp` or `.zip` | Download | Download | Share sheet ("Save to Files"), else download | Download |
| GitHub | Yes | Yes | Yes | Yes | Yes |
| Install | Install prompt | Install prompt | Add to Dock | Share, then Add to Home Screen (instructions only) | No (desktop) |
| Offline after one visit | Yes | Yes | Yes | Yes | Yes |

**On an iPhone or iPad, Mainspring cannot open a folder, cannot save back into a file you picked, and cannot see when another app changes a file.** It can open copies of files, keep plans in its own storage, export them through the share sheet, and sync with GitHub. GitHub is the recommended way to work on one plan from a phone and a computer. The UI never says "saved to your files" for a plan that is only in browser storage.

## 5. Module layout

```text
src/lib/storage/
  types.ts            # 6.1 provider contract, locations, errors (T3)
  codec.ts            # bytes <-> text, round-trip rules (6.2)
  idb.ts              # a small IndexedDB wrapper (no Dexie, 18.5)
  local-store.ts      # plans, files, sync bases, queue, conflicts, credentials (6.2)
  autosave.ts, lock.ts  # debounced writes; one owner tab per plan (Web Locks)
  folder.ts           # File System Access provider (7.2)
  import.ts, export-files.ts  # open files, import folder, export .tjp/.zip, share
  github/             # auth.ts, api.ts (REST), provider.ts, credentials.ts (7.3)
  net.ts              # fetch wrapper with the host allowlist (10.1)
  schedule-cache.ts   # last schedule per stored plan (ADR-0015, T28); lazy, loaded by the keeper
src/lib/sync/
  types.ts            # 6.3 status, controller (T3)
  merge.ts            # workspace three-way merge (6.4)
  controller.svelte.ts, queue.ts, check.ts, commit-message.ts   # 6.3, 6.5
src/lib/tjp/merge/    # hints.ts, refine.ts: grammar-aware conflicts (6.4)
src/lib/export/       # csv.ts, gantt-png.ts
src/pwa/sw.ts, src/pwa/messages.ts; scripts/astro-sw.mjs; src/lib/app/pwa.svelte.ts   # 6.6, 9
src/components/storage/   # PlanChooser, OpenFromGitHub, SignIn, SaveTo, Settings (lazy)
src/components/sync/      # SyncStatus (first load), SyncPanel, CommitSheet, ConflictView (lazy)
src/lib/strings-storage.ts, strings-sync.ts, strings-conflict.ts   # copy per lazy view
public/_headers; tests/fakes/github/**; tests/fixtures/storage/**
tests/e2e/{persist,folder,files-fallback,github,sync-two-devices,conflict,offline,pwa-update,csp,export}.spec.ts
```

Everything except `SyncStatus`, `autosave`, `idb`, `codec`, the restore path and the service worker registration loads lazily (12.1). Every `src/lib` module has its `*.test.ts` beside it.

## 6. Interfaces

The interface task (T3) merges these types and contract comments before any consumer is built (CLAUDE.md, 2026-11-13). The contract also lists the exact GitHub endpoints that the provider and the fake use (7.3), so the fake is never written against a guess.

### 6.1 Providers (`src/lib/storage/types.ts`)

```ts
export type WorkspaceId = string;                       // random, stable per stored plan
export type Location =
  | { kind: 'browser' }                                  // only in this browser's storage
  | { kind: 'folder'; handle: string; name: string }     // key of a stored FileSystemDirectoryHandle
  | { kind: 'github'; account: string; owner: string; repo: string; branch: string; dir: string };

/** Plan files only (.tjp, .tji), paths relative to the location's root. */
export interface RemoteSnapshot {
  readonly revision: string;     // github: commit sha; folder: fingerprint of names, sizes, mtimes
  readonly files: ReadonlyMap<WorkspacePath, Uint8Array>;
}
export interface WriteRequest {
  readonly base: string;                                   // the revision the change was made on
  readonly files: ReadonlyMap<WorkspacePath, Uint8Array>;  // changed or added files; never deletes
  readonly message: string | null;                         // required for github
  readonly parents?: readonly string[];                    // github merge commit (18.10)
}
export type WriteResult =
  | { status: 'written'; revision: string }
  | { status: 'moved'; head: string }          // someone else wrote first: pull, merge, try again
  | { status: 'failed'; error: StorageError };
export interface StorageError {
  kind: 'offline' | 'auth' | 'permission' | 'not-found' | 'quota' | 'rate-limited'
      | 'too-large' | 'unsupported' | 'server';
  retryAfterMs: number | null; detail: string;
}
export type Access = 'granted' | 'prompt' | 'signed-out' | 'denied';
export interface StorageProvider<L extends Location> {
  readonly kind: L['kind'];
  access(loc: L): Promise<Access>;
  /** Folder permission or sign-in; must run inside a user gesture. */
  requestAccess(loc: L): Promise<Access>;
  /** Cheap check of the current revision; null when the location is gone. */
  head(loc: L, signal?: AbortSignal): Promise<string | null>;
  read(loc: L, signal?: AbortSignal): Promise<RemoteSnapshot>;
  /** Conditional on `req.base`; never forces. github: one commit; folder: per file (7.2). */
  write(loc: L, req: WriteRequest, signal?: AbortSignal): Promise<WriteResult>;
}
```

Limits per plan: at most 200 plan files, 2 MB per file and 8 MB in all. Past them, the result is `too-large` with a sentence.

### 6.2 Codec and local store (`codec.ts`, `local-store.ts`)

```ts
/** ADR-0002 #13 decoding; `lossy` when invalid UTF-8 sequences were replaced. */
export function decodePlanFile(bytes: Uint8Array): { text: string; lossy: boolean };
/** UTF-8; U+FEFF and '\r' are kept, so every valid file round-trips byte for byte. */
export function encodePlanFile(text: string): Uint8Array;

export interface StoredPlan {
  readonly id: WorkspaceId; readonly name: string; readonly entry: WorkspacePath;
  readonly location: Location; readonly updatedAt: number;
  readonly from: { sample: SampleId } | { newPlan: true } | { opened: true };
}
export interface SyncBase {                  // the provider's text as last read or written
  readonly revision: string;
  readonly files: ReadonlyMap<WorkspacePath, string>;
  readonly lossy: ReadonlySet<WorkspacePath>;
  readonly summary: ScheduleSummary | null;  // for the commit message (6.5)
}
export interface PendingWrite {              // the sync queue, oldest first
  readonly id: string; readonly createdAt: number; readonly base: string;
  readonly files: ReadonlyMap<WorkspacePath, string>; readonly message: string | null;
  readonly checkedVersion: number;           // the workspace version the engine checked (6.5)
}
export interface LocalStore {
  plans(): Promise<readonly StoredPlan[]>;
  open(id: WorkspaceId): Promise<{ plan: StoredPlan; files: ReadonlyMap<WorkspacePath, string>;
    base: SyncBase | null; queue: readonly PendingWrite[]; conflict: StoredConflict | null } | null>;
  create(p: Omit<StoredPlan, 'id' | 'updatedAt'>, files: ReadonlyMap<WorkspacePath, string>,
    base: SyncBase | null): Promise<WorkspaceId>;
  /** Autosave: the whole text of each changed file, tagged with the workspace version. */
  saveFiles(id: WorkspaceId, files: ReadonlyMap<WorkspacePath, string>, version: number): Promise<void>;
  setBase(id: WorkspaceId, b: SyncBase): Promise<void>;
  enqueue(id: WorkspaceId, w: PendingWrite): Promise<void>;
  dequeue(id: WorkspaceId, writeId: string): Promise<void>;
  setConflict(id: WorkspaceId, c: StoredConflict | null): Promise<void>;
  remove(id: WorkspaceId): Promise<void>;      // asks first in the UI; offers Export
  estimate(): Promise<{ usage: number; quota: number; persisted: boolean }>;
}
/** One owner tab per plan (Web Locks). A second tab is offered "Open here instead". */
export function acquire(id: WorkspaceId): Promise<{ release(): void } | 'held-elsewhere'>;
```

The rules for writing:
- A file whose text equals its base text is never written.
- A `lossy` file that was changed asks before it is written (18.11).
- Credentials are kept in their own object store, never in `localStorage` (10.1).

### 6.3 Sync controller (`src/lib/sync/types.ts`)

```ts
export type SyncStatus =
  | { kind: 'browser-only'; savedAt: number | null }      // stored here, no provider
  | { kind: 'saved'; at: number; revision: string }
  | { kind: 'changes'; files: number }                    // not yet saved or committed
  | { kind: 'working'; what: 'saving' | 'committing' | 'pulling' | 'checking' }
  | { kind: 'queued'; writes: number; why: 'offline' | 'needs-access' | 'retrying'; retryAt: number | null }
  | { kind: 'conflict'; conflicts: number }
  | { kind: 'blocked'; errors: number }                   // the text to commit does not schedule
  | { kind: 'needs-access'; access: Access }
  | { kind: 'failed'; error: StorageError };
export interface SyncController {
  readonly status: SyncStatus;                            // runes state
  /** Folder: write. GitHub: commit (queued when offline). Browser-only: no-op, says so. */
  save(o?: { message?: string; anyway?: boolean }): Promise<SyncOutcome>;
  /** Pull, merge, then push the queue. Runs on open, on focus (at most once a minute), online, tap. */
  sync(): Promise<SyncOutcome>;
  resolve(r: readonly Resolution[]): Promise<SyncOutcome>;
  discardQueued(writeId: string): Promise<void>;          // asks first; the text stays in the workspace
}
```

### 6.4 Merge and hints (`src/lib/sync/merge.ts`, `src/lib/tjp/merge/`)

```ts
export type Files = ReadonlyMap<WorkspacePath, string>;
export interface WorkspaceMerge {
  readonly files: Files;                          // merged text; a file in conflict keeps ours
  readonly conflicts: readonly MergeConflict[];   // empty: clean
}
export function mergeWorkspace(base: Files, ours: Files, theirs: Files): WorkspaceMerge;

export interface Owner { kind: 'project' | 'task' | 'resource' | 'other'; id: string | null; name: string | null }
export type ConflictSubject =
  | { kind: 'attribute'; owner: Owner; attr: string }    // "effort of Build API"
  | { kind: 'block'; owner: Owner; change: 'deleted-ours' | 'deleted-theirs' | 'added-twice' | 'both-edited' }
  | { kind: 'file'; change: 'deleted-ours' | 'deleted-theirs' | 'added-twice' }
  | { kind: 'text' };                                     // outside any block: header, comments, macros
export interface MergeConflict {
  readonly id: string; readonly file: WorkspacePath; readonly subject: ConflictSubject;
  readonly base: string | null; readonly ours: string | null; readonly theirs: string | null;
  readonly at: SourceRange;                               // where it lands in the merged file
}
export type Resolution = { readonly conflict: string;
  readonly take: 'ours' | 'theirs' | 'both' | { readonly text: string } };
export function resolve(m: WorkspaceMerge, r: readonly Resolution[]): Files | { unresolved: readonly string[] };
```

The rules (T6, `grammar-specialist`):
1. **Per file, three-way on lines** with `node-diff3` (MIT, as Mycelium uses), splitting on `\n` only so `\r` is kept. A file present on one side only is taken as it is. A file deleted on one side and changed on the other is a `file` conflict.
2. **Grammar-aware refinement.** A conflicting hunk that falls inside one task, resource or project block is merged again statement by statement, using the Lezer tree of all three texts:
   - a statement changed on one side only merges cleanly;
   - the same statement changed differently on both sides becomes an `attribute` conflict;
   - identical changes merge cleanly.

   This is what turns "you changed effort to 5d, they changed it to 8d" into one conflict, and it keeps two edits to different attributes of one task from conflicting.
3. **`both`** is offered only where putting both in is meaningful: `text` hunks, and blocks added on both sides with different ids. A block added twice with the same id is a conflict, never a silent duplicate.
4. **Never auto-pick a side.** The merge resolves only what diff3 and rule 2 prove clean.
5. **Cost:** at most 50 ms p90 on desktop for `fedora-res`-sized files with 20 edits per side, and no task over 50 ms at 4x CPU (chunked by file).

### 6.5 Schedule check and commit message

```ts
// src/lib/workspace/schedule-runner.ts (addition; engine-specialist)
/** The first result for `version` or a later one, with the snapshot it scheduled. Never rejects. */
checked(version: number, signal?: AbortSignal): Promise<{ version: number; snapshot: WorkspaceSnapshot;
  ok: boolean; errors: readonly Diagnostic[] }>;

// src/lib/sync/commit-message.ts (grammar-specialist)
export interface ScheduleSummary {
  readonly finish: Minutes | null; readonly start: string; readonly zone: string | null;
  readonly tasks: ReadonlyMap<TaskId, { name: string; parent: TaskId | null; start: Minutes | null; end: Minutes | null }>;
  readonly booked: ReadonlyMap<ResourceId, number>;      // minutes, first active scenario
}
export function summarize(r: ScheduleResult, index: SymbolIndex): ScheduleSummary;
export function commitMessage(before: ScheduleSummary | null, after: ScheduleSummary,
  files: readonly WorkspacePath[]): { subject: string; body: string };
```

- **The check is the app's own runner.** A merge, a pull or a commit applies its text to the workspace, and the runner schedules it as it schedules any edit. A commit writes **exactly the snapshot of a version whose result is ok**. If the user types meanwhile, the newer version is checked first. So no extra engine request is needed, the latest-wins queue (ADR-0002 #3) is untouched, and nothing schedules outside the engine.
- **Blocking (18.9).** A merge whose result does not schedule, or whose dependency now points at a deleted task, cannot be committed. The errors are pinned to file and line as usual.
- **The message** is generated from `before` (the base's summary, captured when the base was synced) and `after`: tasks added, removed and moved (start or end changed), the finish before and after, and the people whose booked time changed. Dates use `Intl` in the plan's zone. Example: `Plan: 2 tasks added, 1 moved; finish 12 Mar -> 19 Mar 2027`, with the body listing the tasks and people. The user can edit it. The copy lives in `strings-sync.ts`. A base without a summary gives a message without the finish line.

### 6.6 Service worker messages (`src/pwa/messages.ts`)

```ts
export type ToServiceWorker = { type: 'skip-waiting' } | { type: 'status' };
export type FromServiceWorker = { type: 'status'; build: string; offlineReady: boolean;
  engine: { ruby: string; bundle: string; docs: string | null } | null };   // the cached hashes
export interface PwaState { offlineReady: boolean; updateWaiting: boolean; installable: boolean;
  installed: boolean; persisted: boolean | null }
```

### 6.7 App state additions (`app.svelte.ts`)

```ts
openStored(id: WorkspaceId): Promise<boolean>;
openFolder(): Promise<boolean>;                        // Chromium; needs a user gesture
openFiles(files: readonly File[]): Promise<boolean>;   // every browser; makes a browser-only plan
openGitHub(loc: Extract<Location, { kind: 'github' }>): Promise<boolean>;
saveTo(target: Location): Promise<SyncOutcome>;        // a browser-only plan, a sample copy, a new plan
readonly sync: SyncController | null;
readonly pwa: PwaState;
```

- `dirty` now means "has changes the provider does not have". Switching plans no longer asks, because nothing is lost: the plan stays stored.
- The "Changes stay in this tab" note is replaced by the location line (11.2).
- Preferences move from per-sample keys to per-plan keys (`ws:<id>`). Existing sample keys are read once as defaults (ADR-0008 #3 amendment, T1).

## 7. Providers

### 7.1 Browser storage (every browser)

- **Autosave.** Every opened plan is stored. Each change is written 400 ms after the last keystroke, in an idle task, and at once on `pagehide` or when the page is hidden. A save failure (quota, blocked storage) is a `failed` status with Export, never swallowed.
- **Restore.** On start, the last plan opens with its exact text, its sync base and its queue. The undo history starts empty, and the first undo says so.
- **One owner.** A second tab opening the same plan is told "This plan is open in another tab", with "Open here instead". The other tab then becomes read-only, with a note.
- **Samples (18.7).** A sample opens unstored. Its first edit stores a copy ("Tutorial (copy)"). The sample itself never changes.

### 7.2 Local folder (Chromium)

- **Open.** "Open folder…" calls `showDirectoryPicker({ mode: 'readwrite' })`. The plan files are listed. If the folder holds several `.tjp` files, the user is asked which plan to open, and the choice is remembered (19.7). The handle is stored in IndexedDB.
- **Reopen.** After a reload, `queryPermission` usually returns `prompt`. The status shows "Reconnect to folder plans" (a button, as a gesture is needed). Edits made meanwhile are autosaved and queued.
- **Save.** Each changed file is written with `createWritable` (Chromium writes a swap file and replaces the file on close).
  - Before writing, each file's size and `lastModified` are compared with what was last read or written. A difference whose text is not the base text means `moved`, and the change goes through the merge (8.2).
  - Several files are not written atomically. The queue keeps the set until every file is written, and the next attempt writes the rest.
  - Save behaviour per provider is 18.6.
- **External changes.** On focus and on `visibilitychange`, never by polling, changed files are read again.
  - With no local changes, the new text is applied as one undo step ("Reloaded from disk: plan.tji", 18.8).
  - With local changes, it is a three-way merge against the base.
- **Fallback where the API is missing** (Safari, Firefox, iOS):
  - "Open files…" (`<input type=file multiple accept=".tjp,.tji">`) and "Import folder…" (`webkitdirectory`, desktop only) make a browser-only plan.
  - "Export" downloads the entry file when the plan has one file, else a `.zip` (`fflate`, MIT). On iOS it uses the share sheet when `navigator.canShare({ files })` is true.
  - The location line says "Only in this browser on this device. Export or save to GitHub to keep a copy."

### 7.3 GitHub

**Sign-in options.** There is no backend of our own. GitHub's sign-in endpoints document no CORS support, and the web flow's token exchange needs the client secret. The REST API at `api.github.com` does allow CORS with a bearer token.

| Option | Server in the loop | Phones and installed apps | Scope | Effort | Verdict |
| --- | --- | --- | --- | --- | --- |
| A. Fine-grained personal token pasted by the user | None | Works, but copying a token on a phone is clumsy | One or more chosen repos; Contents read and write, Metadata read; the user sets the expiry | Small | Good as an advanced option; poor as the default |
| B. GitHub App, device flow (code shown, entered at github.com/login/device) | The existing worker relays two sign-in calls (no CORS). No secret for the exchange; refresh needs the secret, held by the worker | Robust: no redirect, so it works inside an iOS home-screen app | Per-repo install; token = the app's permissions intersected with the user's access; 8 h tokens with a refresh token | Medium | **Recommended default** |
| C. GitHub App, web flow with PKCE (the build plan's D3) | The worker exchanges the code with the secret | A redirect out of an installed iOS app can open in an in-app browser and fail to come back | As B | Medium, plus redirect state and callback URLs | Later, if users ask for it |
| D. OAuth App | As B or C | As B or C | Broad `repo` scope over every repository | Medium | Rejected (scope) |

The recommendation (18.2) is B as the default and A as "Use a token instead". A needs no worker at all, and it is also the fallback when the worker is down. Both feed the same token store and transport.

**Transport (18.3).** The REST Git Data API, called directly from the page (no proxy for plan content):

| Purpose | Endpoint |
| --- | --- |
| Who is signed in; installations; repositories | `GET /user`, `GET /user/installations`, `GET /user/installations/{id}/repositories` (A: `GET /user/repos`) |
| Head of the branch (with `If-None-Match`) | `GET /repos/{o}/{r}/git/ref/heads/{branch}` |
| The plan's files at a commit | `GET /repos/{o}/{r}/git/commits/{sha}`, `GET .../git/trees/{tree}?recursive=1` (only `dir`), `GET .../git/blobs/{sha}` |
| Commit | `POST .../git/blobs`, `POST .../git/trees` (`base_tree`), `POST .../git/commits` (one or two parents), `PATCH .../git/refs/heads/{branch}` with `force: false` |

- A ref update that is not a fast-forward returns 422, which is `moved`. There is never a force push.
- Rate limits: conditional requests answered 304 do not count. `rate-limited` waits for `retry-after` or `x-ratelimit-reset`.
- Every call goes through `net.ts` (10.1) on the main thread, not in a worker, so Playwright can route it on every browser (13.3).
- Committing to the branch that was opened is the only branch behaviour.

**Queue (offline).**
- A commit made offline is stored as a `PendingWrite` with its message and the checked snapshot.
- On reconnect (the `online` event, focus, then backoff of 5 s, 30 s, 2 min and 10 min), queued writes are committed in order on their base and the ref is fast-forwarded.
- If the remote moved, the queue's last snapshot is merged with the remote head (8.2), checked, and committed as a merge commit with both parents (18.10).

**New plans and samples.** "Save to GitHub…" writes every file into the chosen folder as one commit. If a file of that name already exists there, the user picks another folder or cancels. It never overwrites.

### 7.4 Multi-file plans

- The workspace root is the folder, or the repository's `dir`. Every `.tjp` and `.tji` file under it is read, within the limits of 6.1. Other files are never read or written.
- Includes resolve as today (`paths.ts`). An include that climbs above the root is `outside-workspace`, and a missing file is `not-found`. Both are diagnostics, not storage errors.
- Merges, writes and the commit message work per file. One commit carries every changed file.
- The two-device and round-trip fixtures include a three-file plan with nested directories (T20).

## 8. Sync, merge and conflicts

### 8.1 Never silent loss (invariants, each with a test in 13.1)

1. Local text is in the browser store before any network write, and before any merge result replaces it.
2. Remote or on-disk text never replaces local text that is not yet synced, except through a three-way merge.
3. A merge result is applied only when it is clean, or when every conflict is resolved. It is applied as one undo step (18.8).
4. Every write is conditional on its base (a ref update without force, or the folder check of 7.2).
5. Mainspring deletes nothing on a provider.
6. Discarding local changes or a queued write always asks first, and offers Export.
7. Two tabs never write the same stored plan (6.2 `acquire`).
8. Storage failures are shown, with Export, and never swallowed.

### 8.2 Pull and push

- **Pull.** If the remote moved:
  - with no local changes, its text is applied (one undo step) and becomes the base;
  - with local changes, the result is `mergeWorkspace(base, workspace now, remote)`. A clean merge is applied and the base moves to the remote head, while the local changes stay as changes. A merge with conflicts opens the conflict state (8.3).
- **Push.** After a pull, or a fast-forward, queued writes are committed once `checked()` passes for their snapshot.

### 8.3 What the user sees on a conflict

- **The status** reads "Conflict · 2" (icon and words). A strip says "GitHub has changes to the same tasks. Choose what to keep." with a Resolve button. A folder's strip says "on disk" instead.
- **The conflict view** (11.1):
  - **Header:** "2 conflicts with GitHub: commit 3f2a91b by its author, 10 min ago".
  - **One group per task or resource**, for example "Build API, effort": You `5d`, GitHub `8d`, before `3d`. The choices are **Keep mine**, **Take theirs**, and **Edit…**, which opens both texts in the editor.
  - **Text and block conflicts** show the two line blocks side by side (stacked on a phone), with the same choices, plus **Keep both** where 6.4 rule 3 allows it.
- **What it never does:**
  - **Later** closes the view and keeps your text, the queue and the stored conflict, and the badge stays.
  - **Download both versions** exports yours and theirs as a `.zip`.
  - Editing goes on while a conflict waits. On Apply, the merge is computed again from the current text, and earlier choices are kept where their subject still exists.
- **Apply and check** applies the resolved text (one undo step) and waits for the engine. Then **Commit merge** is enabled when the check is ok. When it is not, the errors are listed with "Show in text", and the status is `blocked`.

## 9. Offline and the PWA

### 9.1 Service worker (`src/pwa/sw.ts`, about 200 lines, hand-written; no Workbox)

- **Registration.** It registers from `<base>sw.js` with scope `<base>`, after the first schedule result, in an idle task. So first-open budgets are unchanged, and the engine files are taken from the HTTP cache rather than downloaded twice. The base path follows ADR-0006, and `test:base-path` extends to it.
- **Two caches.**
  - `mainspring-app-<buildId>` holds the pages (`/`, `/app/`), every `_astro` chunk (lazy views included, which fixes "Find and replace offline on first use" and the Safari failed-chunk case), fonts, icons, the web manifest and the engine `manifest.json`.
  - `mainspring-engine` holds the engine assets by content-hashed name: ruby, bundle and docs (ADR-0017).

  The precache list is generated at build time by `scripts/astro-sw.mjs` from `dist/` and baked into `sw.js`, with the build id of ADR-0012.
- **Fetch rules.**
  - Same-origin GET only.
  - Navigations get the cached shell (search ignored, so `?plan=` and test hooks still open it).
  - Hashed assets are cache-first.
  - `version.json` is network-only.
  - Everything else passes through. The service worker never touches `api.github.com` or the worker host.
- **Versioning.** On activate, older app caches are deleted. Engine entries that the new `manifest.json` does not name are deleted after the new ones verify. The worker's SHA-256 check stays the guard, so a corrupt cache entry fails the boot check and is fetched again.
- **Update flow (ADR-0012 #6).** A new service worker waits. The existing "New version · Reload" control appears. Reload sends `skip-waiting`, then reloads on `controllerchange`. It asks first only while a save or commit is in flight or the conflict view is open, because stored plans survive a reload. The `version.json` check stays and also calls `registration.update()`.
- **Offline readiness.** Settings show "Ready to work offline" once both caches are complete.

### 9.2 Install

- Chromium's `beforeinstallprompt` is kept and offered as "Install app" in the app menu and in Settings.
- iOS shows the Add to Home Screen steps.
- One dismissable hint appears after the first save. Nothing prompts on the first visit (18.21).

### 9.3 Wasm code cache (spike, T12)

The engine-specialist tries storing the decompressed `ruby.wasm` as an `application/wasm` response in `mainspring-engine` and compiling it with `WebAssembly.compileStreaming`, so that Chromium's code cache removes the compile on repeat visits (phase-0 deviation 2, P3). It is adopted only if:
- the repeat-visit first schedule of `gantt-200` gains at least 25% on desktop;
- the boot long task disappears;
- the extra about 30 MB of storage is acceptable on Pixel 7 emulation.

The SHA-256 check must stay (hash a tee of the stream).

**Result: adopted by the user on 2026-12-01** at a measured 23% against the 25% criterion (37.8% on a busy machine). The boot long task is gone (none in 19 of 19 quiet repeat visits), and the storage grows by 24 to 25 MB. The spike note is `docs/phases/phase-4-spike-t12.md`; the decision is the ADR-0020 amendment of 2026-12-01.
- Chromium only (the user, 2026-12-01, T12 review L1): WebKit has no wasm code cache and keeps the published file (9.4).
- Over the quota, the published file is kept, and the worker gunzips it as before (9.4).
- The worker's second fetch after a failed check is marked `?recheck` (T11's contract had `cache: 'reload'`, which Chromium also sets whenever its cache is off).
- The timing tier records the repeat visit and asserts no long task in a desktop repeat boot (`engine-repeat-visit.spec.ts`).

### 9.4 Quota, eviction and persistence

- **Expected use.**
  - The engine and app files take about 12 MB as published, plus plans (KBs to a few MB).
  - **Chromium (9.3 adopted).** The engine cache is about 31 MB: ruby.wasm uncompressed is 30.6 MB in place of 9.1 MB.
    - Chromium keeps about 4 MB of code cache beside it.
    - Altogether that is 24 to 25 MB more: 13.4 MB becomes 37.5 MB after the first repeat visit and 38.7 MB after three more, on Pixel 7 emulation.
  - **Safari and every iOS browser (WebKit).** The engine cache stays about 9.5 MB, as published (the user, 2026-12-01).
    - WebKit has no wasm code cache, so the uncompressed copy would cost about 21 MB for nothing.
    - The service worker tells the engines apart with `hasWasmCodeCache` (precache.ts).
    - An uncompressed copy a T12 build kept goes back to the published file at the next install.
- **Over the quota.** When the uncompressed write fails as over the quota, the published file is kept, so the app still opens offline, without the code cache. If nothing fits, the first install fails and Settings says the app is not available offline yet (review L5).
- `navigator.storage.persist()` is requested after the first save of a plan or after install, never on the first visit. Settings show the result, usage and quota.
- **Eviction.** A marker in both `localStorage` and IndexedDB records that plans exist. If the store is empty while the marker says otherwise, the app says plainly that the browser cleared its stored plans and points to GitHub or Export. WebKit may clear a site's storage after seven days of browser use without a visit, and a Home Screen app is counted separately. Plans in browser storage on iOS are therefore described as "in this browser", and GitHub is recommended.

## 10. Security, privacy and licensing

### 10.1 Tokens and network

- **Tokens** live in IndexedDB (`credentials`), one record per account: kind (`app` or `token`), token, refresh token, expiry, login and permissions.
  - Never in `localStorage`, URLs, logs, error reports or toasts.
  - "Sign out" deletes them. For the GitHub App, the user is linked to GitHub's settings to revoke the app.
  - Session-only sign-in is an option (18.2).
- **Scopes.** App: Contents read and write, Metadata read, installed on chosen repos only. Since 2026-12-22 (user) the app also asks for Issues read and write, for ADR-0021; nothing uses it yet. Token: Contents and Metadata, and the copy says which to tick.
- **Network allowlist.** `net.ts` sends a token only to `https://api.github.com`, and sign-in calls only to the configured worker host. Any other host is refused in code.
- **No secrets in the repo or the bundle.**
  - The GitHub App's client id is public and may be in the bundle. No client secret is made (ADR-0019 #2, amended 2026-12-22).
  - A `check` job step (`scripts/ci/secret-scan.mjs`) fails on token-like strings (`ghp_`, `gho_`, `ghu_`, `ghs_`, `github_pat_`, private-key headers) in the repo and in `dist/`.
  - CI uses fakes only (13.3).
- **What tokens are as safe as.** Any script on the origin can read IndexedDB, so tokens are as safe as the origin. The protection is CSP, no third-party scripts, and short-lived app tokens. The settings copy says the token stays on this device.

### 10.2 CSP and headers

- **Cloudflare** (`public/_headers`, static assets):
  - `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self' https://api.github.com https://<worker host>; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
  - `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, and a restrictive `Permissions-Policy`.
- **Pages** cannot set headers, so the app page carries the same policy in a `<meta>` tag, without `frame-ancestors`.
- **What T19 measures first:**
  - whether Astro inlines scripts, which then need hashes (Astro's own CSP support if the pinned version has it, else a build step);
  - whether `style-src` can drop `'unsafe-inline'`.
- `csp.spec.ts` fails on any `securitypolicyviolation` event across a full open, edit, sync and offline run.

### 10.3 Licences of proposed runtime code (checked by `scripts/ci/licenses.mjs` at the pinned versions)

| Package | Use | Licence | Status |
| --- | --- | --- | --- |
| `node-diff3` | Line merge | MIT | Allowed |
| `fflate` | Export `.zip` | MIT | Allowed |
| (none) | IndexedDB: a small own wrapper | | Dexie (Apache-2.0) is not used (18.5) |
| (none) | Service worker | | Workbox not needed |
| `isomorphic-git`, `@isomorphic-git/lightning-fs` | Only if 18.3 chooses git transport | MIT | Allowed |
| `fake-indexeddb` | Unit tests only | Apache-2.0 | Allowed: dev only, not shipped (ADR-0001) |
| Mycelium modules | Only after the audit (T2) | Must be relicensed GPL-2.0-or-later | ADR-0001 |

## 11. UI and layouts

### 11.1 Where things live

| Piece | Desktop (1024 px and up) | Tablet (600 to 1023 px) | Phone (under 600 px) |
| --- | --- | --- | --- |
| Sync status | Top bar, beside the plan chip: an icon and a short label ("Saved", "3 changes", "Offline · 2 waiting", "Conflict"); a fixed slot so nothing shifts | As desktop | Top bar icon with a state dot; the label is in its accessible name and the sheet |
| Sync panel | Popover (T25 `Popover`): where the plan lives, last saved or synced, Save, Commit or Sync, queue, Export, Settings | Bottom `Sheet` | `Sheet` at half height |
| Commit | Dialog: the generated message (editable), the changed files, the schedule check line, Commit (enabled once checked) | `Sheet` | `Sheet`, full height |
| Conflict view | Large dialog, groups by task, Mine and Theirs side by side | `Sheet`, full height | `Sheet`, full height, Mine above Theirs, 44 px choices |
| Plan chooser | Menu from the plan chip: "Your plans" (name, location badge, status), Open folder… (Chromium), Open files…, Import folder…, Open from GitHub…, New plan…, Samples | As desktop | Full-height `Sheet` |
| Open from GitHub | Dialog: sign in (device code with Copy and Open GitHub; or token), repository, branch (default preselected), folder, plan | `Sheet` | `Sheet`, full height |
| Settings | Dialog: Storage (where, usage, persistence), GitHub account, Install, Offline readiness, Save behaviour | `Sheet` | `Sheet`, full height |

- Keys: Ctrl/Cmd+S saves (folder), opens Commit (GitHub), or says where a browser-only plan is, with Save to….
- Only the T25 primitives are used (Sheet, Menu, Select, Popover, roving grid focus). A change to a primitive runs its contract spec (ADR-0016 #3).

### 11.2 Copy

- `strings.ts` holds only the status control and the location line (first load).
- `strings-storage.ts`, `strings-sync.ts` and `strings-conflict.ts` hold the rest.
- Locations read as:
  - "Only in this browser";
  - "Folder plans on this computer";
  - "GitHub: owner/repo, main, plans/".
- The landing page's "changes stay in your browser tab" copy changes with T25 (the landing-copy test stays).
- Polish 22 ("No problems" beside Health findings) is reworded in T14, which owns the status files.

## 12. Performance and accessibility budgets

### 12.1 Bundle

- Phase 4 adds **at most 3,000 bytes gzip to each first load**: the status control, autosave, the IndexedDB wrapper, the codec, the restore path and service worker registration.
- Everything else is lazy: providers, merge, sync, the conflict view, the chooser, settings and export.
- Text-first headroom is about 3.3 KB, so the user is asked before any cap changes (18.16).
- `js-sizes.mjs` gets caps for the new chunks and fails a first load that fetches them. `sw.js` is reported separately and not counted in the first load.

### 12.2 Timings (desktop enforced as regression catchers in the timing tier; phones recorded, ADR-0016)

| Measure | Target |
| --- | --- |
| Autosave write | Within 1 s of the last change; no task over 50 ms on `fedora-res`, also at 4x CPU |
| Reload to plan shown (outline from the index) | At most 100 ms more than opening the same sample today |
| Folder save of `fedora-res` (all files changed) | Under 300 ms on desktop |
| Merge and hints (6.4 rule 5) | No step over 12.5 ms desktop and no task over 50 ms at 4x; the whole merge 50 ms p90 desktop when clean, 75 ms p90 with a conflict (user, 2026-12-02, after T23's quiet-machine numbers) |
| Conflict view open, 50 conflicts | Under 300 ms desktop; at most 1,800 DOM nodes on Pixel 7 (enforced, deterministic; was 800, raised by the user on 2026-12-02: 33 nodes per conflict, opening in 72 to 298 ms) |
| Offline open, desktop, from cache | App shell under 1.5 s; engine ready under 4 s (build plan budgets) |
| First open online | Unchanged: the service worker registers after the first result |

### 12.3 Accessibility (WCAG 2.2 AA)

- **The status control** has a name that states the state ("Sync status: Saved", "Sync status: 3 changes"); where the plan lives and when it was last saved are in its panel (amended 2026-12-02).
- **Announcements** are polite and throttled: autosave is never announced; queued, conflict, blocked and failed states are announced once each.
- **The conflict view.** Each conflict is a labelled group (a `section` with a heading, and a `radiogroup` named for the conflict, such as "effort of Build API") with Keep mine, Take theirs and Edit. The focus starts on the view's heading, which says how many conflicts there are. Mine and theirs are told apart by words, not colour alone (amended 2026-12-02).
- **Keyboard and targets.** Every flow works by keyboard, including the device-code Copy and the token field (a masked text field, so password managers leave it alone, with show and hide; a screen-reader check is on the real-device smoke) (amended 2026-12-02). Targets are 44 x 44 px on a coarse pointer.
- **axe** runs on every new state, light and dark, on desktop, Pixel 7 and iPhone 14.

## 13. Tests and CI

### 13.1 Unit and property (Vitest, fast-check)

| Module | Tests |
| --- | --- |
| `storage/codec` | Property: `encode(decode(b)) = b` for valid UTF-8 (BOM, CRLF, lone `\r`, astral characters); `decode(encode(s)) = s` for well-formed strings; `bridge-bom-invalid-utf8` is `lossy` |
| Round-trip over the corpus | Every golden and storage fixture: read through each provider (folder on an in-memory handle, GitHub on the fake, browser store), save, read again: **identical bytes**. Open then save with no edit writes nothing |
| `local-store`, `autosave`, `lock` | `fake-indexeddb`: open, restore, queue order, quota error surfaced, eviction marker, a second owner refused |
| `sync/merge`, `tjp/merge` | Laws: `merge(b,o,b)=o`, `merge(b,b,t)=t`, `merge(b,x,x)=x`, conflicts symmetric under swapping sides. **Commutation property:** random edit-API intents A and B (the fidelity arbitraries) on different tasks of one plan give a clean merge equal to applying B on top of A. The same attribute changed both ways gives one `attribute` conflict naming it. Every one-side change is in a clean result |
| Merged plans schedule | The fidelity harness (wasm in Node): merges of disjoint intents schedule with no new errors; 100 cases on push, 2,000 nightly |
| `sync/queue`, controller | **Model test** (fast-check commands): edit, save, offline, online, remote push, sync, resolve, reload. Invariants of 8.1; nothing reaches the fake remote without a passing check; after a clean sync both sides are byte-equal |
| `github/*` | Every endpoint against the fake; 401 (expired, refresh), 403 and 429 (rate limit), 422 (moved), network failure; refusal of other hosts |
| `commit-message` | Added, removed, moved, finish delta, load changes; zone display; no base summary |
| `export/csv` | Columns, quoting, multi-file plans |
| SW logic | Precache list generation (every `dist` file, base path); cache pruning; fetch rules as pure functions |

### 13.2 End to end (desktop Chrome, Pixel 7, iPhone 14; merge tier unless marked)

- `persist.spec.ts`: edit, reload, same text; a sample's first edit makes a copy; two tabs (the owner prompt).
- `folder.spec.ts`: Chromium, through a picker stand-in (13.4): open, save, external change (reload and merge), reconnect after a reload.
- `files-fallback.spec.ts`: every project. Open files, import, export (download; share stubbed where `canShare` exists).
- `github.spec.ts`: device-flow sign-in and the token path against the fake, pick a repo, commit with the generated message, offline queue then push, `rate-limited` and `auth` states.
- `conflict.spec.ts`: an attribute conflict, Keep mine and Take theirs, Later then resume, Download both, a merge that does not schedule (blocked, then fixed and committed).
- `sync-two-devices.spec.ts`: the gate spec (16.1).
- `offline.spec.ts` and `pwa-update.spec.ts`: the gate spec (16.2); an update waiting, then Reload.
- `csp.spec.ts`, `export.spec.ts`, axe in every new state, screenshots of every state (light and dark, desktop, tablet and both phones) in `docs/phases/screenshots/phase-4/`.

### 13.3 A fake GitHub, and no real network in CI

- **`tests/fakes/github/`** is one in-memory implementation of the 7.3 endpoints: repos, refs, commits, trees, blobs, ETags, rate-limit headers, the device flow and the worker relay.
  - It exposes `handle(Request): Promise<Response>`.
  - It has test controls: push as another device, fail the next call, expire the token.
- **Unit tests** pass it as `fetch`.
- **Playwright** wires it with `context.route('https://api.github.com/**')` and the worker host. One fake instance is shared by both contexts of the two-device spec, because route handlers run in the test process.
- **Drift guard.** A unit test validates the fake's responses against GitHub's published OpenAPI description, for the endpoints used. It is a dev-only download, pinned and cached in CI.
- **A network guard fixture** fails any test that requests a host other than the local server.
- The real GitHub is exercised only by the user's staging smoke (18.15).

### 13.4 WebKit and the allowlist (ADR-0016)

- **Feature detection, not skips.**
  - On iPhone 14 the folder spec asserts the fallback branch: no "Open folder", while Open files, Export and the "Only in this browser" line are present.
  - On Chromium, `showDirectoryPicker` is replaced by an init script that returns a subdirectory of `navigator.storage.getDirectory()` (a real handle). The permission methods are stubbed to `granted` or `prompt` to test Reconnect.
- **Service workers.** The default e2e projects set `serviceWorkers: 'block'`, so routing and caching never interfere. Only `offline` and `pwa-update` allow them, and they do not route GitHub.
- **If Playwright's WebKit cannot run the offline spec**, it gets one allowlist entry with its reason (`webkit-sw`), which makes 6 of 6. No other new entry is allowed.

### 13.5 CI changes

| Job | Change |
| --- | --- |
| `check` | New unit and property tests; `secret-scan.mjs`; `licenses.mjs` with no embedded exception after T13 |
| `fidelity` | The merged-plan family (13.1) |
| `golden` | Re-run on the OpenSSL-free ruby.wasm (T13) |
| `e2e` | New specs on the existing matrix, small plans from `tests/fixtures/ui/` and `storage/` (ADR-0016 #4); service-worker specs in their own shard |
| `base-path` | The service worker registers under `/mainspring/`, then offline open |
| `gates` | JS sizes with the new chunk caps |
| `deploy-staging.yml` | New: `wrangler deploy` to the staging origin from a green `main` commit, then a smoke run against it (open, schedule, offline) |

Locally, run only the checks for what changed. Push in batches; CI is the gate.

## 14. Tasks

Every task runs in its own worktree, and its report includes end-to-end evidence.
- **Storage, merge, sync, the GitHub provider, the service worker and the OpenSSL-free engine** (T4 to T8, T11, T13) get a `reviewer` pass with a reproduction: the model test, the two-device spec, an offline run, or golden parity.
- **UI tasks** get one review before merge.
- A few-line fix is made in the main session.

| # | Task | Owner | Files | Depends on |
| --- | --- | --- | --- | --- |
| T1 | ADR-0019 (storage, sync, auth, transport, merge policy, bytes) and ADR-0020 (PWA, CSP, release), plus ADR-0001 and ADR-0008 amendments, from the answers to 18 | **User** decides; `docs-writer` formats | `docs/decisions/0019-*.md`, `0020-*.md` | Answers |
| T2 | Mycelium audit, only if 18.4 says copy: sole authorship, dependencies' licences, fit to section 6 | Main session with the **user** | Read-only | T1 |
| T3 | **Interface PR, types and contracts only** (6.1 to 6.7, the endpoint list of 7.3). Merged before any consumer | `engine-specialist` (storage, provider, `checked`, PWA); `grammar-specialist` (sync, merge, hints, summary) | `src/lib/storage/types.ts`, `src/lib/sync/types.ts`, `src/lib/tjp/merge/types.ts`, `src/pwa/messages.ts`, runner contract comment | T1 |
| T4 | Codec, IndexedDB wrapper, local store, autosave, restore, owner lock, eviction marker, the samples rule | `engine-specialist` | `src/lib/storage/{codec,idb,local-store,autosave,lock}.ts`, `app.svelte.ts` | T3 |
| T5 | Folder provider, external changes, open files, import, export, share | `engine-specialist` | `src/lib/storage/{folder,import,export-files}.ts` | T4 |
| T6 | Workspace merge, TJP hints and refinement, `resolve` | `grammar-specialist` | `src/lib/sync/merge.ts`, `src/lib/tjp/merge/**` | T3 |
| T7 | Sync controller, queue, pull and push, `checked()` in the runner, summary and commit message | `grammar-specialist`; `engine-specialist` for `checked()` | `src/lib/sync/**`, `schedule-runner.ts` | T4, T6 |
| T8 | GitHub provider: auth (18.2), credentials, REST transport, listing, rate limits, `net.ts` | `engine-specialist` | `src/lib/storage/github/**`, `net.ts` | T3; T9 alongside |
| T9 | Fake GitHub, OpenAPI drift test, network guard | `test-writer` | `tests/fakes/github/**`, `tests/e2e/lib/network-guard.ts` | T3 |
| T10 | Register the "Mainspring" GitHub App (Contents read and write, Metadata read, device flow on), worker relay routes and secret, `ALLOWED_ORIGINS` for staging and Pages | **User**; main session writes the checklist | `phase-4-t10-github-app.md`; the rest is outside the repo | T1; before the staging smoke |
| T11 | Service worker, precache integration, engine cache, update flow, install plumbing, persistence request, offline readiness | `engine-specialist` | `src/pwa/sw.ts`, `scripts/astro-sw.mjs`, `src/lib/app/pwa.svelte.ts`, `astro.config.mjs` | T3 |
| T12 | Wasm code-cache spike (9.3); adopt only on the numbers | `engine-specialist` | `src/engine/**`, `src/pwa/sw.ts` | T11 |
| T13 | OpenSSL-free ruby.wasm: a reproducible build recipe, the bundle on it, golden parity, sizes and timings, notices, licence exception removed | `engine-specialist`; `reviewer` with parity | `engine/ruby-wasm/**`, `engine/build-bundle.mjs`, `THIRD_PARTY_NOTICES.md`, `scripts/ci/licenses.mjs` | 18.13 |
| T14 | Sync status, Sync panel, Commit sheet, queue and blocked states, location line, polish 22 | `ui-builder` | `src/components/sync/**`, `status.ts`, `strings*.ts` | T4 (browser states); T7 |
| T15 | Plan chooser, open and Save to… flows, sign-in and repo pick, reconnect | `ui-builder` | `src/components/storage/**`, `PlanChip.svelte` | T4, T5, T8 |
| T16 | Conflict view (8.3) | `ui-builder` | `src/components/sync/ConflictView*.svelte` | T6, T7 |
| T17 | Settings, install hint and iOS steps, update Reload via the service worker | `ui-builder` | `src/components/storage/Settings*.svelte` | T8, T11 |
| T18 | Export: Gantt PNG, tasks CSV (phase-2 18.10) | `ui-builder` | `src/lib/export/**`, Gantt toolbar menu | None |
| T19 | CSP and headers, inline-script hashes if needed, secret scan | `engine-specialist` | `public/_headers`, `src/layouts/**`, `scripts/ci/secret-scan.mjs` | T8, T11 |
| T20 | Storage fixtures (BOM, CRLF, invalid bytes, three files in nested folders) and two-device scenario plans, from 13.1 and 16.1 | `fixture-maker` | `tests/fixtures/storage/**` | T3 |
| T21 | Unit and property tests (13.1), alongside each task | `test-writer` | Beside each module | Per module |
| T22 | E2E specs (13.2), gate specs, screenshots | `test-writer` | `tests/e2e/**` | T14 to T17 |
| T23 | Perf and a11y audit (12) | `perf-a11y-auditor` | Perf and a11y specs, fixes | T14 to T17 |
| T24 | CI changes (13.5; done, the staging deploy waits: 18.14) | `test-writer`; main session for deploy; `engine-specialist` reviews golden | `.github/workflows/*.yml` | As suites land |
| T25 | Help page "Where your plans live", README, changelog, notices, landing copy | `docs-writer` | `docs/**`, `src/lib/landing-copy*.ts` | T15, T13 |
| T26 | Staging release and gate evidence | Main session; `test-runner`; **user** (Cloudflare, smoke) | `docs/phases/phase-4-gate.md` | All |

### 14.1 Waves (at most three tracks at once)

| Wave | Track A (UI) | Track B (engine-specialist) | Track C (grammar-specialist, then UI) |
| --- | --- | --- | --- |
| 0 | User answers section 18; T1; T10 and T2 start (user) | | |
| 1 | T18 export | T13 feasibility: the build boots and parity holds | T3 with B's part (short, merged first); T20 alongside |
| 2 | Polish 20 and 21 (main session), T18 finish | T4 | T6 |
| 3 | T14 (browser-only states first) | T5 | T7 |
| 4 | T15 (folder, files) | T8, with T9 alongside | T16 (second `ui-builder`; grammar work done) |
| 5 | T15 (GitHub), T14 (commit, queue) | T11, then T12 | T17 |
| 6 | T22 gate specs on the running UI | T13 finish, T19 | T23 |
| 7 | T21 to T24 complete; T25; T26; stop for approval | | |
| 7a | T28 (last-schedule cache), after the CI fix and the two Nightly engine bugs, before T24 and T26 (user, 2026-12-17) | | |

## 15. Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Lost work from a bad merge, a second tab or a failed write | Severe: trust | The 8.1 invariants, each tested; model test; Web Locks; reviewer with reproduction |
| A merge that parses but means something else | Wrong plan committed | Hints per task; schedule check before every commit; the commit message shows the finish delta |
| False conflicts from line-based diff3 inside one block | Annoying conflicts | Statement-level refinement (6.4 rule 2); the commutation property |
| OAuth redirect inside an iOS home-screen app | Sign-in fails on iPhone | Device flow (no redirect); token option |
| The worker cannot be changed in time (D3 belongs to Mycelium) | No app sign-in | Token option works without it; T10 early |
| The fake drifts from GitHub | Green CI, broken staging | OpenAPI validation; the user's staging smoke |
| Text-first JS headroom (3.3 KB) | Cap failure | 3 KB budget, lazy everything else, ask before a cap change |
| The OpenSSL-free build is hard (toolchain, extensions) | Release slips | Feasibility in wave 1; ADR-acceptance is the stated alternative (18.13) |
| The service worker serves a stale or mixed build | Broken app after deploy | Per-build app cache, engine by hash, hash checks in the worker, update flow test |
| Safari eviction of browser-only plans | Lost plans on iOS | Plain copy, persistence request, eviction notice, GitHub recommended, Export |
| WebKit cannot run the offline spec in Playwright | Gate on two projects | One allowlist entry with its reason; desktop and Pixel 7 still gate; the user's phone smoke |
| CI time grows | Slower loop (waived target) | Small plans; service-worker specs in their own shard; 18.19 |
| Tokens readable by script on the origin | Account exposure | CSP, no third-party scripts, short-lived app tokens, minimal scopes, allowlist |

## 16. Gate acceptance criteria

Copied word for word from the plan:

> Gate: end-to-end tests edit the same plan on two simulated devices, merge, and produce a valid schedule; the app opens and schedules offline after one visit; MVP release deployed to the staging origin.

### 16.1 Criterion 1: "end-to-end tests edit the same plan on two simulated devices, merge, and produce a valid schedule"

- **How it is shown.** `sync-two-devices.spec.ts` in CI on the gate commit, on desktop, Pixel 7 and iPhone 14. Each test makes two browser contexts with separate storage: "device A", the project's device, and "device B", a second context. Both use one fake GitHub.
  1. Both open the same three-file plan (T20) from the fake repo.
  2. A changes `effort` of task X and commits. B, offline, changes `allocate` of X and adds a task in an included file, then goes online and syncs. The merge must be clean, attribute-level in X.
  3. B's app schedules the merged text and commits a merge commit. Then A pulls.
  4. **Valid schedule:** the result has `ok: true` and no error messages, and it equals the result of a Node wasm schedule of the expected merged text (the oracle, as in Phase 3's gate). Both devices hold byte-identical files, which equal the fake remote's.
  5. **Conflict case:** both change X's `effort`. The conflict view shows one attribute conflict, Take theirs is chosen, and the steps of 4 follow.
  6. **Blocked case:** A deletes task T, and B adds `depends` on T. The commit is blocked with the engine error pinned. B removes the dependency in the text and commits.
- **Evidence:** CI run link; per project, the three cases with the merged bytes' SHA-256 and the oracle comparison (`test-results/sync-two-devices.json`); phone and desktop screenshots of the conflict view and the blocked state.

### 16.2 Criterion 2: "the app opens and schedules offline after one visit"

- **How it is shown.** `offline.spec.ts` on the production build, with service workers allowed.
  1. One online visit to `/app/`, until "Ready to work offline".
  2. `context.setOffline(true)`, the page closed, and a new page opened at the start URL.
  3. The app opens from the cache, the engine boots from the cache, and the last plan shows and schedules ("Scheduled").
  4. An edit reschedules. A reload, still offline, keeps the edit.
  5. A commit is queued. Back online, it is pushed to the fake.

  It runs on desktop, Pixel 7 and iPhone 14 (13.4), and under `/mainspring/` in `base-path`.
- **Evidence:** CI run link; timings from cache for the shell, engine ready and first result (`test-results/offline.json`); screenshots of the offline state and Settings "Ready to work offline" on both phones.

### 16.3 Criterion 3: "MVP release deployed to the staging origin"

- **How it is shown.** `deploy-staging.yml` deploys the gate commit. The smoke run against the staging URL (open, schedule, offline) passes, and `version.json` there names the gate commit's build. The release checklist below is complete.
- **Release checklist** (18.13 to 18.15):
  - ruby.wasm without OpenSSL, golden parity green on it;
  - `licenses.mjs` with no embedded exception;
  - `THIRD_PARTY_NOTICES.md` updated;
  - no Apache-2.0 runtime dependency;
  - any copied Mycelium code relicensed;
  - CSP and headers live (checked with `curl -I`);
  - secret scan clean;
  - the GitHub App and worker configured for the staging origin;
  - goldens on Ruby 3.4, and the user's real-device smoke, if 18.15 is accepted.
- **Evidence:** staging URL, the deploy run link, `curl -I` headers, the checklist with links, and the user's smoke notes.

### 16.4 Phase deliverables (plan bullets, verbatim)

| Plan bullet | Demonstration |
| --- | --- |
| "Local folders and GitHub first; then OneDrive and Dropbox. TJP-aware conflict view; schedule check before commit; generated commit messages." | `folder`, `files-fallback`, `github`, `conflict` specs; 16.1; `commit-message` unit tests and a commit screenshot. OneDrive and Dropbox: 18.1 |
| "Service worker, install prompt, offline editing with a sync queue." | 16.2; `pwa-update.spec.ts`; install entry screenshots (Chromium prompt, iOS steps); the queue model test |

The gate also records: JS sizes; 12.2 timings; the code-cache spike result; the OpenSSL-free engine's sizes, boot time and golden parity; the iPhone allowlist count; CI wall time; and the state of polish items 20 to 22.

## 17. Evidence files

- `docs/phases/phase-4-gate.md`, opening with the ADR-0016 status line.
- `docs/phases/screenshots/phase-4/*.png`.
- `test-results/{sync-two-devices,offline,js-sizes}.json`.
- ADR-0019 and ADR-0020, plus the ADR-0001 and ADR-0008 amendments.

## 18. Open questions for the user

| # | Question | Recommendation | Blocks |
| --- | --- | --- | --- |
| 18.1 | MVP scope, and OneDrive and Dropbox (bullet: "then OneDrive and Dropbox") | MVP = browser storage, local folder, GitHub. OneDrive and Dropbox follow right after the release as a short Phase 4b with its own spec, on the same interface, before Phase 5 | Scope |
| 18.2 | GitHub sign-in (7.3) | A "Mainspring" GitHub App, installed per repo, with the device flow relayed by the existing worker and tokens refreshed through it. Also "Use a token instead" (fine-grained, no worker). Signed in on this device by default, with a session-only option. Web flow with PKCE later | T8, T10 |
| 18.3 | Transport: REST Git Data API from the page, or isomorphic-git through the git proxy (D3, tech stack) | REST: plan content never passes through a proxy, no clone on phones, atomic commits by ref update, a smaller lazy chunk and a simpler fake. isomorphic-git can return for GitLab or Bitbucket behind the same interface | T3, T8 |
| 18.4 | Copy Mycelium's modules (D2)? | Do not copy wholesale. After T2 confirms sole authorship, reuse only pieces that fit section 6 (likely diff3 helpers), relicensed GPL-2.0-or-later | T2 |
| 18.5 | Dexie (Apache-2.0, ADR-0001) | Not used: a small own IndexedDB wrapper. Close the ADR-0001 issue | T4 |
| 18.6 | Saving per provider | Browser storage autosaves always. Folder: explicit Save (Ctrl/Cmd+S), with "Save to the folder automatically" as an opt-in setting. GitHub: explicit Commit, queued offline | T7, T14 |
| 18.7 | Samples and the first plan on start | A sample opens unstored; its first edit stores "Tutorial (copy)". New plans are stored at once. On start, the last plan opens | T4, T15 |
| 18.8 | Undo after pulled or reloaded text | One labelled undo step ("Merged changes from GitHub", "Reloaded from disk"); the stacks are kept. This amends ADR-0008 #1, since the change goes through `apply` | T7 |
| 18.9 | Schedule check strictness | A merge that does not schedule cannot be committed (no override). An ordinary commit of a plan with engine errors needs a confirmation naming the errors ("Commit anyway"). Saving to the browser or a folder is never blocked | T7, T14 |
| 18.10 | History shape | Queued commits stay separate commits. Fast-forward when possible, else a merge commit with both parents. Never a force push | T7, T8 |
| 18.11 | Invalid UTF-8 on save (ADR-0003 #1) | Unchanged files are never written. A changed file that had invalid bytes asks first: "plan.tji will be saved with replacement characters where it had bytes that are not UTF-8" | T4 |
| 18.12 | Last-schedule cache for instant open (build plan, State) | **Decided 2026-12-17 (user):** in Phase 4 as T28. Reuse only for the same text, the same engine build and, for a plan whose `now` comes from the clock, the same day (ADR-0015, section 35) | T28 |
| 18.13 | **The release and OpenSSL (ADR-0001)** | Build ruby.wasm without the openssl extension (T13, feasibility in wave 1) and ship only that build, on staging and on Pages. Accepting OpenSSL by ADR is the fallback, not recommended | T13, gate |
| 18.14 | Which origin is "staging" | Cloudflare static assets (`wrangler.jsonc`) on a staging hostname you choose; the Pages preview stays a preview. You provide the Cloudflare account and hostname | T10, T24, T26 |
| 18.15 | Release items left open from Phase 3 | Re-record the goldens on Ruby 3.4 before the release. A 15-minute real-device smoke by you on staging (iPhone home-screen app, Android Chrome: open, edit, commit, offline). The full device pass stays in Phase 6 | T26 |
| 18.16 | First-load bytes | At most 3,000 bytes gzip added to each first load, everything else lazy; ask before any cap change | T4, T14 |
| 18.17 | Owners (the agent table names no storage owner) | Store, providers, service worker and engine work: `engine-specialist`. Merge, hints and sync core: `grammar-specialist` | Tasks |
| 18.18 | Polish items 20, 21, 22 | 22 inside T14 (same files). 20 and 21 fixed in the main session in wave 2 as bugs | Waves |
| 18.19 | CI time | New specs on small plans, service-worker specs in their own shard; the target stays waived; report if the gate run passes 22 min | T24 |
| 18.20 | Export (phase-2 18.10) | In Phase 4: copy the Gantt's visible range as PNG in the current theme, and a tasks CSV (id, name, start, end, effort, people, complete) | T18 |
| 18.21 | Install prompt | "Install app" in the menu and Settings, one dismissable hint after the first save, the iOS steps; nothing on the first visit | T17 |
| 18.22 | A folder or repo folder with several `.tjp` files | Ask which plan, remember it per location; the full "plan picker per folder" stays v1 | T15 |

## 19. Conflicts and ambiguities

1. **"Then OneDrive and Dropbox"** is in the Phase 4 bullet, but the open question says "right after", the Product scope puts them in v1, and the gate does not name them (18.1).
2. **Pull, three-way merge and the conflict view** are in Product scope's v1 column, but the Phase 4 bullet and gate require them. This spec follows the phase.
3. **D2, D3 and the tech stack** (copy Mycelium's modules "unchanged", isomorphic-git, lightning-fs, Dexie, PKCE through the worker) conflict with ADR-0001 (Dexie is Apache-2.0; relicensing) and with the recommendations of 18.2 to 18.5. The caller's "no backend" also differs from D3, which keeps the worker. This spec uses it only for sign-in.
4. **The Storage table's "GitHub (also GitLab, Bitbucket)"**: Phase 4 does GitHub only.
5. **"Chrome Android 132+"** for folders cannot be checked under Pixel 7 emulation, which is desktop Chromium and always has the API. It is unverified until Phase 6.
6. **"Dexie caches … the last schedule per plan, so a reopened plan shows instantly before the engine finishes"** (State). Settled by ADR-0015: IndexedDB without Dexie (ADR-0019 #5), and on a hit the engine does not schedule at all (user, 2026-12-17).
7. **"Recent workspaces" and "plan picker per folder"** are v1, but persistence needs a "Your plans" list and folders need an entry choice. Both are minimal here (18.22).
8. **"The staging origin"** is defined nowhere (18.14). A deploy there is a release, which ADR-0001 blocks until OpenSSL is gone (18.13).
9. **Export** is MVP and was moved to Phase 4 by phase-2 18.10, but it is not in the Phase 4 bullets (18.20).
10. **"New plan from templates"** (MVP Workspace) is left to Phase 6's onboarding.
11. **The testing table's "real-device pass before each release"** conflicts with the Phase 6 waiver for an MVP release (18.15).
12. **ADR-0008 #3, `storage.ts`** ("No plan text is ever stored") and ADR-0012's "Unsaved edits are still lost on reload" stop being true. This needs amendments (T1).
13. **ADR-0003 #1** leaves invalid bytes on save to Phase 4 (18.11).
14. **The Storage table's "Detect external changes on focus by modified time"** is followed, plus a content comparison so that a touch with no change does not prompt.
15. **"Schedule check before commit"** is stated for every commit, but "Merging plans safely" blocks only after a merge (18.9).

## 20. Decisions (user, 2026-11-23)

The user approved this spec with every section 18 recommendation, except:

- **18.14 Staging origin: GitHub Pages for now** (the existing Pages site, ADR-0006), possibly a Cloudflare
  domain later. Consequences:
  - 16.3's "staging origin" is the Pages site; the deploy is the existing Pages workflow from `main`, and
    `deploy-staging.yml` is not written until the user moves to Cloudflare.
  - Headers: Pages cannot set them, so the policy of 10.2 ships as the `<meta>` tag (no `frame-ancestors`,
    no `Referrer-Policy` header; the page sets `<meta name="referrer" content="no-referrer">`). The release
    checklist's "`curl -I` headers" item becomes "the served page carries the CSP `<meta>` and
    `csp.spec.ts` passes under `/mainspring/`". `public/_headers` is still written (T19), so a later move
    to Cloudflare needs no code change.
  - T10: the GitHub App's device-flow relay still needs the worker; `ALLOWED_ORIGINS` names the Pages
    origin. The worker's host is the user's choice at T10.
- **18.2 GitHub sign-in:** as recommended: the "Mainspring" GitHub App with the device flow relayed by the
  worker, plus "Use a token instead" (fine-grained, no worker).
- **18.15 Release items:** both accepted: the user re-records the goldens on Ruby 3.4 before the release,
  and does a 15-minute real-device smoke on the Pages site (iPhone home-screen app, Android Chrome).

## 21. Amendment: New file (user, 2026-11-23)

The user asked for a way to split a plan into files from the app, for example a file for the people or
for one part of the project. Before this, a second file could only arrive by opening a folder or a
repository that already had one.

- **What it does.** "New file…" in the file switcher (a "+" after the tabs; an entry beside the select on
  phones) opens a sheet (the shared Sheet primitive) with:
  - **Name**: a workspace path ending in `.tji` (`paths.ts` rules; folders allowed, as `parts/build.tji`);
    refused with a sentence when it is invalid or already exists.
  - **What it is for**: "People and settings" or "Tasks". This only decides where the `include` line
    goes in the entry file, because TaskJuggler reads in order and a task's `allocate` needs its person
    declared first: people and settings go after the project header and any includes already there,
    but before the first of those includes whose file (or anything it includes) declares or
    supplements a task, or might (a file-level macro call, a name written as a macro) — amended
    2026-11-30 from T27a and its review; tasks go at the end of the file.
  The app then creates the file, inserts `include "<name>"` in the entry `.tjp`, and opens the new file in
  the editor.
- **Rules.**
  - The `include` line is an ordinary edit through the edit API: a new intent `addInclude`, a minimal
    text patch with its inverse, refused (`text-only`, `already-set`) like the other intents. It needs a
    fidelity family and an engine test (the plan still schedules with the empty file included). This is
    the one exception to section 2's "no change to the edit API's intents".
  - Creating the file is a workspace operation (`Workspace.addFile`), not an undo step. Undo removes the
    `include` line; the file stays in the workspace and the switcher marks it "Not included" (the
    workspace already parses files outside the include graph). So nothing is ever deleted, in the app or
    on a provider.
  - No delete and no rename of files from the app. An include inside a task body, or from a `.tji`, is
    still written as text.
  - Storage: a new file is stored and saved like a changed one (browser storage at once; the folder's
    Save writes it; a GitHub commit adds it). The contracts of 6 already carry added files.
  - The views do not change where they write: a person added in a view still goes where the edit API
    puts it today. Moving people into the new file is cut and paste in the text.
- **Tests.** Unit: name validation, the `addInclude` placement for both kinds on plans with and without
  includes, the inverse. Fidelity family for `addInclude`. E2E on a small plan, on desktop, Pixel 7 and
  iPhone 14: create a people file, type a resource into it, the schedule and the Resources view show
  it; undo marks the file "Not included"; after T4, a reload keeps both files. axe on the sheet; phone
  and desktop screenshots.

| # | Task | Owner | Files | Depends on |
| --- | --- | --- | --- | --- |
| T27a | `addInclude` intent, `Workspace.addFile`, name validation, fidelity family, engine test | `grammar-specialist`; `reviewer` with an engine reproduction | `src/lib/tjp/edit/include-add.ts`, `types.ts`, `src/lib/workspace/workspace.ts`, `tests/fidelity/families/**` | T3; before T7 in track C |
| T27b | "New file…" in the file switcher, the dialog (`NewFileDialog.svelte`, `NewFileForm.svelte`: a Popover on desktop, a Sheet on phones and tablets, section 28), the "Not included" mark on `.tji` files no include reads (other `.tjp` files are other plans, not listed), strings | `ui-builder` | `FileSwitcher.svelte`, `src/components/storage/NewFileSheet.svelte`, `strings*.ts` | T27a; with T15 |

## 22. Amendments from T3 (the interface PR, 2026-11-23)

The settled contracts are in `src/lib/storage/{types,store-types}.ts`, `src/lib/storage/github/{endpoints,schemas}.ts`,
`src/lib/sync/types.ts`, `src/lib/tjp/merge/types.ts`, `src/lib/workspace/run-types.ts`, `src/pwa/messages.ts` and
`src/lib/state/app-storage.ts`. Where they differ from section 6, the contract files win. The differences:

- **A file deleted on the remote is kept** (review decision; 8.1 #5 and section 21). The merge never drops a file
  that only one side deleted: unchanged on the other side, it is kept with its base text and the merge is clean;
  changed, it is a `file` conflict. The sync base lists such files (`SyncBase.kept`) and does not write them back
  while their text is unchanged; a changed one is added again and the Commit sheet names it (`CommitDraft.readded`).
  If its `include` line went with it, the switcher shows it as "Not included". Only a file deleted on both sides
  leaves the result.
- **Merge (6.4).** `mergeWorkspace` takes a fourth parameter, `MergeContext { includes }` (ours' include graph), and
  `mergeFile` is the per-file unit so the controller can split the work. Refinement also runs at a file's top
  level. Conflict ids come from the file, the subject, the region's range in the base and its text on theirs, so
  they survive a merge computed again from newer local text and change when theirs moves. `MergeConflict.both`
  says whether "Keep both" is allowed; `atOurs` is where "Edit…" opens.
- **13.1's commutation property** leaves out two adds at the same place in the same parent: by rule 3 that is a
  conflict offering Keep both, not a clean merge (T21).
- **Applying pulled text (18.8).** After autosave has finished: files the workspace lacks are added with
  `Workspace.addFile(path, text)` outside the undo step; everything else is one `Workspace.apply` with a label;
  `'stale'` means merge again; `saveFiles` finishes before `setBase`. So `Workspace.addFile` (T27a) takes the
  file's text, not only an empty file.
- **History (18.10).** Queued commits are chained through `WriteResult.moved.commit`. A merge commit writes a
  checked workspace version; `sync()` makes it unasked only when no local changes follow the queue, otherwise it
  waits for `save()`.
- **Status order (6.3).** A store failure outranks everything; then working, conflict, blocked, provider failure,
  queued (also when it waits for access), needs-access, changes, saved or browser-only.
- **Saving to a folder never waits for or asks about the schedule check** (18.9).
- **Additions to 6.1 and 6.2:** `RemoteSnapshot.author` and `at`; `StorageFailure` for `head` and `read`; limits of
  2 MiB per file and 8 MiB per plan; `PendingWrite.changed` and `summary`; `StoredConflict` (theirs as text, the
  user's choices; the merge is recomputed); `LocalStore.cleared()`; the plan lock's `steal` and `lost`;
  `CredentialStore.accounts()` without tokens; the `branches` endpoint; the sign-in relay paths, which T10
  confirms.
- **Summary (6.5).** `summarize` takes the index of the checked snapshot itself, never the published index
  (ADR-0018). `ScheduleCheck` carries the record and a failure.

## 23. Amendments from the T6 review (user, 2026-11-23)

- **Additive statements merge automatically.** Two sides that each add a different `depends`, `allocate`,
  `flags`, `booking` or another statement TaskJuggler accumulates, to the same task or resource, merge with
  no conflict, ours first. Two sides changing the same existing line differently still conflict. This
  widens 8's rule 3.
- **A single-valued attribute added on both sides at different lines is a conflict** (it merged cleanly
  and the later one silently won): the merge keeps a table of repeatable and single-valued statements.
- **The merge budget (12, rule 5)** is: no single step over 50 ms at 4x CPU, and the whole merge at most
  50 ms p90 on `fedora-res` on desktop. `mergeFile` is resumable, and `MergeContext` may carry ours' trees.
- **13.1's "merged plans schedule" property** also requires no new warnings relative to the two sides.

## 24. Amendment: first-load bytes (user, 2026-11-23)

Export (540 B) and browser storage (2,268 B) used 2,808 of 12.1's 3,000 bytes, with the status control
(T14), the service worker registration (T11) and the chooser (T15) still to come. The user raised both
numbers: Phase 4 may add **at most 6,000 bytes gzip to each first load** (was 3,000; 18.16), and the
Text-first cap is **445,000** bytes gzip (was 440,000; `scripts/js-sizes.mjs`). The Visual-first cap stays
340,000. The restore path is a lazy chunk (`plan-keeper`), fetched only when a plan is kept or restored; a
returning visit's bytes are measured by `js-sizes --serve` and reported. The perf audit (T23) looks for
cuts in the first loads.

## 25. Amendments from T14 part one and T5 (2026-11-24)

- **Phone top bar (user).** The brand mark is hidden on phones, to give the plan title room beside the
  sync status control. It stays on tablet and desktop.
- **Label threshold (11.1).** The sync status control shows icon and label from a top-bar width of about
  1,360 px; narrower desktops (1280 and 1366 px laptops) show the icon only, because the label does not fit
  beside the other controls. "Changes not kept" is always also said in words by the notice under the top bar.
- **Folder writes compare content.** Just before a file is overwritten, it is read again and compared with
  what was read as the base; a difference is `moved` and the file is not written. Stamps (size and
  modified time) alone cannot see an edit of the same size within one tick of a coarse file system clock.
- **Save to… a folder** needs a folder with no plan files in it, and never writes over an existing file,
  whatever the letter case of its name.
- **No temporary controls.** T5's provider ships without controls in the production UI; T15 adds the real
  buttons for Open folder, Open files, Save to… and Export, so every picker opens from a real tap.

## 26. Decisions on resuming (user, 2026-11-30)

- **A merged plan with something new is "needs review" (amends 18.9).** When a merge is clean as text but
  the merged plan's schedule has an error or warning beyond what ours and theirs had (by level and id:
  count(merged) > max(0, count(ours) + count(theirs) − count(base)); the floor keeps a warning both
  sides fixed from reading as new; amended 2026-11-30 after the T7 review), sync stops before committing and shows the
  new messages with both sides' edits. A new error blocks the commit until the text is fixed; new warnings
  can be accepted with one tap. This is the caller's half of the merge contract (types.ts G3), built in T7
  and shown by T14 part two and T16.
- **The merge budget is per step (amends 12 and section 23).** No single step of a merge over 50 ms at 4x
  CPU (12.5 ms on desktop); there is no whole-merge figure. A merge runs on sync, not on a keystroke.
- **The nightly "merged plans schedule" property** fails only on what the merge guarantees (types.ts G1
  and G2: a value said twice in one block, a declaration twice, two orders of typed edits scheduling
  differently); other new engine messages are G3's, counted and reported, not failed.

## 27. First-load bytes are governed by caps, not an allowance (user, 2026-11-30)

The per-phase allowance of 12.1 and section 24 is dropped. A few kilobytes of first-load JavaScript cost
tens of milliseconds at most (about 50 ms per 10 KB on a slow 4G link, a few ms to parse on a mid-range
phone), against an app shell measured at 0.3 to 0.4 s and an engine of 7 to 9 MB that loads after it. The
caps stay as alarms for a large jump: Visual-first at most **360,000** bytes gzip, Text-first at most
**470,000** (`scripts/js-sizes.mjs`; 350,000 and 455,000 until 2026-12-17, when the user raised them: a few hundred bytes cost a millisecond or two, so small fixes need no sign-off under the caps, 18.16). Views and rarely used features still load lazily, and the named lazy
chunks keep their caps. Phase 6 measures real start-up time on phones and trims if the shell budget (under
1.5 s) is at risk.

## 28. Tablets use bottom sheets (user, 2026-11-30)

On a tablet both the plan chooser and the Sync panel are bottom sheets, as on phones; desktop keeps
popovers. This amends 11.1, where the chooser was "as desktop" on a tablet and the Sync panel a sheet.

## 29. Amendments from T14 part two (2026-12-01)

- **The Commit sheet is the shared modal bottom `Sheet` on every layout** (full height on a phone), as the
  New plan sheet is. 11.1's desktop "Dialog" is this sheet, centred at 40 rem; there is no separate dialog
  primitive. It is opened by `AppState.commitOpen` (the panel's Commit…, Ctrl or Cmd+S on a GitHub plan, and
  T16's "Commit merge"). The conflict view is asked for through `AppState.conflictOpen`; T16 mounts it.
- **"Commit anyway" (18.9).** An ordinary commit of a plan with engine errors lists the errors in the sheet and
  its button reads "Commit anyway"; that press is the confirmation (the controller's `confirm` is answered at
  once with `anyway` when it names only what the sheet showed). Files with bytes that are not UTF-8 always
  ask in the sheet (18.11). A merge that does not schedule has no commit button.
- **Needs review (26)** is shown in the panel (the new messages, what each side changed under a disclosure,
  and "Accept the warning and commit") and in the Commit sheet; a new error lists the errors with "Show in
  text" and offers no commit. Once the text is fixed the merge is committed as an ordinary commit on top of the
  remote head (a merge commit with two parents only when commits were queued, 18.10).
- **Discarding a queued commit** asks in its row, with "Keep it" focused and "Export plan files" offered (8.1 #6).
- **Reconnect** calls the controller's `reconnect()` (a folder's permission, or a GitHub token refresh). Signing in
  again after a revoked token is T15's; until then the panel says "Still not connected".
- **Ctrl or Cmd+S** saves a folder, opens Commit on GitHub, and opens the Sync panel otherwise (a plan only in
  this browser, a sample, a read-only tab, and every state that needs the person first).
- **The Saving row** of the panel says how the plan reaches its place, including a folder's "Automatically" when
  its `autoSave` is on (the setting itself is T17's).
- **The Commit sheet commits what it shows (review B1).** Its draft is for one workspace version; when the text
  moves while it is open (a field applied, an undo, a sync's merge) a new draft is taken, and at Commit the
  version is checked and passed to `save({ version })`, which answers `changed` and writes nothing when the text
  is another one. A message the person edited is kept. Ctrl+Z and Ctrl+Y inside the Commit sheet do not act
  on the plan behind it (other sheets keep them: the Project sheet's buttons edit the plan). The errors or warnings are listed above the message (18.9). The panel's one-tap
  accept hands a file with bytes that are not UTF-8 to the sheet, which asks (`AppState.commitAsk`).

## 30. Amendments from T16 (the conflict view, 2026-12-01)

- **The view is the shared modal bottom `Sheet`, `large`** (a new optional prop: 64 rem wide, full height on a
  tablet and a phone, up to 88% of the screen on a desktop), mounted by the status control beside the Commit
  sheet and opened by `AppState.conflictOpen`. `AppState.conflictViewOpen` is now a getter on `conflictOpen`,
  so T11's reload question reads it with no second flag.
- **`SyncController.resolve(r, { apply: false })`** (new optional `ResolveOptions`, sync/types.ts "Contract
  notes (T16)"): stores the choices and shows the merge of the text now, but applies nothing, even when every
  conflict has a choice. The view uses it when it opens (so it shows the text as the editor holds it after
  editing went on) and for Later (choices kept across a reload, never applied unasked).
- **Edit… is an inline text field** in the conflict's group, with both versions in view, starting as your
  text, with "Start from mine / theirs / both" and "Show mine in the text" (the editor at the conflict, the
  view waiting as for Later). 8.3's "opens both texts in the editor" is read that way; the main editor
  cannot show a second text. The typed text goes to `resolve` as the region's own unit (`conflict-view.ts`
  `regionText`: whole lines for a block or text, the statement alone for an attribute, CRLF kept).
- **Each pick says what it leaves out** (one sentence under the choices), and Apply is available only when
  every conflict has a choice; pressed before, it takes the person to the first conflict without one.
- **Download both versions** is `bothVersionsFile` in `storage/export-files.ts` (`yours/` and `theirs/` in one
  zip, Export's delivery); the lossy files of theirs are named under the button.
- **The test hook `?hooks=sync`** gains `addFile(path, text)`, to make a file added on both sides.
- **Known, not changed:** two tasks appended at one place conflict only when nothing else at the top level of
  that file changed on both sides; with other top-level edits they merge cleanly, ours first (decision 4 of the
  gate file, the merge's). `conflict-rig.ts` therefore tests "added twice, Keep both" in a plan of its own.
- **Review fixes (2026-12-01).**
  - A folder's `resolve` now waits for the engine's check of the applied version: `merged` carries `errors` when the text does not schedule (never `blocked`: a folder's Save stays, 18.9), and the view lists them with Show in text and keeps Save.
  - A folder Save's outcome is shown: a new conflict returns to choosing, a lost permission offers Reconnect, a failure is said.
  - A view closed while Apply runs says how it went (a message), and its choices are cleared.
  - "No conflicts are left" is said in the header, the status control reads "Conflict" and the panel button "Apply the merge…" when editing made yours the same as theirs.
  - Edit… of an attribute keeps the file's line ends, leaves out a `#` or `//` comment where the statement shares its line, starts from theirs where yours is deleted, and says when your text changed since it was begun. Apply reads "Apply" until every conflict has a choice.

## 31. Amendments from T15 (the GitHub part: sign-in, repository pick, Reconnect, 2026-12-02)

- **One sheet for all three** (`components/storage/GitHubSheet.svelte`): Open from GitHub…, Save to GitHub… and
  Reconnect are the shared modal bottom `Sheet` on every layout (centred on a desktop, full height on a tablet
  and a phone), as the Commit sheet is (section 29); 11.1's desktop "Dialog" is read that way. The plan chooser
  lists the two GitHub rows in its "Open and save" group (renamed from "Files"); "Save to GitHub…" is also a
  button of the Sync panel for a plan only in this browser. A GitHub row says "You are offline. GitHub needs a
  connection." while the browser is offline, and the sheet says it at the top of every step.
- **The device flow is offered only where the build has a relay** (`PUBLIC_GITHUB_RELAY_ORIGIN` and
  `PUBLIC_GITHUB_APP_CLIENT_ID`, T10); without them the sheet shows the token form alone and says nothing of
  another way. The end-to-end test of the device flow runs only in a build that has them (it skips itself
  otherwise); its logic is unit-tested against the fake in every build.
- **Tokens.** The token field is `type=password`, `autocomplete=off`, with no name; the field and the state are
  emptied when Sign in is pressed, so the token is in no attribute, text, message or log, whatever the answer
  (`github-sheet.spec.ts` looks for it in the document, the fields, the storage, the address and the console).
  A session-only sign-in is a choice on both sign-in screens.
- **Repositories** are listed with their reason when they cannot be used (archived; read only for the account) and
  cannot be picked. `permissions.push` is a hint (T8); a token's real permission is the sign-in's write probe, and a
  write GitHub refuses is said as `permission`.
- **Folders.** Open lists the folders that hold a `.tjp` file and takes a typed one; Save suggests a folder from the
  plan's name, says which folders are taken (a plan file in it or below it) and refuses them before any write; the
  provider's own check (`planNames`) is the authority. A folder with no plan offers "New plan here" (a new plan,
  saved into that folder). A repository with no commit is said plainly: the Git Data API cannot make a first commit.
- **Which plan (18.22)** is asked inside the sheet, and the choice is remembered by the stored plan of that location.
- **Reconnect (section 29).** `SyncController.reconnect()` asks the provider; a GitHub plan that is still `signed-out`
  or `denied` opens the sheet in its Reconnect mode and waits. Only the plan's own account reconnects it (another
  valid sign-in is kept and said not to be it). A sheet closed without signing in leaves "Still not connected".
- **Accounts.** Sign out removes the account from this device (and, for an app sign-in, links GitHub's settings to
  revoke the app); the account list lets a person continue as another account. Settings (T17) will show the same list.
- **Fake GitHub.** `seedRepo({ archived: true })` (listed as archived, 403 on every write) and mutable token
  `contents`/`repos`, for these tests.

## 32. T13 done (2026-12-02)

- The app ships the pinned OpenSSL-free ruby.wasm (`engine/ruby-wasm/release/`). 18.13 is met; the
  "OpenSSL inside ruby.wasm" exception in `scripts/ci/licenses.mjs` (section 3) is gone, and ADR-0001
  no longer blocks a deploy to the staging origin (item 8 of section 19).
- "A reproducible build recipe" (T13 row) is met as "the same interpreter and the same files": the CI
  build is not byte for byte reproducible (the wasi-vfs heap snapshot), and the user accepted that with
  hardening to follow (a build attestation, a pin script that checks the run and digest).
- Rust's `compiler_builtins` is covered by the LLVM-exception acceptance (user, 2026-12-02).


## 33. Amendments from T17 (Settings, the install hint, the update Reload, 2026-12-02)

- **Settings is the shared modal bottom `Sheet` on every layout** (`components/storage/SettingsSheet.svelte`; centred on
  a desktop, full height on a tablet and a phone, as the Commit and GitHub sheets: sections 28, 29, 31), opened by
  `AppState.settingsOpen`. It is reached from the Sync panel's **Settings…** (11.1) and from the app's details (the engine
  pill, a phone's status button), which also offer **Install app** while the browser keeps its prompt. There is no other
  "app menu".
- **Sections:** Offline (only where a service worker runs: "Ready to work offline", "Getting ready…", "Not available
  offline yet"), Storage (persistence, usage over quota, what is kept where), Install (the button, the iOS steps, or
  nothing once installed), Updates (version, Check for updates, Reload: `app.flush()`, then
  `updates.reloadAsking(app.reloadQuestion)`), Folder plans (only where `showDirectoryPicker` exists) and GitHub (T15's
  `SignInState` and words, with Sign out). The engine popover's Offline line moved into Settings (`AppUpdates.offline` and
  its first-load strings are gone). Storage links to "Where your plans live" (the help page, T25 wiring: a static page at
  `help/where-your-plans-live/`, rendered at build time from `docs/help/where-your-plans-live.md`), opened in a new tab
  (`target="_blank" rel="noopener"`); the landing page's FAQ answer links to it too.
- **"Save to the folder automatically" (18.6) is one preference of this browser**
  (`state/folder-autosave.ts`), not one per plan: the store has no way to update a stored plan's `location` (the
  `relocate` proposal is not built), and a Settings toggle reads as global. A folder plan's controller starts with it
  (`attachSync({ prefs })`) and the toggle acts on the open plan at once (`SyncController.setAutoSave?`, new, optional;
  turned on with changes waiting, it saves them). A stored `Location.autoSave` is no longer read for a folder.
- **The install hint** (`SettingsInstallHint.svelte`) is one dismissable line under the top bar. 18.21 says both "after the
  first save" and "nothing on the first visit"; it is read as the persistence request is (9.4, `AppPwa.returning`): it shows
  on a visit after plans were kept, with a plan kept, where Chromium kept its prompt or the device is an iPhone or iPad. Any
  of its buttons, or an install, ends it for good (`mainspring.install-hint`). Its chunk is mounted by the notice chunk
  (`PlanNotice.svelte`), so a first load holds no mount of its own. After review, the hint's chunks load only after the
  first schedule result, and not once the hint was ended or the app is installed (`AppPwa.hintMay`); a failed load wanted
  only by the hint says nothing, and asking for Settings again tries the import again.
- **First load.** Text-first 454,211 to 454,292 bytes gzip (+81; the cap 455,000): the mount's gate, the entries in the app's
  details, less the Offline line and `AppPwa.estimate` (read in Settings now). Caps added: `settings` (5,400),
  `settings-host` (2,000), `sign-in-text` (1,700); `sync-panel` raised 3,600 to 3,700 and `plan-notice` 1,400 to 1,450.

## 34. Amendments from T19 (the policy, the headers and the secret scan, 2026-12-02)

ADR-0020's amendment of 2026-12-02 (T19) has the policy, the reason for each directive and the
measurements. What changes here:
- **10.2's policy as built.**
  - `img-src` has no `blob:`, because no image is loaded from a blob URL.
  - The inline scripts are allowed by their hashes. Each page lists its own scripts' hashes, written
    at build time by `scripts/astro-csp.mjs` and checked by `scripts/ci/csp-check.mjs`.
  - `style-src` keeps `'unsafe-inline'`, as measured.
- **`_headers` is a build output** (`dist/_headers`), not `public/_headers` (T19 row), because its
  hashes come from the build. Its one rule follows the base path.
- **`'unsafe-eval'` is never needed.** The engine worker needed it under the header only because
  ruby.wasm's `js` gem evaluates four strings as it loads. A bridge patch
  (`engine/bridge/wasm/tj_wasm_js.rb`) answers them without eval, so the header form allows
  `'wasm-unsafe-eval'` only. Golden parity holds.
- **`csp.spec.ts`** (13.2) runs the main flows with the policy both as a meta tag and as a header.
  The device-flow test needs a build with a relay, and skips without one, as T15's does.
- **After review:** `csp-check` reads the relay the way the build does and fails any other
  `connect-src` origin; the secret scan finds a token joined to a name by `_` or `-` and shows a hit
  as its kind and length only; the bridge patch raises unless the gem evaluated exactly its four
  strings.


## 35. Amendment: reusing the last schedule (user, 2026-12-17; ADR-0015)

The user asked: "The app should also cache the schedule. Every time I open it recalculates even if I don't change anything." The user then decided:
- the rule: "same text, same engine, same day";
- the timing: in Phase 4 now, after the CI fix and the two Nightly engine bugs, before T24 and T26.

The user approved ADR-0015 on 2026-12-17 with one change: samples opened unchanged are cached too (ADR-0015 #2), and the Text-first cap moves from 455,000 to 455,500 for T28 (18.16).

The build plan's text (Architecture, State), quoted word for word: "Dexie (IndexedDB) caches workspaces, sync bases and the last schedule per plan, so a reopened plan shows instantly before the engine finishes." The deviations are in ADR-0015, "Conflicts recorded". The Phase 4 gate criteria (section 16) are unchanged.

### 35.1 Interfaces (merged first, T28a)

```ts
// src/lib/workspace/run-types.ts (additions)
export interface ScheduleRunnerOptions {
  /**
   * An answer to the start run from somewhere other than the engine (ADR-0015 #8). It is called at
   * most once, with exactly the request the start run would send. It returns a result for that
   * request, or null to send it. It may reject (treated as null). Once a newer run has been sent, a
   * null settles the start run `superseded`, and the request is never sent.
   */
  first?: (request: ScheduleRequest) => Promise<ScheduleResult | null>;
}
export interface RunRecord {
  /** Shown from the last-schedule cache, not run in this session; `RunnerState.timings` is null for it. */
  readonly cached?: true;
}

// src/lib/state/plan-keeper.ts (addition)
export interface Opening { readonly cached?: (request: ScheduleRequest) => Promise<ScheduleResult | null> }

// src/lib/storage/schedule-cache.ts (lazy chunk `schedule-cache`)
export interface CacheIdentity { readonly build: string; readonly host: string }   // BUILD.id, navigator.userAgent
export interface CachedSchedule {
  readonly v: 1; readonly text: string;            // SHA-256 hex of the canonical form (ADR-0015 #3)
  readonly build: string; readonly host: string;
  readonly ranFrom: number;                         // ms since the epoch (ADR-0015 #5)
  readonly clock: boolean;                          // day-bound
  readonly result: ScheduleResult;
}
export function textKey(request: Pick<ScheduleRequest, 'files' | 'entry'>): Promise<string>;
export function isClockBound(result: ScheduleResult, files: Readonly<Record<string, string>>,
  ranFrom: number, seenAt: number): boolean;
export function reusable(e: CachedSchedule, id: CacheIdentity, text: string, now: number): boolean;
export interface ScheduleCache {
  /** The stored result for exactly `request`; null on a miss, any error, or after `timeoutMs` (500; 3,500 since ADR-0015 #8 was amended, 2026-12-17). Never rejects. */
  lookup(plan: WorkspaceId, request: ScheduleRequest): Promise<ScheduleResult | null>;
  /** Writes the runner's eligible records for this plan (ADR-0015 #9). Owner tab only; returns a stop. */
  keep(plan: WorkspaceId, ws: Workspace, runner: ScheduleRunner): () => void;
  /** Best effort; never rejects. */
  drop(plan: WorkspaceId): Promise<void>;
}
export function createScheduleCache(o?: { factory?: IDBFactory; identity?: CacheIdentity;
  now?: () => number; estimate?: () => Promise<StorageEstimate>; timeoutMs?: number;
  maxEntries?: number }): ScheduleCache;
```

No change is made to `src/engine/protocol.ts`, the worker messages, the bridge or `engine/tj/`.

### 35.2 Tasks

| # | Task | Owner | Files | Depends on |
| --- | --- | --- | --- | --- |
| T28a | The interfaces of 35.1: types and contract comments only, including how a sample's start run gets its `first` answer (`sample:<id>` key, ADR-0015 #2) | `engine-specialist` | `run-types.ts`, `plan-keeper.ts` (type), `src/lib/storage/schedule-cache.ts` (types) | ADR-0015 approved (2026-12-17); the CI fix and the two Nightly engine bugs merged |
| T28b | The runner's `first` hook and `cached` records; the cache module (key, clock rule, read, write, limits, off switches); the keeper wiring (`Opening.cached`, the writer in `Kept`, drop on remove); the engine details' reuse line; the service worker's wait after a cached result; the `schedule-cache` chunk cap in `js-sizes.mjs`; unit tests beside each module; the engine deep-equal test; the timing measurements | `engine-specialist`; `reviewer` with reproduction (the engine test and the e2e run counting worker messages); one UI look by the main session (phone screenshot) | `schedule-runner.ts`, `run-types.ts`, `src/lib/storage/schedule-cache*.ts`, `plan-keeper.ts`, `keeping.svelte.ts`, `app.svelte.ts`, `status.ts`, `strings.ts`, `App.svelte`, `scripts/js-sizes.mjs` | T28a (the Text-first cap is 455,500, user 2026-12-17) |
| T28c | The property test and `schedule-cache.spec.ts`; touched specs that reload a stored plan, adjusted | `test-writer` | `src/lib/storage/schedule-cache.property.test.ts`, `tests/e2e/schedule-cache.spec.ts`, touched specs | T28a; alongside T28b |

Two tracks at most: T28b and T28c, after T28a merges.

### 35.3 Acceptance criteria (T28)

| # | Criterion | How it is shown |
| --- | --- | --- |
| A1 | Reopening an unchanged stored plan, or a sample opened unchanged, shows its schedule (Gantt bars, the status from its result) with **zero** `schedule` messages posted to the engine worker until the first edit. The first edit posts exactly one, and its result is shown | `schedule-cache.spec.ts` on desktop Chrome, Pixel 7 and iPhone 14 (an init script counts `Worker.prototype.postMessage` calls of type `schedule`) |
| A2 | Each of these makes the reopen post exactly one `schedule` message: a changed character in any plan file (also a file the entry does not include), CRLF against LF, a BOM added, a renamed or added file, another entry, another `build`, another `host`, another `v`, and for a day-bound entry a new local day or a clock set back | Unit tests (all cases). E2E: a changed stored file (files hook), a rewritten `build` field, and `page.clock` set to the next local day |
| A3 | A plan with a fixed `now` and no `${now}` or `${today}` reference is reused on a later day. A day-bound plan is reused 3 h later on the same local day | Unit tests; e2e with `page.clock` |
| A4 | A cached result is never shown for any text but its own | Property test (fast-check; 100 runs on push, 2,000 nightly): random workspaces with CR, CRLF, BOM, astral characters and lone surrogates; any mutation but key order gives another key and a null `lookup`. Runner unit tests: a hit lands in the hashed snapshot; an edit during the lookup gives `superseded` on a miss and `latest: false` on a hit; a disposed runner sends nothing |
| A5 | For every golden plan, a result written and read back through the cache deep-equals a fresh engine run of the same request, apart from `timings` and `revision`. The fresh run is made both on a new worker and on a warmed one (same `options.now`) | `schedule-cache.engine.test.ts` (wasm in Node, `fake-indexeddb`). Golden parity unchanged |
| A6 | On a hit, the schedule is shown before the engine is ready (desktop, `gantt-200` and `fedora-res` stored copies). A miss delays the first result by at most 50 ms against `?schedule-cache=off` (desktop, `gantt-200`, median of 5) | Timing tier, `phase4-timing.spec.ts`; phone times recorded |
| A7 | No main-thread task over 50 ms at 4x CPU from the key, none over 70 ms (50 until 2026-12-25) from the read, and none over 65 ms (60 until 2026-12-23) from the write's put (the one idle-time save, about 2 s after the schedule shows), on `fedora-res` (desktop emulation). (User, 2026-12-17: the put's clone of fedora-res is 39–52 ms at 4x; accepted, measured by the timing tier. The write stays on the main thread, and no size limit applies.) | Timing tier (`schedule-cache-timing.spec.ts`), longest task recorded |
| A8 | Deleting a plan removes its entry. A quota failure, or usage above 80% of the quota, writes nothing, empties the cache, and never shows a storage failure or delays autosave | Unit tests (`fake-indexeddb`, a fake estimate); e2e delete case |
| A9 | The engine details show "Reused the last schedule: the plan has not changed since it ran." and no timings for a cached result, and the timings again after the first edit's run. axe passes | E2E; screenshots on desktop, Pixel 7 and iPhone 14 in `docs/phases/screenshots/phase-4/` |
| A10 | First loads grow by at most 500 bytes gzip each (the caps are Visual-first 360,000 and Text-first 470,000 since 2026-12-17). `schedule-cache` is a lazy chunk (cap 2,000), fetched after the first paint for a sample and by the keeper for a stored plan, never as part of a first load. `js-sizes.mjs` reports it apart and leaves it out of the first-load totals, as it does `sw.js`, and fails a first load that starts fetching it before its first contentful paint (user, 2026-12-17). The keeper stays within its cap, or the cap moves with the measurement | `js-sizes.mjs` in the gates job |

### 35.4 Tests

- **Unit, beside each module:**
  - `schedule-cache.test.ts`: the canonical form, key independence from key order, each A2 case, the clock rule (window edges, no project, macros, the 60 s pad), the day rule in two time zones, limits, quota, estimate, drop, timeout, the off switches;
  - `schedule-runner.first.test.ts`: the hit, the miss, rejection, superseded, `latest: false`, the revision taken from the client's sequence, no `client.schedule` on a hit, `checked()` answered by a cached record, `timings` null;
  - `status.test.ts`: the reuse line;
  - `plan-keeper.test.ts`: `Opening.cached` for stored plans only, the writer started only for the owner, drop on remove.
- **Property and engine:** A4, A5.
- **E2E** `schedule-cache.spec.ts` (merge tier, desktop Chrome, Pixel 7, iPhone 14, small plans from `tests/fixtures/ui/`): A1, A2 (changed file, `build`, new day), A3, A8 (delete), A9. A fixture with a fixed `now` is added beside the clock-based one.
- **Touched specs:** every spec that reloads a stored plan is run. One that needs an engine run after the reload either asserts the reuse or opts out with `?schedule-cache=off`. The list goes in the gate file.

### 35.5 Timings (additions to 12.2)

| Measure | Target |
| --- | --- |
| Reopen of an unchanged stored plan (hit) | Schedule shown before the engine is ready; time recorded on desktop and phones |
| First result after a miss | At most 50 ms later than with the cache off (desktop) |
| Cache key, read, write | No task over 50 ms (key), 70 ms (read) or 65 ms (write) at 4x CPU on `fedora-res` (A7) |

## 36. Amendment: Plan tab and editor requests before the gate (user, 2026-12-22)

The user moved polish 24 to 27 from after the gate into Phase 4 ("We should move those other post gate items
earlier"). They are view and editor features: none changes the engine, the edit API or stored plans, and none
needs an ADR. The kanban view (polish 28) stays in Phase 5 with its own ADR.

| # | Task | Notes | Order |
| --- | --- | --- | --- |
| T29 | Editor text size (polish 26) | A preference of this browser, in Settings. Never under 16 px on a touch device, where iOS zooms on focus | 1 |
| T30 | Jump to definition (polish 27) | Task and resource ids, across files, from the symbol index: F12, Ctrl or Cmd and click, and an action on phones. Renaming across files stays in v1 | 2 |
| T31 | Filters on the Plan tab (polish 24; built 2026-12-22, section 41) | The Gantt's filter state (`app.ganttFilter`), shared: one filter, two views | 3 |
| T32 | Dates, effort and progress on the Plan tab (polish 25) | A second line on each row, read from the schedule result. **The user sees a picture before it is built** (polish 19's design turn) | 4, after T31: both change the Plan tab's rows |

Each ships with unit tests, an e2e spec on desktop, Pixel 7 and iPhone 14, axe, and phone screenshots. The
first-load caps hold; what is only used on demand loads on demand.

## 37. Requests of 2026-12-22, second part

The user asked for four things: rearrange and delete tasks from the Plan tab; an audit of the task details and of
the way to plan health ("hard to get to, very long with a lot of detail"), improved without removing features;
and a discussion of using Mainspring for task management. Audit, on the TaskJuggler tutorial plan ("Database
coupling"), in the app:

| Finding | Pixel 7 | Desktop 1440 × 900 |
| --- | --- | --- |
| Length of the task details | 2,365 px in a 283 px window (8.4 sheets) | 2,287 px in a 690 px panel (3.3) |
| Controls in the details | 36 | 36 |
| Distance to "Complete (%)" | 1,262 px | not measured |
| Plan health | Two taps, through the status card; the status button shows no count | One click; the button has a number and no name |
| Plan tab | Names only; no move, delete or way to the details | Not on a desktop |

Shown to the user as a mock-up to try. The user approved the direction (2026-12-22) with these notes:

- Outlines need room between them, and the optional settings are not a group of pills: a plain list.
- The actions open under the task that was tapped, "where my finger was", not in a bar at the bottom.
- The Gantt, the people views and the text editor stay on phones as they are.
- On a desktop the details are laid out for a side panel, not as the phone's sheet: fields always open, the label
  beside the value.

| # | Task | Notes |
| --- | --- | --- |
| T33 | Move, indent, outdent and delete on the Plan tab | The Gantt's row actions (`reorder` and `delete` through the edit dispatcher), one undo step each; buttons under the selected task, which stay under the finger while it moves (the list scrolls). Built with T32: the same rows. Dragging follows |
| T34 | Shorter task details (built 2026-12-22, section 39) | What matters first, one line each, edited in place; other settings show when set, or from "Add a setting"; a desktop can keep all of them open. No setting is removed |
| T36 | The plan's name on a phone (user, 2026-12-22) | Across the top in the text face, up to two lines, with a small button to switch plans; the finish day and the controls are in a second row, never an empty space: before there is a finish it says what the scheduler is doing. The header is 94 px high (it was 60), and the half-height details sheet gives those 34 px back to the chart |
| T35 | Plan health within reach (built 2026-12-22, section 40) | A count on the phone's top bar that opens it in one tap; a mark on the affected rows; a task's own findings in its details; one line per finding |
| T37 | "Move to file…" for tasks and people (user, 2026-12-22) | Section 38 |

Task management goes to Phase 5 with the board (polish 28): a "My work" list for one person (late, now, next) that
reads the schedule and writes only `complete`, and small tasks from the git host's issues, the user's idea,
proposed in [ADR-0021](../decisions/0021-small-tasks-from-the-git-host.md) (**not approved yet**). TaskJuggler's
`complete` has no effect on the scheduler, and a task without a size is a milestone, so small tasks do not
belong in the plan's text until they are planned.

## 38. "Move to file…" (user, 2026-12-22): T37

The user asked to move tasks and people between the files of a plan. A new intent, `moveToFile { kind, id, file }`,
moves a declaration with everything in it and its comments. Its id, its parent and every reference stay as they
are, so nothing else in the plan's text changes, but for these:

- **The place.** At the top level: after the last declaration of its kind in the file. Inside another task or group:
  in a block of the parent in that file, else in a new `supplement task <parent> { … }` (`supplement resource`), as
  TaskJuggler splits a task over files. A `supplement` that is left empty goes, unless it has a comment.
- **A new file** starts blank and is included by the same edit, in the block's own place, so the plan is read in the
  same order as before.
- **The reading order.** TaskJuggler reads a plan once, from top to bottom. A move that would change what the
  declaration gets is refused with a new reason, `reading-order`: a setting that applies to what is read after it
  (`leaves`, `limits`, `rate`, `projectid`), an attribute the parent passes on, or a new definition of a macro the
  block calls. A move that would put a use before its declaration is `unfixable-reference`. Both were checked with
  native TaskJuggler, about 110 small plans, and with the engine on every golden plan but the 1,000-task one.
- **Dates can shift** when tasks are read in another order and compete for a person. The dialog says so first.

The dialog (`MoveFileSheet.svelte`, a lazy chunk) opens from the details of a task and of a person. It lists the
plan's files and "New file…", and says what the move does, or why it cannot be done, before Move can be pressed.
One undo step; after an Undo of a move to a new file, that file stays, empty and "Not included".

## 39. Shorter task details (T34), and what the user met while testing (2026-12-22)

**The task's details.** In a sheet (phones and tablets): the name and the id, then one row each for Size, People,
When, Progress and Waits for, then a row for each other setting the plan has on the task, then "Add a setting" with
the rest as a plain list. A tap on a row opens its editor right under it; several can be open. In a desktop's side
panel every field is open, with its name beside it. The rows and their values are `lib/inspector/rows.ts`; the
editors are the same components in both layouts, so no setting is missing from either.

**Dates.** Start, End, Not before and Not after are the browser's own date fields, and a press anywhere on one opens
its picker. A time of day is a second field beside a set date, and the cross removes the date. A date these fields
cannot say (seconds, a time zone, a macro) is still edited as text.

**GitHub.** The repository list links to GitHub's page where the app is installed and its repositories are chosen,
and reads the list again when the person comes back. The build names the app in `PUBLIC_GITHUB_APP_SLUG`. The sync
panel's buttons say what they do in Git's words: "Commit and push", "Sync now (pull and push)".

**The commit message** also names what the schedule does not show: progress, sizes, renames, links, notes and other
settings of a task, and people added, removed, renamed or changed (`lib/sync/written.ts`).

**Adding (T38, T39).** On the Plan tab, + asks for the new task's name in the list, under the task it goes after or
into, and stays there: the next name goes after the task just added, and Escape or the cross ends it. The id follows
the name, and adding is one undo step. A plan without people asks for the first person's name in the same way, and
then shows them in Team (Resources on a desktop).

**An effort with nobody on it (T40).** While the selected task has an effort and no people, and that is the plan's
only error, it is the next step and not an error: the status says "Needs a person" in amber, no message covers the
view, and the People row opens with what to do. Once another task is selected it is the error TaskJuggler reports.
The rule is `needsPeopleOf` (`lib/state/status.ts`); the schedule and the text are not touched.

**A person's details (T41)** have the same two layouts as a task's: Group, Efficiency, Working hours, Leaves and
Booked tasks as rows, with Rate, E-mail and Managers under "Add a setting" until they are set
(`lib/resources/person-rows.ts`). The list is one component for both (`ShortRows.svelte`).

**T42, branches and past commits:** the build plan had it later. The user moved it before Phase 5 on 2026-12-22
(section 44).

## 40. Plan health within reach (T35, 2026-12-22)

- **One tap.** On a phone the number of findings is a button beside the plan's name, and opens the Health sheet. It
  shows only while there are findings; the status card keeps its row. A desktop and a tablet have their button already.
- **On the rows.** A task with findings has an amber mark in the task tree (the Plan tab and the desktop's outline).
  An error count of the scheduler takes its place, as before.
- **In the task's details.** "Plan health: 1 problem" is the first row (a section on a desktop) while the task has
  findings, with the same lines and fixes as the panel (`TaskHealth.svelte`, a lazy chunk).
- **One line per finding.** The task and the sentence on one line, which opens to the whole sentence, the task's
  button and the fixes. What is open stays open while the list is scrolled.

## 41. Filters on the Plan tab (T31, 2026-12-22)

The Plan tab has the Gantt's filter button beside +, with the same panel (a person, a flag). The state is the
Gantt's (`app.ganttFilter`): one filter, two views, never stored. The list shows the matching tasks with the groups
they are in, and a line under the heading says what is shown and how many ("Ben · 4 tasks"). A task added while a
filter is on takes the filter off, so that the new task is seen.

## 42. Dragging on the Plan tab (T43, 2026-12-22)

The selected task's row has a grip at its end, as in the Gantt's task list and the people table. A long-press on the
grip lifts the row; a line shows where it would go, and how far the finger moved sideways picks the level. It is the
Gantt's own row drag (`row-drag.svelte.ts`) over the tree's rows, so the drop is the same `reorder` action: one text
patch, one undo step. The buttons under the row do the same without a drag. There is no grip while a filter is on:
the places between hidden tasks cannot be seen.

## 43. What a first load no longer fetches (2026-12-22)

The first version of 40 to 42 took the first load past its caps (360,983 and 470,263 bytes). The caps stay as they
are; what a first load does not show left it:

- a selected task's details (`TaskDetails.svelte`), as a person's already did, with the same retry when the fetch fails;
- the phone's Plan tab (`PlanTab.svelte`, split from the desktop's outline), fetched once the plan is scheduled;
- the outline, which a Visual-first load never shows.

A Visual-first load is now 345,768 bytes and a Text-first load 459,003.

## 44. Branches and past versions (T42; user, 2026-12-22)

For a plan on GitHub. The user agreed to have this before Phase 5; the design below is the proposal to build.

- **Branch.** The Sync panel names the branch, and a press lists the repository's branches, the default one marked.
- **Switching never loses work.** Each branch of a plan is its own kept plan on the device, as two places already
  are. Choosing another branch opens that one; changes that were not committed stay with the branch they were
  made on, and are there on the way back. So there is no "discard your changes?" question.
  Amended on 2026-12-23: the user took the changes for lost, because nothing said where they went. A branch with something
  not committed now says "Uncommitted changes" in the list, and a switch away from one says first that they stay there, with
  Switch, "Commit first" and Cancel.
- **New branch.** "New branch…" asks for a name and starts from the commit the plan is based on. Changes that were not
  committed go along to it. It needs a connection.
- **Past versions.** "Past versions" lists the commits that touched the plan's folder: message, who, when. A press opens
  that version read only, in every view and with its own schedule from the engine, under a bar that says so.
- **Bringing one back.** "Restore" puts its text into the plan as one undo step. It reaches GitHub as an
  ordinary new commit: history is never rewritten and nothing is force-pushed. A file that the old version did not have
  stays, marked "Not included".
- **Text changes** (user, 2026-12-22). "Show the text changes" in the Commit sheet shows the changed lines of each file: old
  and new, with a few lines around them and the part that differs marked. It is off until asked for. A past version shows
  its own changes the same way. The Commit sheet's half is built (`sync/text-diff.ts`, `TextDiff.svelte`).
- **Words.** The panel says what its buttons do in git's terms: Commit also pushes, Sync fetches and merges.
- **Not in it.** Merging one branch into another and pull requests stay on GitHub (the panel links to the branch
  there), and the schedule diff between branches stays later.

**As built** (2026-12-22). A past version closes the plan it is of, as opening any plan does: its text and changes are kept, its
undo history is not. A new branch keeps the history, and the branch it left stays on the device as its last
commit has it. Making one waits for a sync under way and is refused while commits are queued or a conflict or a merge
is open. Restoring changes only the plan's own files: another `.tjp` in the
folder, and a file that neither text includes, stay as they are. A file that it adds is not taken away by Undo, and the
message names it. A version whose main file had another name, or that is not UTF-8, can be read but not brought back. The code is
`state/plan-versions.ts`, `storage/github/versions.ts`, `sync/PlanLists.svelte` and `sync/VersionBar.svelte`.

Two endpoints join the table in ADR-0019 #3: `GET /repos/{o}/{r}/commits` (with `sha` and `path`) and
`POST /repos/{o}/{r}/git/refs`. The app's permission for repository contents covers both.

Done when: unit tests cover the provider calls against the fake GitHub; an end-to-end test on a desktop and a phone
switches a branch with unsent changes and finds them again, makes a branch, opens a past version and brings it
back; screenshots; a `reviewer` pass, as this is sync work.

## 45. Sign in on GitHub's own page (user, 2026-12-22)

"Sign in with GitHub" goes to GitHub's page, where the person approves, and comes back to the step they were at (ADR-0019,
amendment of the same day). It is the web flow with PKCE (`web-flow.ts`).

- **Which way.** The app asks the relay whether it holds the client secret (`/github/login/ways`). If not, the button shows
  a code as before. So the change can go live before the secret exists, and saving it switches the sign-in over.
- **Going.** What autosave holds is stored first (`AppState.reloadPage`). The tab keeps the state and the verifier, what the
  sheet was asked for and the address (`sign-in-return.ts`, `sessionStorage`; neither is a token).
- **Coming back.** The code leaves the address before anything else runs. The sheet opens again where it was: repositories
  for Open and Save, and Reconnect lets the plan's sync go on. An answer with another `state`, too old, or in a
  browser that did not ask is not exchanged, and the sheet says so.
- **"Sign in with a code instead"** stays until the home-screen app on an iPhone is known to come back.

**After the review (2026-12-22).** The app opens the plan the person left, and saving or Reconnect goes on only with that plan;
Reconnect lets the person choose the account when GitHub would send back the wrong one; a commit message being typed comes back with
the Commit sheet; Reconnect asks for access once after the sign-in. CI signs in this way in a build of its own (the JS sizes job).

## 46. A task's links, tidied (user, 2026-12-22)

"Waits for" and "Followed by" are now "Dependencies" and "Successors", the words people know from other planners; the Gantt's
columns and Plan health say the same (the user, 2026-12-22). Both are plain lists. A row is the other task: its name, which opens it, when it runs, its id, and
its gap when the link has one. The arrow at the end opens the options: the gap, "Link details" and Remove. A link has
the same options from both of its ends (before, only from the task that waits). Each list ends with its Add button.

## 47. Project settings, in two layouts (user, 2026-12-22)

The project settings had what the task's and the person's details had before T34 and T41: one long form, dates typed as text, two headings
for the working hours. They now follow the same rules.

- **Desktop:** a dropdown under the button, not a window over the page. The plan's fields are on the left with their names
  beside them, the working week on the right, and what moving a task writes under both.
- **Tablet and phone:** the sheet has the name, then one row each for Dates, Status date, Working hours, Working day and Moving a
  task. Time zone, first day of the week, time format and currency are rows when the plan sets them, and under "Add a
  setting" otherwise (`lib/inspector/project-rows.ts`). The editors are the same in both, so no setting is missing.
- **Dates:** Start, End and Status date use the browser's date picker. The end can be a length (`+17w`): a link under it
  changes which. A date given in place of a length is now written as a date; before, the edit turned it back into a length.
  For that, `setProjectHeader` takes an `end` written with its dash (`- 2026-06-30`).
- A plan without hours of its own says that it uses TaskJuggler's standard week. It said "Same as the project", which it is.

Tests: `project-settings.spec.ts`, `project-rows.test.ts`. Pictures: `phase-4/project-settings-*`.
