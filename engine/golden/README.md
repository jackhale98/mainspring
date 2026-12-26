# Golden corpus

Plans whose native TaskJuggler outputs the browser engine must reproduce exactly
(`docs/phases/phase-0.md`, section 6). `manifest.json` lists them; `expected/<id>.json`
holds each plan's recorded output.

The manifest holds 80 plans: the five upstream examples (read in place from
`engine/tj/examples/`), the PoC sample, the 31 synthetic plans below, the 9 bridge fixtures
(see "Bridge fixtures" further down), the three Gantt plans (see "Gantt fixtures" below),
`fedora-res` (Fedora 20 plus a generated resource pool, `generators/fedora-res.mjs`; phase-3
18.1), the 12 workload fixtures in `tests/fixtures/workload/` (kind `workload`) and the 18 health
pass and fail plans in `tests/fixtures/health/` (kind `health`, one pair per check H1 to H9).

Every golden holds result schema 5 (`GoldenFile.schemaVersion`, `GOLDEN_SCHEMA_VERSION` in
`lib.mjs`): the phase-0 fields, the bridge v2 fields of `docs/phases/phase-2.md` 6.1 (ADR-0007),
the v3 fields of `docs/phases/phase-3.md` 6.1 (ADR-0014), the v4 fields of
`docs/phases/phase-5.md` 5.3 (ADR-0023), and the two v5 keys `journal` and `costs` (ADR-0029, ADR-0030;
see "Fields worth knowing"), which only plans with status notes or a `balance` have.
A golden of another schema fails the parity test with one line that says to re-record it.

Cross-check limits: tj3's task report (`cross-check.tji`) checks task dates, dependencies (the
other task and which ends each edge joins), every `complete` the plan sets, and since schema 4
the expected progress and the gauge, but:

- TaskJuggler has no report column for dependency gaps, the scheduling direction, the
  project's working time or the unit day counts (`dailyworkinghours`, `weeklyWorkingDays`,
  `monthlyWorkingDays`, `yearlyWorkingDays`). Only parity and the fixtures cover those.
- The precursors column cannot tell a task's own `depends` entry from another task's
  `precedes { onstart }` entry that names it: both print as `<other> ]->[`
  (`TaskScenario#query_precursors`, `TaskScenario.rb:1466-1493`). Parity and the fixtures
  `syn-07-deps-onstart-onend` and `syn-08-deps-gaps-alap` cover which list an edge is in.
- Precursors are compared only for results that are `ok`. A run that stops with an error may
  stop inside `TaskScenario#Xref`, so tj3's lists hold only the tasks it reached, while the
  golden lists every entry TaskJuggler would accept (`bridge-xref-stop`). A `complete` the plan
  sets is compared for every run.
- The gauge and the completion tj3 calculates for a task without a `complete` are compared only
  for results that are `ok` too: tj3's queries for both compare dates such a run may not have set.
  tj3 prints the integer part, and for a task with a `complete` of its own that value alone; parity
  and `syn-24-status-date-progress` cover the rest of `expectedComplete`.
- No report shows a task's `booking` lines, its limits or a person's, how an allocation picks
  (`select`, `persistent`, `mandatory`) or the tracking scenario. Parity and the fixtures cover them
  (`syn-03`, `syn-04`, `syn-06`, `syn-15` and `syn-25` to `syn-27`).
- The recorder's cross-check does not look at `journal` and `costs`. Costs are compared with
  TaskJuggler's own reports by a test, from values recorded once (see "Costs against native reports").
  A note's fields and the alerts are covered by parity and the fixtures (`syn-29`).

The weekly load report (`cross-check-load.tji`, schema 3) checks every resource's bookings
times efficiency, free time, time off and four leave types against `bookings`, `workingTime` and
`leaves`, and the week start day against `weekStartsMonday`, but:

- TaskJuggler keeps no leave names, so `ProjectInfo.leaves[].name` is null in every golden and
  nothing checks it; the global leaves' types and bounds and `allocate` are covered by parity
  and the fixtures only (`syn-13`, `syn-15`, `upstream-tutorial`).
- Only `annual`, `special`, `sick` and `unpaid` have a report query of their own. `project`,
  `holiday` and `unemployed` are checked through the time-off total (`timeoffdays`), which is
  weighted by efficiency, so not for a resource whose efficiency is 0.
- A leaf's `freetime` prints whole 24-hour days (TaskJuggler divides integers), so it checks free
  time to the day; `freework` (weighted by efficiency) checks it exactly.
- The celltext column reads each cell's period one week late (see the `.tji` header), so the
  last week's free time, time off and leaves are checked in the frame totals only. Its effort is
  checked in the plain weekly column, like every other week's.
- Plans without resources (Fedora 20, the to-do list and most bridge fixtures) get no load
  report.

Details are in "What a run does", step 4.

Known item: `ProjectInfo.workingTime` is read one scoreboard slot at a time through the public
`Project#isWorkingTime`, so its cost grows with the frame and the resolution. In the browser
engine it measured 7 to 14 ms for Fedora (14,640 slots) and 28 ms at best for
`upstream-todolist` (43,800 slots, five years at one hour); natively about 0.2 µs a slot. It is
left as is for now (phase-2 T2 review); a faster read would need TaskJuggler's private
scoreboard.

## Gantt fixtures

Phase 2 (T3). `gantt-manipulation` is the workspace `tests/fixtures/gantt/manipulation/` (a
`plan.tjp` plus `lib/resources.tji` and `lib/build.tji`), with the shapes the direct-manipulation
rows need (phase-2 spec 7.1). `gantt-200` and `gantt-500` are generated by
`node engine/golden/generators/gantt-plans.mjs` (seeded, no clock; exactly 200 and 500
`task` declarations, 10 and 20 resources). Check without writing with `--check`. Regenerate and
re-record the three native goldens in one step with
`node engine/golden/record-native.mjs --only gantt-manipulation --only gantt-200 --only gantt-500`
(needs Ruby 3.4.x).

The record command does not run the generator. After changing `gantt-plans.mjs`, run it
first, then commit the plans, then record. The recorder refuses to run while `engine/bridge` or
any manifest root outside `engine/tj` (including `tests/fixtures/gantt/manipulation`) has
uncommitted changes. CI checks both generators with `--check`.

