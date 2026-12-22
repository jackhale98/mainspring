# Phase 4 gate evidence

## Status

**Approved by the user on 2026-12-22** ("Approve Phase 4, start on the board and My work"). Still the user's, and not
blocking Phase 5: the GitHub App's callback URL and client secret, the check on real phones, and the attest action's commit.

Kept at the top of this file by the main session (ADR-0016 section 5). Update it at the end of every
batch, before the push. Paused by the user on 2026-11-24 after T14 part one, T5 and T6; resumed on
2026-11-25 ("Continue").

| Item | Now |
| --- | --- |
| Last green commit on main | `bbf85bb` (2026-12-22; branches and past versions, project settings as a dropdown and short rows) |
| Done and on main, section 39 to 42 | T34 and T41 (short details of a task and a person, side panels on a desktop), T38 (add a task in place), T39 (a person is named first), T40 (no people yet is a hint), T35 (plan health within reach), T31 (filters on the Plan tab), T43 (dragging on the Plan tab): spec sections 39 to 42 |
| Done and on main | T10 (GitHub sign-in through the relay, live), T36, T37, the goldens on Ruby 3.4, T29 (editor text size), T30 (jump to definition), T32 and T33 (dates, effort, progress, moving and deleting on the Plan tab), T28 (the last-schedule cache, evidence below), T23 (perf and a11y audit specs), polish 23 and 29 to 37, T21 (13.1 and 8.1 audited; gaps filled; 8.1 #8 asserted end to end), polish 20 (the Gantt toolbar fits at every width; the legend follows the selection) and 21 (the edge scroll follows the dragging pointer), T22 (13.2, 16.1 and 16.2 audited against the specs; the one gap, a rate-limited commit, added), T25 help page in the app (`help/where-your-plans-live/`, linked from Settings and the landing FAQ), T20 (two-device fixtures, checked with the real merge), T25 docs part (help page `docs/help/where-your-plans-live.md` fact-checked against the code, README, CHANGELOG, landing copy: the schedule diff replaces save, sync and offline as coming), T17 (Settings, the install hint with the iOS steps, Save to the folder automatically, Reload from Settings), T19 (the CSP as a meta tag on every page and as `dist/_headers`, inline-script hashes, csp-check, the secret scan, the bridge patch that loads the js gem without eval), T1 (ADR-0019, ADR-0020 and amendments), T3 (interfaces), T4 (plans kept in the browser), T5 (folder provider, import, export), T8 (GitHub provider and its fake), T15a (plan chooser, folder controls), T15 GitHub part (sign-in, repository pick, Save to GitHub, Reconnect), T27a and T27b (New file), T7 (sync controller), T11 (service worker, offline, update flow), T14 part two (Commit sheet, queue, needs review, Ctrl/Cmd+S), T12 (wasm code cache; uncompressed on Chromium only), T16 (conflict view), the merge follow-ups (moves, resources at two levels, declarations, the oracle; round 6: no final newline, overlapping pairs, step size), T6 (merge), T13 (the app ships the pinned OpenSSL-free ruby.wasm; no licence exception), T14 part one (sync status control and panel; polish 22), T18 (export of the Gantt as PNG and of tasks as CSV) |
| Also in progress | T13 hardening (attestation, pin checks; reviewed, waiting on the user's check of the attest action's commit) |
| T26, gate evidence | Written below; approved 2026-12-22 |
| Waiting on the user | the decisions below; the real-device smoke (18.15) |
| First-load bytes | Visual-first 347,678 of 360,000; Text-first 460,818 of 470,000 (local build, 2026-12-22) |
| iPhone 14 skips | None outside the allowlist (6 of 6 entries used); the four folder tests skip by capability (no `showDirectoryPicker` in WebKit) |
| CI wall time | About 20 min; the target stays waived (18.19) |

## Gate criteria and evidence (2026-12-22)

The release under test is `ec4df41`, live at `https://jackhale98.github.io/mainspring/`. GitHub Pages is the staging origin
for now (18.14). Its CI run is 51068516938: 41 checks passed, 1 skipped (the timing tier, which does not block). End to
end, passed / skipped by design / failed: desktop 744 / 370 / 0, Pixel 7 686 / 427 / 0 (one more passed on its second try), iPhone 14 668 / 446 / 0.
The timings and hashes below are from a local run on 2026-12-22 of the next build, which adds T42.

**1. "End-to-end tests edit the same plan on two simulated devices, merge, and produce a valid schedule": met.**
`sync-two-devices.spec.ts`, three cases on desktop, Pixel 7 and iPhone 14. In each one both devices and the remote
hold the same bytes, the plan schedules without errors, and the result equals the independent schedule of the expected text.

| Case | SHA-256 of the merged files, the same on all three projects |
| --- | --- |
| Clean: two attributes of one task, and a new task | `04fae3f3b60f3d82727f992dd0ecf5d35a0d865a870ff3384e1902c424f8c5e0` |
| Conflict: one attribute, Take theirs | `5cf483671d0ed8d816509d5caa40abaf9803a3e617a19d921a9a9afc5e473314` |
| Blocked: a dependency on a deleted task, fixed in the text | `b702f449d16319f736557fcd63027f5283b22130e814ba11abf4a1bc570b1831` |

Pictures: `phase-4/t16-*` (the conflict view), `phase-4/t14b-review-error-*` (the blocked state).

**2. "The app opens and schedules offline after one visit": met**, with one step not covered by a test on iPhone.
`offline.spec.ts` on the production build. A commit made offline and sent later (step 5) runs on desktop and Pixel 7;
on iPhone it is the allowlist's `webkit-sw` entry, so it is part of the real-device smoke. Milliseconds from
navigation, on a shared 4-core machine with two browsers at once:

| Offline, from the cache | Desktop | Pixel 7 | iPhone 14 |
| --- | --- | --- | --- |
| The app shows | 235 | 371 | 701 |
| First schedule on screen (the phones show the kept one first) | 3,369 | 757 | 2,375 |
| Engine ready | 3,335 | 2,672 | 6,849 |

The quiet-machine figures are in the T23 audit below (engine ready in 2.0 s; iPhone 5.8 s, decision 10). In this run the
iPhone's engine took 24.7 s after an offline reload; WebKit has no wasm code cache and shared the machine with a
second browser. The smoke on a real iPhone should look at it. Pictures: `phase-4/offline-*`.

**3. "MVP release deployed to the staging origin": deployed; the checklist has open items.**

| Checklist item | State |
| --- | --- |
| Deployed, `version.json` names the build | Done: `ec4df41a-202612221347` |
| ruby.wasm without OpenSSL, golden parity on it | Done: 72 of 72 (T13) |
| No licence exception, notices updated, no Apache-2.0 runtime dependency | Done: `licenses.mjs` in CI |
| Policy and headers | The policy is live as a `meta` tag. Pages cannot send headers, so `_headers` waits for a host that can |
| Secret scan | Clean, in CI |
| GitHub App and relay | Live. Sign-in with a code works; sign-in on GitHub's page waits for the user's callback URL and client secret |
| Goldens on Ruby 3.4 | Done |
| Real-device smoke (18.15) | **Open: the user** |
| T13 hardening: the attest action's commit | **Open: the user** |

### Phase deliverables (16.4)

- Folders, files and GitHub, the conflict view, the schedule check before a commit and generated messages: `folder`,
  `files-fallback`, `github-provider`, `sync-commit` and `sync-conflict` specs, green on all three projects (folders skip by
  capability on iPhone). OneDrive and Dropbox come later (18.1).
- Service worker, install prompt, offline queue: `offline`, `pwa-update`, `settings` and `sync-queue` specs.
- Asked for during the phase, all with specs: sections 36 to 47.

### T42, branches and past versions (section 44)

- `sync-versions.spec.ts`, four tests on desktop, Pixel 7 and iPhone 14, with axe. 21 unit tests on the fake GitHub.
- Reviewed with reproduction: two serious findings (restoring a version could revert another plan of the folder; a second
  tab taking the plan while a branch was made left a duplicate) and nine smaller ones. All are fixed; those in the logic have a test each.
- Pictures: `phase-4/t42-*`.

### Sizes (gzip, local build, 2026-12-22)

| What | Bytes | Limit |
| --- | --- | --- |
| Visual-first load | 347,678 | 360,000 |
| Text-first load | 460,818 | 470,000 |
| The whole app's JS | 804,952 | 810,000 (raised from 800,000 for T42) |

### CI time

The longest test job took 12.3 minutes against a plan of 8, because the split used times from November. It now uses the
times of run 51068516938, with 7 desktop and 6 Pixel 7 jobs (5 and 7 before). Planned longest job: 7.8 minutes.

## Decisions taken on 2026-12-22 (user)

- **Polish 24 to 27 come before the Phase 4 gate,** not after it: filters on the Plan tab, dates, effort and
  progress on the Plan tab, the editor's text size, jump to definition (spec section 36). The kanban view stays
  in Phase 5 with its own ADR.

## Goldens on Ruby 3.4 (recorded 2026-12-22)

The app's engine is CRuby 3.4.1; the goldens were recorded by native TaskJuggler on Ruby 3.3.6. Ruby 3.4.1 was
built in the session from the source pinned in `engine/ruby-wasm/inputs.json` (SHA-256 checked), and
`golden:verify` ran on all 72 plans with the gems of `engine/golden/Gemfile.lock`. **Every plan's schedule and
messages are identical.** The one difference in each file is the recorded version (`/native/ruby`: 3.3.6 against
3.4.1), and the sort and time-zone checks pass on 3.4.1. **Recorded on 2026-12-22 with
the user's approval:** 72 files, where only that line changed, and the timings file.

## Landing copy (2026-12-22)

Visual editing, workload and people, plan health, folders and GitHub, and offline use moved from "coming" to
"What works today". Still coming: schedule diff, scenarios and baselines, progress board. The hero note
the user had worded is replaced, since it said dragging was coming next. `landing.spec.ts` passes on desktop,
Pixel 7 and iPhone 14 with axe in light and dark. Pictures: `phase-4/landing-copy-*`.

## T28 evidence (the last-schedule cache, spec 35.3)

- `schedule-cache.spec.ts`, three repeats on desktop, Pixel 7 and iPhone 14: 87 passed (A1, A2, A3, A8, A9).
  The unit, property and engine tests (A2 to A5, A8) pass in CI.
- A7, the write's put on `fedora-res` at 4x CPU: desktop 38 ms, Pixel 7 43 ms (limit 60 ms); iPhone 14 6 ms
  (WebKit has no CPU throttle).
- A10: the chunk is lazy, 1,975 bytes of its 2,000, fetched after the first paint.
- Reviewed, no correctness bug open. Nightly green from 18 to 21 December.

## Decisions taken on 2026-12-17 (user)

- **Last-schedule cache in Phase 4** (T28, ADR-0015, spec section 35). It is built after the CI fix and the two Nightly engine bugs, before T24 and T26.
- **First-load caps raised to Visual-first 360,000 and Text-first 470,000** (18.16): the day's phone and desktop fixes took Text-first to 455,713 in CI's build (over 455,000); the user first chose 456,500, then raised both further, since a few hundred bytes cost a millisecond or two ("it doesn't save us that much"). The caps stay as alarms for a large jump; small fixes under them need no sign-off. T28 keeps its own criterion (A10: at most +500 bytes per first load).
- **ADR-0015 accepted**, with samples opened unchanged cached too (its Text-first cap of 455,500 was replaced by the 470,000 above); "same engine" is the build id for now (a finer engine identity can come later).
- **Reuse rule:** the same text (a hash of every plan file and the entry), the same engine build, and for a plan whose `now` comes from the clock, the same calendar day. A new day runs again; within a day, clock-based figures may be a few hours old. On a hit the engine boots but does not schedule.
- **Plan tab and editor requests** (polish 23 to 28): the Plan tab's tap that jumps to the text is a bug and is fixed in Phase 4; filters and a details line on the Plan tab, the editor's text size and jump to definition come after the Phase 4 gate; a kanban view is Phase 5 with its own ADR, its columns from progress (`complete` and the status date).
- **ADR-0015 #8 amended:** the first run waits for the cache while the engine boots, and at most 500 ms after the
  engine is ready (it was 500 ms from the start). IndexedDB opens slowly on WebKit, and the engine is not ready before then anyway.
- **A7:** the idle-time save may take up to 60 ms on the main thread at 4x CPU; everything else stays under 50 ms.
- **A10:** the cache is a lazy chunk with its own 2,000-byte cap.

## Decisions taken on 2026-12-02 (user)

- **Conflict view DOM budget raised to 1,800 nodes** for 50 conflicts (was 800; spec 12.2). T23 measured 1,670.
- **Merge speed:** the per-step rule stays (12.5 ms desktop, no task over 50 ms at 4x); the whole merge is 50 ms p90
  when clean and 75 ms p90 with a conflict (spec 12.2). T23: fedora-res 34.9 and 68.4 ms.
- **12.3 amended to match what shipped:** focus on the conflict view's heading, labelled groups with radio groups,
  the masked text token field (a screen-reader check joins the real-device smoke), and the status control's name.
- **Landing copy:** bring it up to date before the staging release (Phases 2 and 3 features no longer "coming").

## Decisions taken on 2026-12-01 (user)

- **Offline step 5 on iPhone 14.** The test of a commit made offline and sent back online (16.2 step 5)
  skips on WebKit through the sixth and last allowlist entry (`webkit-sw`): Playwright's WebKit does not
  route a request the service worker passes on, so the GitHub fake cannot answer. It runs on desktop,
  Pixel 7 and under `/mainspring/`; on an iPhone it is covered by the real-device smoke before the release.
- **Whole-app guard.** `TOTAL_CAP` in `scripts/js-sizes.mjs` is 720,000 bytes gzip (was 700,000). The growth
  from T11 and T14 part two is in lazy chunks with their own caps; the first-load caps are unchanged.
- **Wasm code cache (T12, 9.3): adopted** at the measured 23% repeat-visit gain on a quiet desktop
  (criterion 25%; 38% under load). The boot long task is gone and the engine cache grows by about 24 MB.
  Spike note: `docs/phases/phase-4-spike-t12.md` (with the T12 merge). The uncompressed engine is
  stored on Chromium only; Safari and other WebKit browsers keep the compressed one (about 9 MB), since
  WebKit has no wasm code cache (user, 2026-12-01).
- **T13 (user, 2026-12-02).** The build is accepted as "the same interpreter and files, not the same
  bytes", with hardening next; Rust's `compiler_builtins` is covered by the LLVM-exception acceptance;
  the binary stays committed in the repository.
- **Whole-app guard raised to 780,000** bytes gzip (from 720,000) for T16, T15 and T17; every lazy
  chunk keeps its own cap.
- **Conflict view Edit… is an inline field** (phase-4.md section 30), not the main editor: both sides
  and the original are shown above it; the engine checks the result on Apply. Accepted.
- **Commit sheet and Ctrl/Cmd+S (phase-4.md section 29).** The desktop Commit window is the shared bottom
  sheet, centred, not a separate dialog; Ctrl/Cmd+S opens the Sync panel when there is nothing to save or
  commit directly. Both kept.

## Decisions waiting for the user

1. **First-load allowance.** Settled by section 27 (caps as tripwires); kept here until the gate.
2. **New errors or warnings after a merge mean "needs review"** (the merge contract's G3, a
   requirement on T7): an amendment to 18.9, which today only blocks a merge that does not schedule.
3. **Two tasks or two resources appended at the same place by both sides** are a conflict with
   "Keep both" (rule 3). Merging them without asking would be a spec change.
4. **Settled 2026-12-22 (user): the plan's name on phones** has a row of its own (T36, spec section 37), so it reads
   whole at 320 px too.
5. **`ruby/setup-ruby`** runs at its moving `v1` tag in `ruby-wasm.yml`; pin it to a commit the user
   trusts.
6. **Two ADRs are numbered 0016** (`0016-trial-shared-page.md`, `0016-ui-hardening.md`).
7. **T17: "Save to the folder automatically" is one preference per browser,** not per plan as 18.6 reads
   (spec section 33): a stored plan's location cannot be updated yet. Per plan needs a store method.
8. **T17: the install hint shows on a visit after a plan was kept** (as the persistence request), never on a
   first visit; showing it right after the first save is a one-line change (section 33).
9. **T19 spec changes (section 34, ADR-0020 amendment of 2026-12-02):** `img-src` without `blob:`, and
   `_headers` written to `dist/` at build time instead of `public/`, because its hashes come from the build.
10. **iPhone 14 offline engine ready is 5.8 s** against 4 s (WebKit has no wasm code cache; recorded under ADR-0016).
    Desktop 2.0 s, Pixel 7 2.0 s.
11. **"Needs review" after a fix both devices made alike** (found 2026-12-17 from the Nightly merge
    failure of 2026-12-10). `src/lib/sync/check.ts:51` allows `max(0, ours + theirs - base)` of a
    message, so a warning both sides fixed the same way is subtracted twice: when another warning of
    the same kind remains, the merge shows "needs review", and `stillOver` then wants that kind at 0,
    so the person would have to remove a warning both sides already had. It errs safe (one tap to
    accept). The property test now bounds from the common edits (`common-testing.ts`); the app could
    do the same with one more engine run in sync (a spec 26 change). Recommended: after the Phase 4
    gate.
12. **Tabled (user, 2026-12-17): the merge as a portable tool.** A TaskJuggler-aware git merge
    driver, mergetool and schedule check outside the app. Suggested path when it is taken up: after
    the Phase 4 gate, an internal package (grammar, index, workspace, merge) with a one-file
    `git-merge-tjp` command and an ADR; a repo of its own only once it has an outside user.
13. **Settled 2026-12-22 (user): the sign-in relay holds the client secret,** for sign-in on GitHub's own page (ADR-0019,
    amendment of 2026-12-22; spec section 45).
