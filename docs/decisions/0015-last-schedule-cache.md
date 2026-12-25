# ADR-0015: Reusing the last schedule of an unchanged plan

Status: Accepted, 2026-12-17 (user), with one change to the proposal: samples are cached too
(decision 2; the user's answer to open question 2). The Text-first cap moves to 455,500 for this
(decision 12). The user decided two things before the proposal on 2026-12-17:
- the reuse rule: "same text, same engine, same day";
- the timing: Phase 4, after the CI fix and the two Nightly engine bugs, before T24 and T26.

Source: the user's request of 2026-12-17 ("Every time I open it recalculates even if I don't change
anything"); `docs/BUILD_PLAN.md` (Architecture, State; Risks and mitigations); `docs/phases/phase-4.md`
sections 2, 6.5, 9.1, 18.12, 18.16 and 27. Related: ADR-0002 #1, #11 and #12; ADR-0012 (the build id);
ADR-0017 and ADR-0020 (engine assets by content hash); ADR-0019 #5, #12 and #17.

## Context

- **Every open runs the engine, even for unchanged text.** The flow:
  - `AppState.#load` (`src/lib/state/app.svelte.ts`) creates the schedule runner.
  - The runner's constructor posts the first request (`runAtStart`, `schedule-runner.ts` `#runNow`).
  - The result reaches the views through `runner.subscribe`, as `app.run`.

  The cost of that run on a repeat visit: `gantt-200` 2.6 to 3.3 s on desktop, Fedora 3.9 s, and
  iPhone 14 slower still (WebKit has no wasm code cache).
- **The result depends only on its inputs.** The request carries the full text of every workspace
  file and the entry. The runner never sends `options`, `retain` or `fast` (`scheduleRequestOf`).
- **One input is not in the text: the clock.** A plan without a `now` line is scheduled at
  TaskJuggler's default `now`, the current UTC hour (`Project.rb:90`; ADR-0002 #1 and #11).
  TaskJuggler also sets the `${now}` and `${today}` macros from that default as soon as the project
  header is read (`ProjectFileParser.rb` `setGlobalMacros`). So text that uses them before a `now`
  line reads the clock even though the plan has a `now` line.
- **Time zones come from the browser's `Intl`** (`tj_wasm_tz.rb`, `src/engine/timezone.ts`). The
  device's own zone is never read: WASI's C library knows only UTC, and a plan without `timezone`
  is scheduled in UTC.
- **Hard rule:** no schedule is computed outside the browser engine at runtime.
- **First-load bytes:** the Text-first first load has 95 bytes of headroom under its 455,000 cap
  (phase-4-gate.md). The user is asked before any cap changes (18.16, section 27).

## Decision

1. **What is reused, and why this is not a schedule computed outside the engine.**
   - The cache stores the engine's own `ScheduleResult` and hands it back only for a request whose
     every input matches: the text (decision 3), the engine and the host (decision 4), and the clock
     (decision 5).
   - It never computes, merges, adjusts or moves a schedule.
   - A hit is the result the engine returned for this exact input on an earlier run. The one
     difference is a plan whose `now` comes from the clock: its result was computed at an earlier
     hour of the same day. The user accepted that staleness on 2026-12-17. It is not a computation.

2. **Which plans.**
   - **Cached:** stored plans, one entry per `WorkspaceId` (folder and GitHub plans are stored too),
     and samples opened unchanged, one entry per sample under the key `sample:<id>` (user,
     2026-12-17). A sample's text is the bundled text, so its entry also follows decisions 3 to 5.
   - **Not cached:** a new plan the store refused (`NEW_PLAN_ID`), and the `scheduleOther` runs.
   - A sample's first edit makes a stored copy (18.7), which gets its own entry; the sample's entry
     stays for the next time the sample is opened unchanged.
   - For a sample, the cache chunk is fetched on the first visit too: after the first paint, while the
     engine boots, never ahead of the app shell.
   - A read-only tab (the plan is held by another tab) reads entries but never writes them. Only the
     owner tab writes (8.1 #7).

3. **The text key.**
   - **What is hashed:** exactly what the request carries: `entry`, and `files` with every path in
     it. That includes files the entry does not include, because the engine receives them too.
   - **Canonical form:** the UTF-8 bytes (`TextEncoder`) of
     `JSON.stringify([entry, pairs])`, where `pairs` is `[path, text]` sorted by path in code-unit
     order. Object key order does not matter, because `addFile` appends.
   - **Text is hashed exactly as sent:** no line-ending normalisation, `\r` kept, a BOM kept as
     U+FEFF, replacement characters as decoded. Normalising would map two different engine inputs
     to one key. JSON escaping keeps the form unambiguous, and lone surrogates stay distinct.
   - **Hash function:** SHA-256 through Web Crypto (`crypto.subtle.digest`, as `manifest.ts` already
     uses). Reasons:
     - no bundled code;
     - asynchronous, so the digest itself does not block the main thread;
     - collisions are negligible. A collision would show another text's schedule, which this ADR
       forbids.

     A cheaper hash (FNV, xxHash) would add main-thread JavaScript and bytes, and a 32-bit one would
     not be safe enough. Where `crypto.subtle` is missing (not a secure context), the cache is off.

4. **The engine and the host.** An entry also records these fields, and all of them must equal the
   current values:
   - **`v`: the entry format** (1). It changes with the entry's shape.
   - **`build`: the app's build id** (ADR-0012, `BUILD.id`).
     - It is the only identity available before the engine boots that covers every input the engine
       code adds: the interpreter and the TaskJuggler and bridge bundle (both named in
       `manifest.json` by SHA-256), and the worker's own JavaScript (the time-zone host, the WASI
       files, request mapping), which the manifest does not name.
     - So every deploy runs each plan once more.
     - Under `astro dev` the id is `dev` and the cache is off.
   - **`host`: `navigator.userAgent`.** The time-zone rules come from the browser's `Intl` data, which
     changes with browser versions.

5. **The clock (`now`).**
   - **When it is decided:** when an entry is written, from the engine's own result. The answer is
     stored with the entry. An entry matches only identical text, so the answer is known at reopen
     with no run.
   - **Day-bound (`clock: true`) when any of these holds:**
     - the result has no `project` (parsing stopped before the header);
     - `Date.parse(result.project.now)` lies between `floorHour(ranFrom)` and `floorHour(seenAt + 60 s)`
       (whole UTC hours, as TaskJuggler aligns them);
     - any file contains a `${now}` or `${today}` macro reference, the optional call `${?now}` or
       `${?today}` included (`/\$\{\s*\??(?:now|today)\b/`; the `\??` added in review, 2026-12-17:
       it only makes more entries day-bound). The text is matched as written, comments and strings
       included: a plan that only mentions the macro is day-bound too, which costs at most one run.
   - **The run's window:**
     - `seenAt` is the wall time when the writer first saw the record.
     - `ranFrom` is `min(sentAt, seenAt − roundTripMs − shownMs) − 60 s`: the earliest moment the
       engine can have read the clock. `sentAt` is the wall time (`Date.now()`) the request was sent,
       a new field of `RunTimings` (T28a review): the round trip is measured with `performance.now`,
       which may not advance while a device sleeps, and a writer may first see a record late, so the
       second term alone is not a lower bound. The minute pads clock skew between the threads.
   - **Errors go in the safe direction.** A plan whose `now` line happens to equal the current hour is
     treated as day-bound, which only costs a run. The symbol index was rejected for this decision: a
     `now` written through a macro, or a `now` inside an unused macro, can mislead it in the unsafe
     direction.
   - **The day.**
     - A day-bound entry is reused only while the device's local calendar date of `ranFrom` equals
       today's local date, both read in the device's current time zone, and the clock has not gone
       back (`now ≥ ranFrom`).
     - Device local date, not the plan's zone, because the user's rule is about their own day ("a new
       day reruns"): the first open each morning runs. A UTC or plan-zone boundary would fall in the
       middle of some people's working day.
     - Either choice bounds staleness to under a day.
   - An entry with a fixed `now` has no day limit.

6. **Every other input, and how it is covered.**

   | Input | Covered by |
   | --- | --- |
   | Text of every request file, the entry | The text key (3) |
   | `options.now`, `retain`, `fast` | The runner never sends them. A request with any of them is never looked up or stored |
   | Interpreter, TaskJuggler, bridge patches, the worker's JavaScript, the WASI shim | `build` (4) |
   | Time-zone rules (`Intl`) | `host` (4). Residual risk: a tzdata update inside one browser version, which a reduced User-Agent string does not show, for a plan with a fixed `now` and a `timezone` whose rules changed in the plan's dates. Accepted as negligible; the next build or browser version clears it |
   | The device's time zone and locale | Not read by the engine (WASI is UTC; results hold no formatted text) |
   | The clock | Decision 5 |
   | Includes outside the workspace, absolute paths, environment variables | The worker's file system holds only the request's files and the bundle's `/tj`. An include outside them is an error in the result, the same for the same text. The environment is fixed by the build |
   | Worker state (parser cache, a recycled worker, warm or fresh) | Must not change a result. Checked by the deep-equal engine test of T28 on every golden plan |
   | Ordering, randomness | Stable sorting (ADR-0002 #12); TaskJuggler uses no randomness. Same test |

7. **Storage.**
   - **Where:** a separate IndexedDB database, `mainspring-schedules`, version 1, with one object
     store `last`, keyed by `WorkspaceId`. Each value is:

     `{ v, text, build, host, ranFrom, clock, result }`

     `result` is stored as the object itself (structured clone), with its `revision` and `timings`
     as received. Neither is ever used.
   - **Why not the plan database:** adding a store would raise `mainspring` to version 2. A tab still
     running the previous build would then get `VersionError` when it reopens after the
     `versionchange`, and could no longer save. A separate database also keeps disposable data apart
     from the user's data, and lets it be dropped whole.
   - **Size:**
     - At most 20 entries. A write over that deletes the entries with the oldest `ranFrom`.
     - Before each write, `navigator.storage.estimate()` is read. Above 80% of the quota, nothing is
       written and every entry is deleted: plans always win.
     - A `QuotaExceededError` on a write does the same, with no retry.
   - **Failures are never shown.** It is a cache: no failure of it is a storage failure, a status or a
     toast. It never delays or blocks autosave.
   - **A deleted plan:** removing a plan (`LocalStore.remove`) is followed by deleting its entry,
     best effort. No later write puts it back, one already in flight included (review, 2026-12-17).
   - **An evicted plan:** a browser that clears the site's storage clears both databases. Plan ids are
     random and never reused, so an orphan entry can never match a plan. The 20-entry limit removes
     orphans in time.

8. **Opening a plan.**
   - **The hook.** The runner gets one new option, `first`: an answer for its start run from
     somewhere other than the engine.
     - The keeper attaches it to a stored plan's `Opening` (`cached`). `#load` passes it on, and keeps
       `runAtStart` as it is.
     - `#runNow` allocates the start run's revision from the client's sequence as usual, builds the
       request from its snapshot, and calls `first(request)` in place of `client.schedule`.
   - **A hit** settles that run as an outcome `done`, with `{ ...result, revision }` (the revision
     mapping). It is shown exactly as an engine result is: placed in the snapshot that was hashed,
     through the same derive steps.
     - The record is marked `cached: true`.
     - `RunnerState.timings` is null for it.
     - With nothing pending, the status reads as for any result. `kindOf` already prefers a result to
       "booting".
   - **The engine still boots.** The client starts its worker when it is created, so the first edit
     schedules normally (an ordinary full request with the next revision).
   - **A miss, a read error, or no answer within 500 ms of the engine being ready** (IndexedDB can
     hang in WebKit; once the engine is ready, the 500 ms include opening the database) sends the
     request to the client:
     today's behaviour. A late answer is dropped.
     - Amended (user, 2026-12-17): the 500 ms count from the engine's `ready`, not from the call.
       While the engine boots no run can start, so waiting for the cache then costs nothing. On
       WebKit, opening the database while the engine boots took up to about 600 ms in the e2e runs,
       and the reuse was lost.
     - The lookup's own bound is the hang limit: 3.5 s, the 3 s open limit and a read after it.
   - **If the text changed while the lookup ran,** the runner has already sent a newer run.
     - A miss then settles the start run `superseded`. It is never sent after a newer revision, which
       the client would refuse.
     - A hit is shown as an older result (`latest: false`) until the newer one arrives, mapped through
       the edits as any older engine result is.
   - **A cached result for other text is never shown, not even briefly.** The hook receives the very
     request the runner would have sent and hashes that, so it can only match its own text. Nothing is
     shown before the answer: the view stays as it is for any first run ("Starting engine…" or
     "Scheduling…").
   - **The schedule check (6.5).** A cached record answers `checked(version)` like any record. It is
     the engine's result for exactly that snapshot's text under the same build.
   - **Service worker registration.** The service worker still registers after the first result
     (9.1). After a cached one, it also waits until the engine is no longer booting, so the engine
     files are still downloaded once.
   - **Engine failure.** If the engine then fails to boot, the cached schedule stays visible and the
     status says the engine failed, as it does today with an older result.

9. **Writes.**
   - **What is written:** a record that came from the engine (not `cached`), with `latest: true`,
     whose `workspaceVersion` equals the workspace's version at write time, while the runner has
     nothing pending. Results with `ok: false` and results with errors are written too: they are the
     engine's answer for that text, and reopening a broken plan should be as quick.
   - **Never written:** failed runs (crash, timeout, bridge error), `scheduleOther` results, or a hit
     again. Rewriting a hit would move `ranFrom` and stretch the day rule.
   - **When:** in an idle task, 2 s after the last such record with no newer one, and at most one
     write in flight. A newer eligible record replaces a waiting write, also one that waits for the
     write in flight. An open of the database that has not settled after 3 s fails, so a hung
     IndexedDB holds at most one waiting write per plan (review, 2026-12-17).
   - **The key** is computed from `ws.texts()` in the same task, after checking the version again.
   - **`pagehide` forces nothing.** A missed write costs one run at the next open.
   - **Main-thread cost (A7; user, 2026-12-17).** The put's structured clone runs on the main thread,
     once, in the idle task. For `fedora-res` (549 KB as JSON) it took 39–52 ms at 4x CPU (median
     43 ms over 9 quiet desktop-emulation runs; 7 ms at 1x). Accepted with a 60 ms limit for that
     task (65 ms since 2026-12-23: a nightly run took 64 ms, and the user accepted it), measured by the timing tier; the write stays on the main thread.
     Reading the entry back, once when a plan opens, may take 70 ms (user, 2026-12-25; nightly runs
     took 39 to 67 ms; it was 50 ms).

10. **What the UI says.**
    - The status line is unchanged ("Scheduled", or as the result says): it is the engine's schedule
      for this text.
    - The engine details show one line in place of the timings, which belong to an earlier run and are
      not shown as fresh: "Reused the last schedule: the plan has not changed since it ran."
      (`strings.status.reused`, in `strings.ts`, because the engine details are in the first load.)
    - No new announcement is made: the usual result announcement applies.
    - Once the first engine run arrives, the timings come back.

11. **Privacy and security.**
    - Entries hold what the plan text holds (names, dates, messages that quote it), in the same
      origin's IndexedDB as the text itself.
    - Nothing new leaves the device. The cache is never synced, exported, committed or seen by the
      service worker.
    - Clearing site data clears it, and deleting a plan drops its entry.
    - The User-Agent string is stored only locally.

12. **Where the code lives, and its bytes.**

    | Part | Load |
    | --- | --- |
    | The runner's `first` option, `RunRecord.cached` and `timings: null` for it; `status.ts` and the `strings.reused` line; `#load` passing `o.cached` and giving the runner to `keeping.opened`; the service worker's wait | Both first loads. Estimated 300 to 500 bytes gzip |
    | The keeper (`plan-keeper`, lazy): starts loading the cache chunk while it reads a stored plan, sets `Opening.cached`, starts the writer in `Kept`, drops the entry on remove | Lazy. About 150 bytes |
    | `src/lib/storage/schedule-cache.ts`: the key, the rules, read, write, limits, `?schedule-cache=off` | New lazy chunk `schedule-cache`, cap 2,000 bytes, `lazy: true`. Loaded by the keeper for a stored plan, and by the start run for a sample (decision 2), never as part of a first load |

    - The Text-first load had 95 bytes of headroom. The user raised its cap from 455,000 to 455,500
      for T28 (2026-12-17, 18.16).
    - The Visual-first load has room (346,615 of 350,000).

13. **Off switches.**
    - The cache is off under `astro dev` (`BUILD.id` is `dev`), without IndexedDB or `crypto.subtle`,
      and with `?schedule-cache=off`.
    - `?schedule-cache=off` is for tests that measure an engine run after a reload. The chunk reads it,
      so no first-load code is added.

## Consequences

- **Reopening an unchanged stored plan shows its schedule without a run.** Expected: tens to a few
  hundred milliseconds, measured in T28, against seconds today. The engine boots in the background
  and the first edit schedules as before. No CPU or battery goes to a repeat run.
- **Freshness.**
  - For a plan whose `now` comes from the clock, clock-based figures (progress, status, `${today}`)
    can be up to some hours old within one day. The first open of a new local day runs again.
  - Every new build (on Pages, every merge to `main`) and every browser version change runs each
    plan once more.
- **Storage:** up to 20 results in their own database. They never compete with plans.
- **`checked()` may be answered from the cache.** A commit right after a reopen needs no run.
- **Golden parity is unaffected:** no engine, bridge or protocol change. A new engine test checks
  that a result read back from the cache deep-equals a fresh run of every golden plan.
- **Tests that measure an engine run after reloading a plan** opt out with `?schedule-cache=off`.
  Samples are cached too (decision 2), so this includes every spec that opens the same sample twice
  in one test and expects a run (T28c lists them).
- **ADR-0019 #12 is superseded** (amendment below).

## Alternatives considered

- **Always verify:** show the cached result, then run the engine anyway and replace it. This is the
  build plan's wording ("before the engine finishes"). Rejected by the user's rule. Every open would
  still cost a full run (phone CPU, a second "Scheduling…", a redraw), only to fix clock figures that
  the day rule already bounds.
- **Exact only:** reuse only plans with a fixed `now`. Never stale, but most plans have no `now`
  line, so most opens would still run.
- **Decide "no `now` line" from the symbol index.** It can be wrong in the unsafe direction
  (macros); see decision 5.
- **Report `now_line` from the bridge in the result.** Exact, but it changes the result schema and
  the bridge, which section 2 of the Phase 4 spec excludes. It can replace the clock window in a
  later schema.
- **Engine identity from the manifest's SHA-256 values.** This would survive deploys that leave the
  engine alone. But it misses the worker's JavaScript, and needs `manifest.json` fetched before the
  boot. A finer identity can come later (open question 3).
- **Writing from the engine worker** (off the main thread, from the bridge's JSON). Needs a protocol
  change. Not needed: the main-thread write was accepted at 60 ms (decision 9; user, 2026-12-17).
- **The plan database, Dexie, `localStorage` or the Cache API.** Respectively: a version bump with
  the old-tab hazard; Apache-2.0 (ADR-0019 #5); too small and synchronous; needs `JSON.stringify`
  on the main thread.
- **Not caching samples** (the proposal). It kept first visits free of the cache chunk and of
  IndexedDB writes. The user chose to cache samples (2026-12-17), so a sample reopened unchanged is as
  quick as a stored plan.

## Conflicts recorded

- **`docs/BUILD_PLAN.md`, Architecture, State:** "Dexie (IndexedDB) caches workspaces, sync bases and
  the last schedule per plan, so a reopened plan shows instantly before the engine finishes."
  - Dexie is not used (ADR-0019 #5).
  - On a hit the engine does not schedule at all (the user, 2026-12-17), so nothing "finishes".
  - The risk table's "cached last schedule on open" and "show cached schedule meanwhile" agree with
    this ADR.
- **ADR-0019 #16's 3,000-byte allowance** was replaced by caps as tripwires (phase-4.md 27). The rule
  that applies is "ask before any cap change" (18.16).

## Amendment to ADR-0019 (to append there)

> ## Amendment 2026-12-17: the last-schedule cache (user)
>
> Decision 12 is superseded. The cache is built in Phase 4 as task T28, after the CI fix and the two
> Nightly engine bugs and before T24 and T26. ADR-0015 decides its rules: the same text, the same
> engine build and, for a plan whose `now` comes from the clock, the same day.