Deviations from the phase-2 spec (T3):
- The workspace path follows section 7.1 (`tests/fixtures/gantt/manipulation/`), and the
  manifest id is `gantt-manipulation`.
- Only effort leaves carry allocations. Length and duration leaves with allocations gave native
  `allocate_no_assigned` warnings whose lines the hand-written diagnostics table cannot express.

## Synthetic plans

Synthetic TaskJuggler plans for Phase 0 (spec section 6.1). Each plan's header comment names the feature it targets. Validate a plan with native tj3 from its own directory (the run command uses `poc/stubs` until `engine/stubs` exists):

```
ruby -I /ABS/WORKTREE/poc/stubs -I /ABS/WORKTREE/engine/tj/lib /ABS/WORKTREE/engine/tj/bin/tj3 --no-reports --silent plan.tjp
```

| id | entry | features | expected outcome |
| --- | --- | --- | --- |
| syn-01-shifts-resource | `plans/synthetic/01-shifts-resource/plan.tjp` | shift definitions; resource shifts with date ranges; leaves inside a shift | ok (exit 0); build (34d) runs 02-02 to 03-05 through the shift leave 02-16/17, past partTime end 02-27 and into fullTime |
| syn-02-shifts-allocation-task | `plans/synthetic/02-shifts-allocation-task/plan.tjp` | per-allocation shifts (one body per allocation); task-level shifts | ok (exit 0); part3 ranged shifts and part4 task shift overlap the work (part4 ends 02-13 instead of 01-21) |
| syn-03-limits-resource-max | `plans/synthetic/03-limits-resource-max/plan.tjp` | resource limits: dailymax, weeklymax 14h, monthlymax 48h | ok (exit 0); alpha ends 02-24 (was 02-12 with weeklymax 20h) |
| syn-04-limits-task-min-per-resource | `plans/synthetic/04-limits-task-min-per-resource/plan.tjp` | task limits with `{ resources r }` per-resource upper limits; dailymin/weeklymin (no-op in 3.8.4) | warning (exit 0): `plan.tjp:65` task `minimums.f` end "is too late"; no warning for the min limits (never checked) |
| syn-05-scenarios-tree | `plans/synthetic/05-scenarios-tree/plan.tjp` | nested scenarios; `active no`; scenario-prefixed attributes | ok (exit 0) |
| syn-06-scenarios-tracking | `plans/synthetic/06-scenarios-tracking/plan.tjp` | trackingscenario; bookings in the tracking scenario (task and resource via supplement); complete; fixed now | ok (exit 0); actual projects `second` to 02-16 after real bookings, plan does not |
| syn-07-deps-onstart-onend | `plans/synthetic/07-deps-onstart-onend/plan.tjp` | depends and precedes with onstart and onend (incl. `precedes ... { onend }`) | ok (exit 0); h ends 01-20 17:00 with g |
| syn-08-deps-gaps-alap | `plans/synthetic/08-deps-gaps-alap/plan.tjp` | gapduration, gaplength, scheduling alap, precedes chains | ok (exit 0) |
| syn-09-tz-dst-berlin | `plans/synthetic/09-tz-dst-berlin/plan.tjp` | timezone Europe/Berlin; work across March and October DST | ok (exit 0); spring crosses 03-29 (+0100 to +0200), autumn 10-19 to 10-30 crosses 10-25 (+0200 to +0100) |
| syn-10-tz-fractional-offset | `plans/synthetic/10-tz-fractional-offset/plan.tjp` | Asia/Kathmandu (+05:45); timingresolution 15min | ok (exit 0) |
| syn-11-tz-southern-sydney | `plans/synthetic/11-tz-southern-sydney/plan.tjp` | Australia/Sydney; southern DST (2026-10-04, 2027-04-04); year boundary | ok (exit 0); octwork crosses +1000 to +1100, aprwork +1100 to +1000 |
| syn-12-tz-unset | `plans/synthetic/12-tz-unset/plan.tjp` | no timezone (UTC default) | ok (exit 0) |
| syn-13-calendars-leaves | `plans/synthetic/13-calendars-leaves/plan.tjp` | global leaves (holiday, annual, special, sick, unpaid, unemployed); resource leaves; vacation, each inside scheduled work | ok (exit 0) |
| syn-14-workinghours-resolution | `plans/synthetic/14-workinghours-resolution/plan.tjp` | project and resource workinghours (resource without own hours; weekly limit); dailyworkinghours; weekstartsmonday; timingresolution 15min | ok (exit 0); weekstartsmonday observed NOT to change the schedule in 3.8.4 |
| syn-15-allocate-select | `plans/synthetic/15-allocate-select/plan.tjp` | alternatives with select maxloaded/minloaded/minallocated/order; persistent; mandatory | ok (exit 0); picks: maxl ada, minl cy, mina bea, ordered dev; sticky p1 only (fluid q1+q2); pair ends 03-10 |
| syn-16-constraints-violations | `plans/synthetic/16-constraints-violations/plan.tjp` | start, end, minstart, maxend constraints; unmeetable constraints | ok (exit 0) with warning: `plan.tjp:24` "The start time (2026-01-05-09:00-+0000) of task limits.tight is too early. Must be after 2026-02-02-00:00-+0000." |
| syn-17-priority-efficiency | `plans/synthetic/17-priority-efficiency/plan.tjp` | priority contention; efficiency; user booking exceeding planned effort | ok (exit 0) with warning: `plan.tjp:49` "The total effort (3.5d or 28.0h) of the provided bookings for task contend.booked exceeds the specified effort of 2.0d or 16.0h." |
| syn-18-structure-include-macro | `plans/synthetic/18-structure-include-macro/plan.tjp` | include from subfolders; macro; supplement; extend; non-ASCII names | ok (exit 0) |
| syn-19-errors-parse | `plans/synthetic/19-errors-parse/plan.tjp` | syntax error inside an included .tji; multi-byte text before the bad token | error (exit 1): `lib/broken.tji:6` "Unexpected token '@' found. Expecting '}'"; native column is 0, the bridge column is settled in T4/T9 |
| syn-20-scale-1000 | `plans/synthetic/20-scale-1000/plan.tjp` (generated) | 1,000 leaf tasks; 54 resources in 6 groups; 4-level nesting; phases chained across time | ok (exit 0); schedule runs 2026-01-05 to 2028-11-30 |
| syn-21-tz-dst-edges-newyork | `plans/synthetic/21-tz-dst-edges-newyork/plan.tjp` | America/New_York (west of UTC); task starts and ends, leaves, working hours and `now` at the exact edges of the 2025-11-02 overlap and the 2026-03-08 gap (see "Time-zone edge cases") | ok (exit 0); overlap 01:00 is 06:00Z, gap 02:00 is 07:00Z; the gap leave ends at 07:30Z |
| syn-22-tz-kathmandu-resolution | `plans/synthetic/22-tz-kathmandu-resolution/plan.tjp` | Asia/Kathmandu (+05:45) then `timingresolution 30min`: the cap TaskJuggler reads with `Time#getlocal` (see "Time-zone edge cases") | error (exit 1): `plan.tjp:9` too_large_timing_res "The maximum allowed timing resolution for the timezone is 15 minutes." |
| syn-23-unused-resources | `plans/synthetic/23-unused-resources/plan.tjp` | 37 people, 35 of them used by no task (no scoreboard: the bridge computes their working time and leaves, `serialize.rb` `#unused_scan`); shared and part-time hours, own leaves of every type over global ones, overlapping global leaves, leaves across the frame's ends, a resource with shifts; weekstartssunday; 15-minute slots in Europe/Berlin; a person used only in scenario `late` | ok (exit 0); also the cost case of the T6 review (many unused resources) |
| syn-24-status-date-progress | `plans/synthetic/24-status-date-progress/plan.tjp` | expected progress and gauge at a status date (schema 4): recorded and unrecorded progress; ahead, on and behind; effort, length and duration tasks, one with a half-speed person; milestones; groups, one with a `complete` of its own; a derived scenario | ok (exit 0); `running.on` records exactly the calculated 75 %; `running.hair` is behind by 0.014 points (35.7 against 35.714) |
| syn-25-bookings-no-tracking | `plans/synthetic/25-bookings-no-tracking/plan.tjp` | bookings on running tasks without `trackingscenario`: `sloppy` across nights, a weekend and a leave; two people; lines out of order, in the task, in the person and for one scenario | ok (exit 0); a booked task gets no other work before `now`, `plain` (no booking) starts before it |
| syn-26-bookings-tracking | `plans/synthetic/26-bookings-tracking/plan.tjp` | bookings with a `trackingscenario`, a scenario below it that inherits them and one outside it; two people; tasks without bookings | ok (exit 0); `silent` starts 01-05 in `plan` and 01-14 (`now`) in `actual` and `forecast` |
| syn-27-limits-allocation-options | `plans/synthetic/27-limits-allocation-options/plan.tjp` | limits with `period`, `start` and `end`, and for some people only; `maximum` and `minimum`; limits from the project, a group and a parent task; limits in one scenario; persistent and mandatory with alternatives; `select random` with one candidate; weekstartssunday; 30-minute slots | ok (exit 0); the limits of ana, dee and eli start on Sunday 01-04, before the frame |
| syn-28-custom-attributes-links | `plans/synthetic/28-custom-attributes-links/plan.tjp` | `extend task` and `extend resource` with text, number, date, richtext and reference, with values; a placeholder flag on a resource and one inherited from its group; an allocation with `alternative`, `select order`, `persistent` and `mandatory`; a start-to-start (`depends { onstart }`) and a finish-to-finish (`precedes { onend }`) link with gaps, and a finish-to-start that says `onend`; a group's resource limit beside an own one | ok (exit 0), no warnings |
| syn-29-status-notes | `plans/synthetic/29-status-notes/plan.tjp` | status notes (`journalentry`) on the project, tasks, groups and people, with author, summary, details and flags; four `alertlevels` of the plan's own; two notes with one date; a note without `alert` and one without a headline; Europe/Berlin | ok (exit 0); `core` shows `watch` over the older `late` of its subtask `ui`; `field` shows `stop` from the newer note of `depot`; `site` shows the worse of its two |
| syn-30-frozen-changed | `plans/synthetic/30-frozen-changed/plan.tjp` | a plan frozen by native `tj3 --freeze` (`plan-bookings.tji`, as it wrote it), then changed: a leave on a day that is booked, a smaller effort, a new task | ok (exit 0) with warning: `plan.tjp:20` "The total effort (10.0d or 80.0h) of the provided bookings for task p.design exceeds the specified effort of 8.0d or 64.0h."; no task that has begun moves, `extra` starts on 01-21 |
| syn-31-costs-accounts | `plans/synthetic/31-costs-accounts/plan.tjp` | `rate`, `balance`, `currency`; account groups, `credits`, an account with `aggregate resources`; chargesets inherited, purged, split and under two top accounts; every kind of `charge`; a task that ends exactly at a month's start; a person with efficiency 0.8; two scenarios; Europe/Berlin | ok (exit 0); `tidy` and `lent` have no cost or revenue account; the crane's 500 on end falls in February |