14. **Settled 2026-12-22 (user): the goldens are recorded on Ruby 3.4** (above).

## Open items and watch list

- **T23 audit, 2026-12-02** (quiet machine, ffaf0b06). 12.1: Visual-first 344,440 and Text-first 452,680 on the
  production build (the CI build with dev pages is about 2 KB more: 346,615 and 454,905 after the gesture fix);
  several lazy chunks within 1 to 2% of their caps (commit-sheet 5,049 of 5,100, conflict-view 9,712 of 9,900,
  github 11,622 of 11,800). 12.2: autosave stored in 419 to 495 ms (1x and 4x), its own work about 2 ms; the 4x
  longest task (74 ms desktop) is the editor's keystroke handling, not the save; reload +67 ms; folder save 21 to
  43 ms; conflict view open 72 to 298 ms; offline shell 215 to 231 ms, engine ready 2.0 s (desktop, Pixel 7).
  12.3: announcements, keyboard (token field, device-code Copy), 44 px targets and axe in light and dark pass on
  all three projects. Lighthouse is not installed here; in-page vitals: `/app/` desktop FCP/LCP 208 ms, CLS 0.011;
  mobile (4x CPU, slow 4G) FCP/LCP 4,168 ms, blocking 671 ms. Phase 3's `health-checks` chunk (10.6 KB) is in
  the Visual first load: a candidate to cut in Phase 6.