Expected task counts (lines starting with `task`, including included files): 5, 5, 6, 8, 5, 5, 9, 9, 5, 5, 6, 4, 6, 6, 15, 4, 9, 4, 2 (plan 19 fails to parse at the include), 1,225 for plan 20, 14 for plan 21, 1 for plan 22 (never parsed: the header fails), 3 for plan 23, and 23, 6, 5, 7, 16, 11, 6 and 13 for plans 24 to 31.

## Regenerating plan 20

`plans/synthetic/20-scale-1000/plan.tjp` is produced by a seeded, deterministic script (mulberry32 with the 32-bit seed 0x5ca1e100 = 1554768128, no `Math.random`, no clock). Regenerate it from the repository root with:

```
node engine/golden/generators/scale-1000.mjs
```

Check without writing: `node engine/golden/generators/scale-1000.mjs --check` (exit 1 if the committed file differs). Do not hand-edit the generated file. Re-running the script must leave `git diff` empty.

## Recording native outputs

`record-native.mjs` produces `expected/<id>.json` and `native-timings.json` from the real
TaskJuggler 3.8.4 in `engine/tj/` on native Ruby. It is a developer script: CI never runs
Ruby, `tj3` or Bundler.

### Setup

- Ruby 3.4.x, the version ruby.wasm runs. Any other version needs `--allow-ruby`, and the
  version is recorded in every golden as `native.ruby`.
- The recorder's gems, pinned in `Gemfile.lock`:
  `BUNDLE_GEMFILE=engine/golden/Gemfile bundle install`. They are `term-ansicolor` (with
  `tins`, `sync`, `bigdecimal`), plus `drb` and `base64`, which Ruby 3.4 no longer ships as
  default gems but TaskJuggler requires on its scheduling path. `mail`, `webrick` and
  `prawn` are never loaded by scheduling or by the cross-check report. Native runs use
  these real gems, not `engine/stubs/`.

### Commands

| Command | What it does |
| --- | --- |
| `node engine/golden/record-native.mjs` (`npm run golden:record`) | Record every manifest plan |
| `... --only <id>` (repeatable) | Record only these plans; other goldens and timings stay |
| `... --verify` (`npm run golden:verify`) | Re-run natively and fail on any difference from the committed files |
| `... --allow-ruby` | Accept a Ruby other than 3.4.x |

With npm, pass options after `--`, for example `npm run golden:record -- --allow-ruby`.

The script refuses to run when `engine/tj` is not the tree pinned in `engine/tj.pin.json`
(modified, untracked and ignored files all count), when Ruby is not 3.4.x, when native Ruby
does not sort ties stably (see below) or disagrees with the time-zone edge-case table (see
"Time-zone edge cases"), or when `engine/bridge/` or `engine/golden/plans/` have uncommitted changes (goldens
must come from committed inputs). Commit plan and bridge
changes first, then record, then commit `expected/` and `native-timings.json`.

**Stable sorting.** TaskJuggler sorts with ties in places (for example the candidates of
`select minallocated` are compared by criticalness only), so its result depends on how
Ruby's `Array#sort` orders equal elements. Natively that is the C library's `qsort_r`.
glibc's is a merge sort in every released version, so equal elements keep their order (its
only unstable path is a fallback when the merge buffer cannot be allocated, far beyond plan
sizes). macOS and musl (Alpine) are not stable. ruby.wasm has no `qsort_r` and uses Ruby's
own unstable quicksort, so the browser bridge loads `engine/bridge/wasm/tj_wasm_sort.rb`,
which makes `Array#sort`, `Array#sort!` and `Enumerable#sort` stable. Native recording
stays unmodified TaskJuggler and never loads that patch: record on a glibc-based Linux such
as Debian or Ubuntu (not Alpine or macOS).

Before every record or verify run the script runs a tie probe twice natively: plain, where
every order must keep ties in input order, and with `tj_wasm_sort.rb` loaded, where every
order must be identical to the plain run. It refuses to run if either fails, so the patch is
checked against native Ruby each time. Before the patch, `syn-15-allocate-select` picked a
different resource in ruby.wasm.

The goldens committed now were recorded with Ruby 3.4.1, the version in the browser engine, on
2026-12-24 (result schema 5, ADR-0029 and ADR-0030). Of the 77 plans recorded before, 74 changed in the
schema number only; `upstream-tutorial`, `upstream-template` and `upstream-todolist` also gained the new
keys, for they have a `balance` or status notes, and nothing else. The schema 4 recording of 2026-12-22 on
Ruby 3.4.1 had every schema 3 field, schedule and message of the one before it, and that one the
schedules and messages of the earlier recording on Ruby 3.3.6 (ADR-0003 #5). `--allow-ruby` is only for trying another version; do not commit from it.

### What a run does

For each plan it runs `engine/bridge/native/record.rb` twice under `bundle exec`, with
`TZ=UTC` and `LANG=C.UTF-8`. `record.rb` loads unmodified TaskJuggler plus the shared
bridge code (`engine/bridge/request.rb`, `engine/bridge/serialize.rb`), never the
`engine/bridge/wasm/` patches or `engine/stubs/`.

1. The files under the plan's `root` that match its `files` globs (default `**/*.tjp`,
   `**/*.tji`) become the request's workspace. `GoldenFile.files` lists them, sorted; the
   parity test sends exactly these files to the worker.
2. They are copied into a private temporary workspace and `<workspace>/<entry>` is parsed
   and scheduled, as the worker does with `/workspace/<entry>`.