- **T17 and T19, merged 2026-12-02** (CI green on 19b58c2a). Reviews: T17 approved with small fixes (the
  hint's chunks now wait for the first result and skip an ended hint or an installed app; a failed load retries
  from Settings), T19 approved with small fixes after reproduction (csp-check now fails any `connect-src`
  origin but the build's relay; the secret scan finds tokens joined by `_` or `-` and prints kind and length
  only; the bridge patch raises on a changed js gem). Golden parity held; the engine boots with string eval
  disallowed. Watch: iPhone `offline.spec.ts:32` failed once locally at the "edit reschedules offline" step
  and passed on rerun; the relay path of the CSP is untested until a build has a relay (T10).
- **Engine switch (T13 finish), merged 2026-12-02.** The app ships the pinned OpenSSL-free ruby.wasm
  (CI run 45285093072, main@228ba72c; artifact digest verified by the reviewer). `ruby.*.wasm.gz`
  9,058,728 → 7,400,615 bytes (raw 30,635,497 → 24,917,993); engine precache 9.51 → 7.85 MB; golden
  parity 72/72; no OpenSSL, Digest or SecureRandom loaded. The 0.85 s first-run gap did not reproduce
  (first Fedora schedule 2,413 against 2,409 ms, same session). The licence check has no exception.
  Follow-ups (user, 2026-12-02): a build attestation and a pin script that checks the run and the
  artifact digest (the rebuild check does not compare the data section, ADR-0020); the Pages guard
  should hash the deployed interpreter, not trust the manifest; the components list should be checked
  against the binary.