3. If the two runs' outputs differ, the plan fails (nondeterminism) and nothing is written.
4. Serializer cross-check: the real `tj3` CLI (`engine/tj/bin/tj3`) runs on the same
   workspace with `cross-check.tji` as a second file and writes a CSV report of every task's
   start, end, precursors, gauge and completion per active scenario. Both sides of the parity test
   share `serialize.rb`, so this is what catches serializer bugs. tj3 must agree with the
   golden on:
   - every task's start and end in every active scenario, row by row;
   - every task's precursors in every active scenario: TaskJuggler's list of the
     dependencies that end at the task (its own `depends` and the `precedes` of other tasks
     that name it), each as the other task's id and which ends it joins (`]->[`, `[->[`,
     `]->]`), compared as a sorted list with the one `cross-check-rows.mjs` derives from the golden's
     `depends` and `precedes`, for results that are `ok` only (see "Cross-check limits"
     above). For any other result the report runs without that column and without the gauge:
     tj3's `query_precursors` reads lists only `TaskScenario#prepareScheduling` creates, so a
     scenario that scheduling never prepared ends the report with a `NoMethodError`, and
     `calcGauge` ends it the same way for a task without dates;
   - every `complete` the plan sets, as tj3 prints it (integer part and `%`). For the others tj3
     prints the completion it calculates, which must be the golden's `expectedComplete` (schema 4,
     results that are `ok`);
   - every task's gauge (schema 4, results that are `ok`);
   - the project's `start`, `end` and `now`, and the list of active scenarios;
   - every message up to the end of scheduling: level, id, file, line and text;
   - when neither side parses: tj3 exits non-zero and its first error has the same id,
     file and line as the golden's.

   TaskJuggler's task report has no column for gaps, the scheduling direction (its
   `scheduling` column prints ASAP for every leaf task, `TaskScenario.rb:1538`), the
   project's working time or `dailyworkinghours`. Those schema v2 fields are covered by
   parity and by the fixtures that exercise them (`syn-07`, `syn-08`, `syn-06`, `syn-13`,
   `syn-14`, the time-zone plans) only.

   Schema 3 (phase-3 spec 5.3): for a golden with resources the same tj3 run also gets
   `cross-check-load.tji`, a `resourcereport` in the plan's own time zone over the frame, in
   hours with 6 fraction digits, with one weekly column of TaskJuggler's own load cells and one
   of eight queries. `cross-check-load.mjs` checks, per resource (groups as the sums of their
   members) and active scenario, against the golden:
   - each week's `effort` equals the bookings in that local week times the resource's
     efficiency (the query is weighted, `ResourceScenario#getEffectiveWork`);
   - `freework` and `freetime` equal `workingTime` minus the bookings (weighted, and in whole
     days for a leaf, as TaskJuggler computes them), `timeoffdays` the sum of `leaves` times
     efficiency, and `annualleave`, `specialleave`, `sickleave` and `unpaidleave` the leaves of
     that type, for each week but the last and for the whole frame;
   - every week starts on Monday when `weekStartsMonday` is true, else on Sunday.
   The weeks are read from the report header, so they are TaskJuggler's own, DST included. See
   "Cross-check limits" above for what this leaves out.

   `cross-check-shim.rb` is preloaded into the tj3 process. It pins `Time.now` for plans
   without a `now` line, lets `-f` still write the report after a scheduling error (tj3
   otherwise ends on the first `TjRuntimeError`), ignores `.taskjugglerrc` files, and dumps
   tj3's own project frame and messages as JSON at exit.
5. Unless `--verify` is given and every plan passed, it writes `expected/<id>.json`
   (`JSON.stringify` of the sorted object with 2-space indent and a trailing newline, no
   timestamps, so re-recording unchanged plans gives no diff) and `native-timings.json`
   (minimum of the two runs; never compared).

### Costs against native reports

The cross-check above does not look at `costs`: TaskJuggler computes amounts only when a report asks, by a
way that is slow for a large plan, and the bridge adds them up by itself (`serialize_costs.rb`). So
`record-costs.mjs` records what native reports say, once, and `tests/engine/costs.native.test.ts` compares
the engine with that in CI, without Ruby. From the repository root, with the setup above:

```
node engine/golden/record-costs.mjs
```

It takes the plans of `COST_PLANS` in `costs-plan.mjs` (`syn-31-costs-accounts`, and `syn-20-scale-1000` with
costs added by `withCosts`), adds the reports of `withReports` and `peopleCopy` at the end, runs
`TZ=UTC tj3 --silent plan.tjp` on each in a temporary folder, and copies the CSV files as they are to
`tests/fixtures/costs/<id>/`. About a minute. Run it again when one of the two plans or `costs-plan.mjs`
changes; the test says so, from the hashes in `plans.json`. Committed now: Ruby 3.4.1, 2026-12-24.

What the reports need, for whoever writes another one: `monthly` shows an account's balance unless the
column has `celltext 1 "<-query attribute='turnover'->"`, and the `cost` column of a person reads the
person's own `chargeset`, which plans normally do not have.

### Reports against native reports

The Reports view shows pages that TaskJuggler writes in the browser (`engine/bridge/reports.rb`, ADR-0031). They
have to be the pages native TaskJuggler writes. `record-reports.mjs` records native's, as hashes, and
`tests/engine/reports.native.test.ts` compares the engine's with them in CI, without Ruby. From the repository
root, with the setup above:

```
node engine/golden/record-reports.mjs
```

It takes the plans of `REPORT_PLANS` in `reports-plan.mjs`: every golden plan with reports of its own, and the
ready-made definitions (`src/lib/reports/ready.ts`) on six of them. Each plan runs once for its own reports and
once for the ready-made ones, with every report `selfcontained` as in the app. The hashes are in
`tests/fixtures/reports/native.json`; `reportHash` leaves out TaskJuggler's object numbers, the time of writing
and the folder. About half a minute. Run it again when one of the plans or a ready-made definition changes; the
test says so. When a report differs, `--keep <dir>` leaves native's pages to compare with. Committed now: Ruby
3.4.1, 2026-12-26, 187 reports.

### `now`

A plan's own `now` line always wins. When the plan has none, the manifest's `now` is used
as `options.now`, which stands in for the system clock that TaskJuggler reads for its
default (`TjTime.new.align(3600)`). It is set when the project is created, so `${now}` and
`${today}` macros see it. `options.now` must be ISO 8601 UTC with seconds, a real date and
time, and on a whole UTC hour (`2026-01-05T09:00:00Z`); anything else is rejected as an
invalid request, by the bridge and by the recorder's manifest check, rather than rounded.
The cross-check pins `Time.now` of the `tj3` process to the same instant, so both see the
same `now`.

### Text encoding

Workspace files are UTF-8 text on both sides, and both sides use the same rule
(`MainspringBridge.normalize_text` in `engine/bridge/request.rb`, shared code):

- invalid UTF-8 byte sequences become U+FFFD, one per maximal invalid subpart. This is what
  the browser's `TextDecoder` (and Node's `Buffer#toString`) produce, so the native recorder
  sees the text the browser would. Ruby's `String#scrub` was checked against `TextDecoder`
  on 22 invalid-sequence vectors and agreed on all of them;
- exactly one leading byte-order mark (U+FEFF) is removed by the bridge;
- CRLF and CR line ends become LF inside TaskJuggler itself, on both sides.

**Decoding rule for the JS side.** The worker (T6) and the parity harness (T11) must
decode file bytes with `new TextDecoder('utf-8', { ignoreBOM: true })`, which replaces
invalid sequences with U+FFFD and keeps a leading BOM, and leave BOM removal to the bridge.
The default `TextDecoder` drops the BOM itself, so a file starting with two BOMs would then
reach the bridge with one where the native recorder had two, and the outputs would differ.

So a golden describes what the browser engine gets after decoding, not what `tj3` does with
raw invalid bytes (it stops with `UTF-8 encoding error`). The upstream Tutorial is valid
UTF-8: its `©` on line 37 is the two bytes `C2 A9`. Plain `tj3` fails on it only when the
locale is not UTF-8 (for example `LANG` unset, so Ruby reads files as US-ASCII). The
recorder sets `LANG=C.UTF-8`, passes `-EUTF-8` to Ruby, and the bridge sets
`Encoding.default_external` to UTF-8, so the locale cannot change results.

### Fields worth knowing

- `column` is always `null`: TaskJuggler 3.8.4 records line numbers only (every
  `SourceFileInfo` has column 0). `line` 0 is also emitted as `null`.
- Messages carry their scenario: the bridge turns off TaskJuggler's `hideScenario`, which
  `tj3` leaves on. Paths in `file` and in message text are workspace-relative.
- `ProjectInfo.version` and `ProjectInfo.timezone` are `null` unless the plan writes them.
- After a parse error, `project` is filled if the project header was complete, and `tasks`,
  `resources` and `bookings` are empty.
- `milestone` is scenario-specific in TaskJuggler; `TaskResult.milestone` is its value in
  the first active scenario.
- Schema 5 (`docs/phases/phase-5.md`, "Engine result, schema v5"; sources and formulas cited in
  `engine/bridge/serialize_journal.rb` and `serialize_costs.rb`, meanings in `src/engine/protocol.ts`):
  - `journal`: the plan's `alertlevels`, its `journalentry` items in reading order, and the level of each
    task above the first one at the project's end. Absent without entries, and after a parse error.
  - `costs`: amounts per task, person and account, in total, up to `now` and (accounts) by month. Absent
    without a `balance`, and after a parse error. In a scenario that inherits a `charge`, the charge is
    on the dates of the scenario it was written for: TaskJuggler reads them there, and so do its reports.
- Schema 4 (`docs/phases/phase-5.md` 5.3, ADR-0023; sources cited in `engine/bridge/serialize.rb`,
  meanings in `src/engine/protocol.ts`):
  - Per task and scenario, `expectedComplete` and `gauge`, TaskJuggler's own calculation at `now`,
    not rounded; `null` and `unknown` where a date is missing. A group's `expectedComplete` averages
    its children, each with its recorded `complete` if it has one; a group's `gauge` is the worst of
    its children's.
  - Per task and scenario, `recorded`: what the `booking` lines say, by person, merged. With `sloppy`
    a line spans nights and leave; the slots it booked are in `bookings`.
  - `limits` per task and per resource, as TaskJuggler counts them: a task's own only, a person's
    after inheritance, the interval moved to the start of its day, week or month (so a bound can be
    negative).
  - `select`, `persistent` and `mandatory` per `allocate` item, and `ProjectInfo.trackingScenario`.
- Schema 3 (`docs/phases/phase-3.md` 6.1; sources cited in `engine/bridge/serialize.rb`):
  - `ProjectInfo.weekStartsMonday`, and `ProjectInfo.leaves`: the global leaves in parse order
    (`vacation` as `holiday`), bounds as written, `name` always null (TaskJuggler 3.8.4 keeps no
    leave names), and empty after a parse error.
  - Per resource and scenario, `workingTime` (free or booked slots, `getWorkSlots`) and `leaves`
    by type (leave slots in working hours, `getLeaveSlots`), merged into intervals; both empty
    for groups. `workingTime` is `null` when it equals `ProjectInfo.workingTime` exactly (T6
    review ruling), which every leaf of `syn-20-scale-1000` and `gantt-500` does; the cross-check
    reads null as the project's list. A leaf no task can use has no scoreboard: the bridge
    computes its lists from its working hours and leaves (`serialize.rb` `#unused_scan`), and
    `check-unused-scan.rb` (developer-only, native Ruby) compares that with the scoreboard
    TaskJuggler builds, slot by slot, for every plan of the manifest or the plans it is given.
  - Per task and scenario, `allocate`: each `allocate` item's candidates in the order written
    (the resource, then its alternatives), groups as written, after inheritance.
- Schema 2 (`docs/phases/phase-2.md` 6.1; where TaskJuggler keeps each value is cited in
  `engine/bridge/serialize.rb`):
  - `ProjectInfo.dailyWorkingHours` is the plan's `dailyworkinghours` (default 8), and
    `weeklyWorkingDays`, `monthlyWorkingDays` and `yearlyWorkingDays` are the day counts
    TaskJuggler's working-duration rule uses for the `w`, `m` and `y` units, computed as that
    rule computes them, Ruby's integer division included (`src/engine/protocol.ts` gives the
    conversion of each unit). `weeklyWorkingDays` is `null` only for `dailyworkinghours 0.0`.
  - `ProjectInfo.workingTime` is the project scoreboard after scheduling as merged
    `[start, end)` minute pairs: global working hours minus global leaves, in the plan's
    time zone. It is empty after a parse error, because TaskJuggler builds the scoreboard
    only when it schedules.
  - Per task and scenario, `direction` is `asap` or `alap` from TaskJuggler's `forward`
    flag after scheduling, and `complete` is the plan's value or `null`.
  - `depends` and `precedes` are TaskJuggler's lists after inheritance, in its order: the
    other task's full id, `onEnd`, `gapDurationMin` (calendar minutes) and `gapLengthMin`
    (working minutes). Entries TaskJuggler rejects are left out: an id that names no task,
    the task itself, its child or parent, and a task an earlier entry of the same list names
    (`TaskScenario#checkDependency`, `TaskScenario.rb:2318-2361`). TaskJuggler drops each of
    these as it resolves dependencies and stops at the first one, so when a run stops there
    the later tasks' entries were never checked; the bridge looks them up the same way and
    applies the same rules (`bridge-xref-stop`). In results that are not `ok` the lists may
    contain cycles: TaskJuggler's loop check runs only after every entry is resolved.