- **Merge, outside its guarantee (types.ts G3).** Interactions across blocks or files and meanings that
  span keywords are left to the schedule check; the cases known to pass the engine silently are named
  there. A move across files keeps a coarse conflict.
- **T7 must know** (contract notes in `src/lib/storage/types.ts`): a folder's `moved.head` can equal
  the base after a content-only change, so always read and merge by text; an added file can be left
  empty by a failed write; `MergeContext.files` wants ours' parsed files.
- **T7 known limit.** A pending merge followed by a later conflict, where the newer remote head
  reverted the pending change, can merge wrongly. Rare; recorded rather than fixed in T7.
- **Merge: twin across runs fixed (2026-12-01).** A statement both sides added, kept once, could be left out
  of one side of a conflict, so taking that side dropped it. Fixed with a property that resolves every
  conflict both ways (`resolution-testing.ts`) and deterministic cases (`ends.test.ts`, `swap.test.ts`).
  The four follow-ups from its review (a moved single-valued statement, a resource added at two levels,
  a declaration emitted after a conflict, the oracle's "doubled" rule) were fixed on 2026-12-01
  (`tests/fidelity/merge-cases.test.ts` schedules every resolution of each). Round 6 (2026-12-01) fixed a
  file with no final newline (lines were joined), a resource added at two levels with edits between the
  copies (now one span conflict, not the whole file; overlapping pairs are one conflict), and steps over
  budget (the long ones were GC pauses; without them the longest step is 4.1 ms). Still open:
  1. **Two resources added at two levels whose top-level copies meet in one conflict** (`nested`: each
     side adds one inside a group and the other at the top level, at the same place): every choice
     declares one resource twice, and the engine refuses it (`resource_exists`), so only Edit… resolves
     it. Loud, not silent; rare. The oracle's G3 exemption should require one resolution that declares
     every resource once.
  2. **A trailing blank line** after a merge where a side had no final newline (whitespace only).
  The swap law still fails for adjacent independent deletions grouped in one region (both resolutions
  are safe). The oracle's remaining blind spots are made-up results only (no real merge found).
- **`src/lib/tjp/merge/supplements.ts` has no unit test beside it** (CLAUDE.md); older than Phase 4's
  merge fixes. Add one with the next merge change.
- **CI, 2026-12-01:** the clipboard export test (`export.spec.ts`) timed out twice at 5 s on one desktop
  shard, no toast at all; it now waits 20 s for the drawing (it passed on the next run).
- **Flaky under load, seen once each locally:** `folder.spec.ts` "asks which plan in a folder of
  several" (passed 16 of 16 when repeated); `src/lib/gantt/hit.test.ts` "does not allocate per call"
  (passed alone; failed once in CI on 2026-12-01 at 4,054,304 of 4,000,000 bytes, now measured after a
  warm-up loop). The codec and autosave property tests got explicit 30 s timeouts.
- **Store writes carry no session token (2026-12-02).** The autosave model test failed on seed
  1152986735 because its fake slow save called the store after the same tab had taken the plan back; the
  app never does that (reviewed path by path), so the model was fixed. One narrow window remains: in the
  no-Web-Locks fallback, an "Open here instead" can be granted a few ms before the old session stops,
  and a save over 3 s that settles in that gap would overwrite the plan and make the new session's next
  save a silent no-op. Proposal for an ADR: `open(own)` returns a token that every write takes, so the
  store enforces the rule instead of its callers.
- **Unverified on real devices** (18.15, at the release): Safari's clipboard for "Copy Gantt as
  image"; T15's pickers and share sheet on an iPhone; whether Chrome or Safari still offers to save
  the GitHub token (the field is a masked text field outside a form; Firefox falls back to a password
  field and may offer); sign-in and the write probe against real GitHub.
- **Before the release:** the goldens are recorded on Ruby 3.4 (compared on 2026-12-22, decision 14).