### Bridge fixtures

`plans/bridge/` holds small plans (manifest kind `bridge`) for the bridge's own paths, so the parity test covers
them in the browser too. Each header says what it targets and expects.

| id | Targets |
| --- | --- |
| bridge-header-only | Project header and no tasks: `no_tasks` error without a location, project info filled, `ok: false` |
| bridge-parse-failure | Syntax error after a complete header: project info filled, no tasks, `ok: false` |
| bridge-schedule-error | Scheduling error with tasks: partial schedule kept, error carries scenario `plan`, `ok: false` |
| bridge-scenario-warning | `maxend` warning only in the child scenario `delayed`, `ok: true` |
| bridge-include-subfolder | Nested includes, including `../shared.tji`; a warning from a nested file; workspace-relative paths |
| bridge-bom-invalid-utf8 | BOM plus invalid UTF-8 in a comment and a task name (raw bytes on disk) |
| bridge-now-option | No `now` line: `options.now` becomes `now`, seen by `${now}` and `${today}` |
| bridge-now-line | A `now` line wins over `options.now` |
| bridge-xref-stop | Scheduling stops at the first broken dependency (`task_depend_unknown`), before the later tasks are resolved: their self, parent, child and repeated entries are left out in both scenarios, `ok: false`; integer `dailyworkinghours` and `yearlyworkingdays` give integer unit day counts |

Unit tests for the recorder's pure helpers (`lib.mjs`, `cross-check-rows.mjs` for the
cross-check CSV and `cross-check-load.mjs` for the load report) are in
`tests/golden/record-lib.test.ts`, `tests/golden/cross-check-rows.test.ts` and
`tests/golden/cross-check-load.test.ts`, and run with `npm run test:unit`.

### Time-zone edge cases

`tz-edge-cases.json` is a shared table with two lists. `cases` are local times at offset
changes: zone, TaskJuggler date text (`2026-03-08-02:00`), the UTC instant native TaskJuggler
gives it, and a kind (`gap`, `overlap`, `before`, `after`, `plain`). It covers New York, Los Angeles, Santiago and Sao Paulo
(west of UTC; Santiago and Sao Paulo change at local midnight), Berlin, Sydney, Lord Howe
(30-minute change) and Kathmandu (1986 change to +05:45). Native Ruby's `Time.local` (on glibc,
Ruby 3.3 and 3.4 alike) resolves them so:

- a gap time (skipped by a forward change) is read with the offset in force before the change,
  so New York `2026-03-08-02:30` is 07:30Z, shown as 03:30 EDT;
- an overlap time (repeated by a backward change) is the later instant, so New York
  `2026-11-01-01:00` is 06:00Z (EST).

`resolutions` are the largest `timingresolution` TaskJuggler accepts after `timezone`
(`Project.maxScheduleGranularity`): 60, 30 or 15 minutes as the zone's offset on 2000-01-01
ends in :00, :30, or :15/:45. It reads that offset with `Time#getlocal`, so Australia/Lord_Howe,
in summer time (+11:00) on that date, gets 60 although its standard time is +10:30.

`engine/bridge/wasm/tj_wasm_tz.rb` implements both for ruby.wasm with Intl offsets (its header
lists every zone-reading `Time` method TaskJuggler uses and what the patch does with it; `%Z`
and `Time#zone` are the one known gap). The table is checked on both sides with
`tz-edges.mjs`:

| Command | What it checks |
| --- | --- |
| `node engine/golden/tz-edges.mjs --native` | Native TaskJuggler: `tz-edge-cases.rb` parses each date with `TjTime` and reads each cap from `Project.maxScheduleGranularity` after setting the zone, in one Ruby process (developer only, like the recorder; `record-native.mjs` also runs it before recording) |
| `node engine/golden/tz-edges.mjs` | The built wasm engine in Node: one generated plan per zone and change with one milestone per case, and one plan per cap that sets the next value above it, which must fail with `too_large_timing_res` (`run-wasm.mjs` runs it after the corpus) |

The table's unit tests (`tests/golden/tz-edges.test.ts`) also check every entry against the
rules above with Node's own Intl offsets, so CI covers the table without Ruby, and the TJP value
code (`src/lib/tjp/values`, `localToEpoch` and `checkTimingResolution`) is tested against all of
it.

For a far wider check of the patch, `ruby engine/golden/tz-patch-sweep.rb [from [to [zone...]]]`
(developer only; needs zdump, no gems) loads `tj_wasm_tz.rb` into native Ruby with glibc's
offsets standing in for Intl and compares `Time.local` with native around every change of every
tzdata zone, 1970 to 2037 by default. It exits 1 on any difference it cannot explain; with Ruby
3.3.6 and tzdata 2026e the only differences are 206 local times at changes off a quarter hour
(the patch's offset cache) and 4 in the three-hour Antarctica/Rothera overlap of 1976.
`syn-21-tz-dst-edges-newyork` and `syn-22-tz-kathmandu-resolution` are the full-plan
counterparts.

## Running the goldens in the browser engine from Node

`run-wasm.mjs` boots the built engine (`npm run build:engine` first) in Node and schedules the
manifest plans with it, one long-lived engine for the whole corpus, in manifest order:

```
node engine/golden/run-wasm.mjs [--only <id>]... [--repeat <n>] [--syntax] [--tokens] [--json <file>]
npm run golden:wasm
```

It uses the worker's own runtime (`src/engine/runtime.ts`, loaded through Node's type
stripping) with a file loader in place of `fetch`, so the manifest and hash checks, the WASI file
system, the bridge and the serializer are the ones the browser runs. Each plan's request holds
exactly the golden's `files`, decoded with `TextDecoder('utf-8', { ignoreBOM: true })`, and its
`options.now`. Results are compared as canonical JSON with `revision` and `timings` left out
(spec 6.3); it prints per-plan timings next to `native-timings.json` and exits 1 on any
difference. `--repeat` keeps the fastest of n runs; `--syntax` builds the syntax docs first, which
also shows they leave no state behind. Without `--only` it then checks the time-zone edge-case
table in the same engine (see "Time-zone edge cases"). Its exports (`bootNodeEngine`, `loadCorpus`,
`planRequest`, `compareWithGolden`) are for other Node tools. The gating parity test
(`npm run test:golden`, T11) runs in Chromium instead.

`--tokens` first runs the token oracle (below) over every file of the selected plans and checks
each stream with `checkTokenStream`; the goldens must still match afterwards, which shows the
oracle leaves no state behind.

## Token oracle (phase-1 T19)

`engine/bridge/tokens.rb` (with `token_scanner.rb`) runs TaskJuggler's own `ProjectFileScanner`
over one text and returns every token and trivia item with its offsets, so that the TypeScript
port of the scanner (`src/lib/tjp/grammar/tokens.ts`) can be checked against it
(`tests/grammar/scanner-diff.test.ts`). It is test-only and Node-only (spec 6.9):
`bootNodeEngine()` returns a `NodeEngine` (`src/engine/runtime.ts`) whose `tokens(text)` calls
`TJBridge.tokens`; the worker boots with `bootEngine`, whose `Engine` type has no `tokens`, and
the worker protocol has no message for it. The bridge requires `tokens.rb` on the first call, so
booting and scheduling do not load it. Types and `checkTokenStream` are in
`src/engine/token-oracle.ts`; the header of `tokens.rb` is the full reference.

The scanner runs unmodified: a subclass only observes its matches and replaces two hooks.
Around it, the oracle scans the text the way TaskJuggler scans a workspace file (invalid UTF-8
to U+FFFD, one leading BOM reported as a `bom` item and dropped as the bridge drops it, CRLF and
CR to LF with TaskJuggler's `forceUTF8Encoding`), expands no macro and reads no environment
variable, and reads dates in UTC (restoring the time zone afterwards).

```text
{ units: "utf16", tokens: Item[], scanError: null | { id, message, line, from, to } }
Item       { kind: "token" | "whitespace" | "comment" | "bom", from, to, text }
  token    + { type, value, line, macros: MacroRef[] }
MacroRef   { kind: "macro" | "env", from, to, name, optional, args }
```

- `from`/`to` are UTF-16 offsets (JavaScript string indices) in the text as given, `to`
  exclusive. The items tile the text from 0 to `scanError.from`, or to its end.
- `text` is what the scanner read: the slice with CRLF and CR as LF, and each macro call as `_`.
- `type`, `value` and `line` are TaskJuggler's: its token type, its value (unescaped string,
  number, TIME in seconds, DATE in epoch seconds) and the line its `SourceFileInfo` reports.
- `scanError` holds scanner errors only (`runaway_token`, `no_token_match`, `junk_after_cut`,
  `time_error`, ...). Parser errors such as "Unexpected token" never appear.

| Oracle `type` | Spec 5.1 token |
| --- | --- |
| `ID_WITH_COLON` | `ScenarioPrefix` (the colon is in `text`, not in `value`) |
| `ABSOLUTE_ID`, `ID` | `AbsoluteId`, `Identifier` (or a keyword) |
| `DATE`, `TIME`, `FLOAT`, `INTEGER` | `Date`, `Time`, `Float`, `Integer` |
| `STRING` | `String`; templated when `macros` is not empty |
| `MACRO` | `MacroBody` |
| `LITERAL` | punctuation (`<=`, `>=`, `!=` or one character) |
| any token with `macros` other than `STRING` | `MacroWord` (`EnvRef` when the call's kind is `env`) |

How the scanner's modes show up, which matters when comparing with `tokens.ts`:

- **Macro calls.** TaskJuggler splices a call's expansion after its glued prefix back into the
  line and scans on. The oracle splices in the prefix and one `_`, so `t${major}`,
  `${content}${major}` and `${?x}1d` each become one `ID` whose `macros` list the calls, and
  `"${a} ${b}"` stays one `STRING` (value `_ _`). Where the spec's `MacroWord` rule differs from
  what TaskJuggler would do with a word-like expansion, the streams differ: `${a}.b` is one
  `ABSOLUTE_ID` here, and `a-${b}` is `ID`, `LITERAL`, `ID`. TaskJuggler drops an undefined
  `${?x}` together with its prefix; the oracle never does, since it cannot know which macros
  are defined.
- **Comments.** `#` and `//` comments include their line break. A one-line `/* */` runs to the
  last `*/` on its line; a multi-line comment is one item ending at the last `*/` on its closing
  line.
- **Strings.** Quoted and cut-here strings are one `STRING` each, across lines. A cut-here
  string runs from `-8<-` to `->8-` (including the blanks before `->8-`), its value has the
  first line's indentation removed, and its `line` is the line after `-8<-`.
- **Whitespace and `MACRO`.** Whitespace runs are merged into one item. A `MACRO` ends after
  the line break that follows its `]`.
- **Lines.** A token right after a multi-line comment's `*/`, with no whitespace between, gets
  the comment's first line, because TaskJuggler moves its token start only past whitespace and
  one-line comments.

Checks:

| Command | What it does |
| --- | --- |
| `npx vitest run tests/engine/token-oracle-smoke.test.ts` | Smoke test in Node wasm on 14 fixtures: offsets slice back to each item's text, plus macro, CRLF, BOM, UTF-16 and error cases. Part of `npm run test:unit`; skipped when `public/engine` is not built, so it does not run in CI's `check` job (the Phase 1 `fidelity` job, which builds the engine, will run it) |
| `node engine/golden/check-tokens.mjs [<path>]...` | Developer-only (needs native Ruby): native Ruby and the built engine must give identical results on every `.tjp`/`.tji` under `tests/fixtures/tjp`, `engine/golden/plans`, the manifest's files and TaskJuggler's `test/TestSuite/Syntax/{Correct,Errors}`, each result must pass `checkTokenStream`, and scanner errors must match the files' `# MARK: error` lines |
| `node engine/golden/run-wasm.mjs --tokens` | The oracle over every golden plan file before the goldens run |

Last native check: 247 files, 67,551 items, all identical between native Ruby 3.3.6 and
ruby.wasm 3.4.1, all consistent; the 8 scanner errors in `Syntax/Errors` have the id and line
of their `MARK`, and the other 86 marked files have no scanner error.
