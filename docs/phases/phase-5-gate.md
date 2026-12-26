# Phase 5 gate evidence

One gate at the end of the phase; each release goes live by itself. Each release adds its evidence here.

| Release | Now |
| --- | --- |
| 1. Board and My work | Live since 2026-12-22 (`5379d35`; the columns and dragging on a phone `76ef802`, CI green: 42 passed, 1 skipped); evidence below |
| 2. Issues | Live since 2026-12-22 (`f248835`, CI green: 42 passed, 1 skipped); evidence below. Using it live needs the user's GitHub sign-in setup, or a token with the Issues permission |
| 3. Add to plan | Live since 2026-12-22 (`cf7beb6`, CI green: 42 passed, 1 skipped); evidence below |
| 4. Tracking | Live since 2026-12-22 (CI green); evidence below |
| 4d. Desktop layout | Live: step 1 since 2026-12-22 (`55babab`), step 2 since 2026-12-23 (`5f07cf8`, CI green: 42 passed, 1 skipped); evidence below |
| 4a. Ask for updates | Live since 2026-12-23 (`4debdd4`, CI green: 44 passed, 1 skipped); evidence below |
| 5. Scenarios and baseline | Live since 2026-12-23 (`a61ef15`, CI green: 44 passed, 1 skipped); evidence below |
| 5b. Named baselines and what-if | Live since 2026-12-23 (`25a3f85`, CI green: 44 passed, 1 skipped); evidence below |
| 5c. Desktop sizes, People and Workload | Live since 2026-12-23: step 1 (`dc4b837`) and step 2 (`4c6e074`), CI green each time: 44 passed, 1 skipped; evidence below |
| 6. Depth | Live since 2026-12-23 (`3602ac5`, CI green: 44 passed, 1 skipped); evidence below |
| 7. Import from Microsoft Project | Live since 2026-12-23 (`1a73772`, CI green: 44 passed, 1 skipped); evidence below |
| 8. OneDrive and Dropbox | The trial page and the interface are live; the rest waits for the app registrations and the trial's results (ADR-0028) |
| 9. Status notes | Live since 2026-12-24 (`f56277d`, CI green); evidence below |
| 10. Freeze | Live since 2026-12-24 (`0eff733`, CI green); evidence below |
| 11. Costs | Live since 2026-12-24 (`12ca78d`, CI green: 44 passed, 1 skipped); evidence below. Tried on the live site: a plan opened from a file, costs turned on, the view opened, 18 days at €400 give €7,200 |
| 12. Reports, calendar and print | Live since 2026-12-26 (`1e28e14`, CI green: 44 passed, 1 skipped); evidence below. Open: printing from a real iPhone and from the installed app, and the calendar file in the three calendars |

## Release 1: Board and My work (ADR-0022)

| Done when | Evidence |
| --- | --- |
| 1. Each leaf task is in exactly one column | `src/lib/work/items.test.ts`, on every golden plan |
| 2. A move writes one `complete`, and one Undo reverts it | `work-view.spec.ts` compares the text before, after and after Undo; `moves.engine.test.ts` does it for every move of two plans |
| 3. No date changes when a card moves | `moves.engine.test.ts`: TaskJuggler's result is the same but for that value (dates, bookings, messages) |
| 4. My work lists the tasks a person is booked on, each in its group | `items.test.ts` compares the people with the engine's bookings on every golden plan; `mine.test.ts` has the groups |
| 5. Keyboard, no drag needed, three devices, axe clean | `work-view.spec.ts` on desktop, Pixel 7 and iPhone 14, in light and dark mode |

An independent review found eight problems, all fixed. The ones that mattered: "Open details" could open another task,
"Done" right after a press of "+" could be lost, and a card kept its new column after an Undo while the plan did not
schedule. Tests: `work-state.svelte.test.ts`, over the real dispatcher.

Differences from the spec: `WorkGroups`, `WorkSlot` and `Avatar` replace `MyWork.svelte` and `Board.svelte`, since both parts
draw the same rows; My work leaves out a group with nothing in it; the Issues part comes with release 2.

After it went live the user said the phone board did not look like a kanban board: it was one list with headings. It now has
columns of cards on every screen, swiped on a phone (ADR-0022 #7).

Pictures: `screenshots/phase-5/work-*`. Sizes: the Work view is a lazy chunk with its own limit, and the whole app's guard
rose from 810,000 to 820,000 bytes (section 15, decision 10).

## Release 2: Issues (ADR-0021)

| Done when | Evidence |
| --- | --- |
| 1. List, create, assign and close; pull requests never show | `issues.spec.ts` "the list", against the fake GitHub |
| 2. No issue request before the person opens Issues | The same test opens Work and My work first and finds none |
| 3. Offline, the last list with its time; what needs a connection says so | `issues.spec.ts` "offline"; the kept copy: `src/lib/issues/cache.test.ts` |
| 4. Without the permission it says what to do, and the plan works | `issues.spec.ts` "without the permission", which also changes the plan and commits it |
| 5. A person GitHub does not assign is said | `issues.spec.ts` "a person GitHub does not assign" |
| 6. A move opens or closes the issue, sets the label, and changes no other label | `issues.spec.ts` "the board"; `github-moves.test.ts` for every move, repeated and half-failed |

`issues.spec.ts` runs on the desktop, Pixel 7 and iPhone 14, with axe on every state. `issues-state.svelte.test.ts` has the
order of changes and answers: a refused change goes back, two changes of one issue go one after the other, a list asked
before a change is not used, and a new issue is never sent twice.

An independent review found twelve problems, most of them reproduced; all are fixed. The ones that mattered: keys in Issues
also reached the plan's list behind it; a list still loading at sign-out was kept again; a change whose answer was lost was
shown as not made; assigning one person took off people others had assigned meanwhile, so people are now put on and taken
off one at a time, as labels are; and typed text was lost to a refusal (`issues-state.svelte.test.ts`,
`issues-view.svelte.test.ts`, `github-moves.test.ts`).

The iPhone run (WebKit) found a fault that was in release 1 too: cards of the board that were on the screen could stay empty
and not take a press (`content-visibility`). A long group is now drawn a few rows a frame instead. On `gantt-500` at 4x CPU the switch to the board
went from about 215 ms blocked to between 0 and 54 ms once warm (the first one 192 ms).

Issues and tasks share the card, the columns and the drag (`WorkCard`, `WorkGroups`, `CardDrag`). Pictures:
`screenshots/phase-5/issues-*`. Sizes: Issues is a lazy chunk with its own limit, and the whole app's guard rose from 820,000 to
835,000 bytes (decision 10).

## Release 3: Add to plan

| Done when | Evidence |
| --- | --- |
| 1. One edit and one Undo, native `tj3` accepts the text, no new errors | `issue-plan.spec.ts` compares the text before and after Undo, and the plan schedules; `custom-attr.engine.test.ts`; native 3.8.4 on 11 header forms |
| 2. An issue in the plan shows "In plan" and opens its task; it cannot be added twice | `issue-plan.spec.ts` "an issue becomes a task"; `issues-view.svelte.test.ts` |
| 3. A run of a plan with a link costs at most 10 % more | 100 tasks: 0.8 to 3 % more, against 37 to 52 % before (T9); `parser-tables.engine.test.ts` keeps it |

`issue-plan.spec.ts` runs on the desktop, Pixel 7 and iPhone 14, with axe on every state and once without a connection.

Differences from the spec: the form opens in place under the issue, not in a sheet; "Not before" starts a task no earlier than
the status date in a project under way; a task already in the plan can be linked to an issue in its details.

An independent review of the screens found ten problems and could not get a task added twice or lost; all are fixed. The ones that
mattered: a task named after an issue such as "Fix #12 on phones" put words into the commit message that close issue 12
(what the app writes about a name now has a zero-width space there); a group's own people were on the task without the form
saying so; an open form kept a group that had been deleted, and was lost when the issue moved.

An independent review of the edits, with native TaskJuggler on about 500 random plans, 672 strings and 160 report values, found no
wrong value and every Undo exact. It found two faults to fix first, both fixed with tests: an `Issue` field declared in a library
file that the header includes through a macro was declared twice, and the first linked task was refused in a plan that is only a
header. Left for later: malformed rich text in a note or a custom field (before T18), and a label that a macro adds.

**The parser tables (T9).** An `extend` block no longer makes TaskJuggler build its tables again. An independent review ran 290
plans against unpatched TaskJuggler and found no difference in the tables, results or messages. It found one fault, now fixed:
every run of a plan with an `extend` block left 390 KB of memory behind. A test now measures that, and another runs every
golden plan between plans with custom attributes.

Pictures: `screenshots/phase-5/plan-*`. Sizes: the form is in the lazy Issues chunk (16,561 bytes); the whole app's guard rose
from 835,000 to 850,000 bytes (843,538 measured). First loads: 352,793 and 465,945 bytes, under their limits.

## Release 4: Tracking (ADR-0023)

| Done when | Evidence |
| --- | --- |
| 1. Expected progress and gauge equal native output on every golden plan | `npm run test:golden` on schema v4, all plans |
| 2. Two days of work are one `booking` line, the engine books those days and plans the rest after the status date | `tracking.spec.ts` "two days of work", which reads the engine's bookings; `bookings.engine.test.ts` |
| 3. A booking TaskJuggler would refuse is refused before it is written, with a sentence | `bookings.test.ts` and `bookings.engine.test.ts` for each reason; `record.test.ts` for the form's; "two days of work" tries a weekend first |

`tracking.spec.ts` runs on the desktop, Pixel 7 and iPhone 14, with axe on the date card, the opened task, the form and the
lane's details. Work is recorded in an opened task of the Work view and in a person's lane; both use one form, which proposes
the days not recorded yet, lists what is recorded and removes it. Recorded and expected progress show together in the Work
view, the Gantt and the task's details, only where they are 5 points or more apart. On a lane a dark line at a bar's foot marks the
recorded part.

Found on the way and fixed: opened straight on Resources, a task's details beside the lanes waited for a Gantt that was not
there; and recording work, which can move a task from Late to Now, closed the form.

An independent review of the screens found eleven problems, five of them reproduced; all are fixed. The ones that mattered: days typed
in one person's lane were recorded for another when that person was selected with the form open; with a `trackingscenario` a
macro writes, work went to the wrong scenario without a word (TaskJuggler's own answer counts now); the form proposed a weekend it then refused, and
days beyond the end of a finished task; and times typed on the day the clock changes were an hour off
(`record.test.ts`, `lines.test.ts`, `tracking.spec.ts`). Where work is recorded in another scenario than the one the views show, the
form says so, as the views get their choice of scenario in release 5.

Sizes: the form with the booking edits is a lazy chunk (7,485 bytes). First loads: 354,510 and 467,660 bytes, under their
limits. The whole app's guard rose from 850,000 to 865,000 (856,211 measured, decision 10) and the People views' from 100,000 to
104,000 (102,208).

## Release 4d: The desktop layout (ADR-0025)

Step 1 (T26): the bar on the left, the top bar, the panel with a selection, the Gantt's table, the shortcuts.

| Done when | Evidence |
| --- | --- |
| 1. At 1440 x 900 the chart has at least 850 px and the plan of five people shows whole | `desktop-layout.spec.ts` measures both (448 px before) |
| 2. Every control is still there, none with more presses | The list below |
| 3. Each view has a visible name, no text is cut at 1024, 1280, 1440, 1920, light and dark | `desktop-layout.spec.ts`, `people-shell.spec.ts` "the bar on the left", `gantt-toolbar-fit.spec.ts` and `people-toolbar-fit.spec.ts` (600 to 1920 px, Visual and Split, an older schedule on screen) |
| 4. The phone's screens are unchanged | The phone projects of every spec; `screenshots/phase-5/desktop-phone-unchanged-light.png` |
| 5. The shortcuts reach every view, Health, Settings and the filter, and none fires while typing | `desktop-layout.spec.ts`; `keys.test.ts` |

Where every control of the shell was, and where it is:

| Control | Before | Now |
| --- | --- | --- |
| Gantt, Work, Workload, Resources, Calendar | Icons, or a menu when narrow, in each view's row of tools | By name in the bar on the left; Resources is called People |
| Outline | Button in the top bar | By name in the bar on the left |
| Plan health and its count | Button in the top bar, tab in the panel | By name in the bar on the left; the tab stays while something is selected |
| Theme | Icon in the top bar | By name in the bar on the left |
| Project settings | Icon in the top bar | "Settings" in the bar on the left (step 2: one panel, below) |
| Finish date and its change | Footer | Date in the top bar, the change and the time in its card |
| State of the schedule | Footer | Shape beside the date; words in its card |
| Problem counts, which go to the next problem | Footer | Before the date in the top bar, while there are problems |
| Messages without a place in the text | Footer, then a list | The finish date, then the list in its card |
| Try again after a failure | Footer | Before the date in the top bar |
| New version, Reload | Footer | Before the date in the top bar |
| Engine's version and timings, updates, app settings, Install | Footer's engine button, then its card | The finish date, then the same card |
| Details panel | Always there, or a rail to open it | Opens with a selection; `D` or its cross closes it, `D` or the next selection opens it |
| Keyboard shortcuts | The Gantt's "…" menu, the task list's keys only | The same item, `?` and Settings, for the whole app |
| Text, Split, Visual, undo, redo, the plan's menu, where it is saved | Top bar | The same places |

An independent review found nine faults, most of them reproduced; all are fixed, each with a test where one could be written. The
ones that mattered: `D` twice opened the details with the focus in the name, so the next `D` was typed into it and renamed the
task (the focus now stays where it was); a cell of the Workload made the panel open later from the text; `N` added a task
while a link was being made; and after a failure the top bar showed the old finish date where the footer had said that the
scheduler failed. The full run in CI found one more: Settings ran past the foot of a low window.

Pictures: `screenshots/phase-5/desktop-*` (the `desktop-mock-*` are the drafts the user agreed to).

Sizes: first loads 355,482 and 468,635 bytes, under their limits; the whole app 860,276 of 865,000.

Step 2 (T27): Settings, the details, People as one table, one row of tools.

| Done when | Evidence |
| --- | --- |
| 1. The chart has at least 850 px and the plan of five people shows whole | `desktop-layout.spec.ts`, as in step 1 |
| 2. Every control is still there, none with more presses | The list below; `project-settings.spec.ts`, `settings.spec.ts`, `resources.spec.ts` |
| 3. Each setting has a visible name, no text is cut | `project-settings.spec.ts` "has every setting"; `gantt-toolbar-fit.spec.ts` |
| 4. The phone's screens are unchanged | The phone projects of every spec; `gantt-toolbar-fit.spec.ts` measures the height of its row of tools |
| 5. The shortcuts reach Settings and the filter | `desktop-layout.spec.ts` |

Pictures (light and dark, `screenshots/phase-5/`): `desk2-gantt`, `desk2-task`, `desk2-people`, `desk2-settings`, `desk2-phone-gantt`,
`desk2-phone-task`.

One review before the merge found four things to fix, all fixed with their checks: tools pushed off the edge of the People and Workload
rows, a panel docked with too little chart beside it (the chart now keeps 540 px: at 1024 px the details still dock), a list a read-only
tab could not open, and a focus lost when a task's name cannot be edited.

The full run in CI found two more, both fixed: in Split on a small window the open details covered the critical path, zoom and Today;
and the picker of a dependency was squeezed into the second column, its rows over each other with long names.

The step takes 3,000 bytes off a Text-first load (466,938 bytes gzip; the cap stays 470,000): a link's details and the copy of the
details' fields load with the details. The whole app is 872,624 bytes (guard 885,000).

Where every control was, and where it is:

| Control | Before | Now |
| --- | --- | --- |
| Project name, start and end, status date, time zone, time format, currency, working hours, hours in a day, first day of the week | One wide card with every field open | Settings, "This plan": a row for each, with its value |
| Plan checks (which ones, long gap, long task) | Plan health, its settings button | The same, and Settings, "Plan checks" |
| Theme | Bar on the left | The same, and Settings, "Appearance" |
| What moving a task writes | The project card | Settings, "In this browser" |
| Text size, GitHub accounts, keyboard shortcuts, offline, storage, install, updates, folder plans | Settings…, a sheet from the finish date's card or the plan's place | Settings, "In this browser"; both Settings… items open it there |
| Scheduler's timings and versions | The finish date's card | The same, and Settings, "TaskJuggler" |
| A task's name, dates, size, people, progress, dependencies | Rows among all the others | First, open, the name as the heading |
| A task's other settings (dates it is tied to, priority, milestone, note, responsible, flags, issue, successors, source) | Open rows below | Named sections that open in place: Why here, Successors, Scheduling, More, Text |
| A person's hours, leave, bookings, contact, managers | Open rows | The same kind of sections |
| The people table and the lanes | Two views side by side, each with the names | One table: the names once, the lanes on the same rows |
| Add person, Add group | A row of tools over the table | First in the view's one row of tools |
| The other columns of the people table | Always there | Drag the divider to the right |
| Legend of the lanes and the heatmap | Only in a bar 1,700 px wide | Beside the tools where all of it fits, else the Legend button |
| Assign, Filter | Right of the critical path | After Add task, with their names in a wide chart |
| Critical path, zoom, Today | Left, after Add task | Right, before the "…" menu |

A section or a row of Settings that someone opens stays open for the next task and the next visit, so a setting used often is not a
press further away than it was. The Work and the Calendar bars keep their order: their first controls (List or Board, the month) name what
the view shows and are its heading.

## Release 4a: Ask for updates (ADR-0024)

| Done when | Evidence |
| --- | --- |
| 1. A link holds one person's tasks, nothing about others, and is under 2,000 characters on every golden plan | `ask.test.ts` on the golden plans; `codec.test.ts` |
| 2. The page makes no request with the link's data, loads no engine, and works offline once open | `update-page.spec.ts` "answers in one press and in full", which goes offline and lists every request |
| 3. An accepted reply is one edit and one Undo, also over several files, and changes only tasks that were sent and are ticked | `ask-updates.spec.ts` "goes from the link over the page to the plan"; `review.engine.test.ts` on a plan of three files, with TaskJuggler; `batch.test.ts` |
| 4. A reply taken in before, an older round and a task whose progress changed since are marked and start unticked | `ask-updates.spec.ts` (the same reply twice); `round.test.ts`; `review.engine.test.ts` |
| 5. A link that is cut, changed or made up never changes the plan and says what is wrong | `codec.test.ts` (every byte changed, cut anywhere, random text); `ask-updates.spec.ts` "says what is wrong" |

Both specs run on the desktop, Pixel 7 and iPhone 14, with axe on every state. Pictures: `screenshots/phase-5/ask-*` and `update-*`.

Sizes: first loads 355,356 and 468,592 bytes, under their limits (400 bytes for the way in); the page people answer on is its own 31 KB;
the whole app's guard rose from 885,000 to 905,000 (897,435 measured, decision 10). Two more iPhone jobs in CI keep each near 8 minutes.

**The independent review** (engine, state and app reproductions) found 14 points; 13 are fixed, each main one with a test
against TaskJuggler or the real state: a new effort now counts what was booked, so leave, limits and overtime come out
right, and records are read from the scenario they are kept in; a size too fine for months or years is written in days; a
finish never moves the start of a task planned backwards; a note cannot leave its `<nowiki>`; a round's number belongs to
one plan and one status date; nothing is written to a plan that changed since the review; a reply link opened by itself
finds its plan; days after the status date say why they are left out; whoever is ahead is not offered "As planned". Left
as it is: two notes for copies of one included file, both ticked by hand, keep only the second (each says the text is
shared).

## Release 5: Scenarios and baseline (ADR-0023)

| Done when | Evidence |
| --- | --- |
| 1. The compare list has every task whose start or end differs between two scenarios, and no other | `scenarios.spec.ts` "keeps its dates" compares the list with the engine's result; `src/lib/schedule/scenarios.test.ts` |
| 2. An edit made while Actual is shown leaves every date of the baseline as it was | `scenarios.spec.ts` compares every date of the baseline; `scenarios.engine.test.ts` does it for each kind of edit and for random ones, with TaskJuggler. Links, people and the tree have no scenario in TaskJuggler: they change both, and the toast says "(also in baseline)" |
| 3. A plan with one scenario looks as it does today: no switcher | `scenarios.spec.ts`, before the baseline is set and after Undo |

`scenarios.spec.ts` runs on the desktop, Pixel 7 and iPhone 14, with axe on the settings row, the switcher and the list. Pictures:
`screenshots/phase-5/scenario-*`.

**What a second scenario costs** (section 11; the wasm engine in Node, median of five runs, one run for the largest):

| Tasks | One scenario | With a baseline | Times |
| --- | --- | --- | --- |
| 13 | 0.21 s | 0.24 s | 1.2 |
| 200 | 1.7 s | 2.5 s | 1.45 |
| 500 | 3.3 s | 5.1 s | 1.56 |
| 1,225 | 7.3 s | 11.8 s | 1.61 |

A plan without a baseline costs what it did.

**The independent review** (the wasm engine and native 3.8.4) set a baseline below every scenario of every golden plan up to 260
tasks: no date of an existing scenario changed, and the new one started with its parent's dates. It found five things to fix
first, all fixed with tests: an edit made before the first schedule with Actual went to the baseline
(`scenarios-target.test.ts`); recorded work that a macro writes was not in Actual, without a word, and a `trackingscenario` that a
macro names gave an error (both are refused now, `scenarios.test.ts`); recording work that the baseline has too did not say so;
and an answer to Ask for updates was compared with the baseline but written for Actual, so it could disappear
(`review.engine.test.ts`). Of the smaller ones, fixed too: an end on a task that depends on another's start, a group's priority and
a milestone in one scenario. Left: a file included twice that holds recorded work cannot have a baseline (refused, as text two
places share), and a scenario's size written by hand before the plan's is shown though TaskJuggler drops it with a warning.

Also fixed: a test of "Move to file" that failed now and then. It took a task read later in its new file for one read in the same
order; TaskJuggler plans two equally critical tasks in reading order, so their dates may differ.

Sizes: the whole app's guard rose from 905,000 to 915,000 (910,804 measured, decision 10). First loads: 363,219 and 476,463
bytes; the user raised their limits from 360,000 to 365,000 and from 470,000 to 480,000 (2026-12-23), as the edits per scenario
are part of every edit.

The full run in CI found two more, both fixed: an empty Variance sheet was always on the page of a phone, and the scenario's
button cut long plan names there; it now stands over its finish date.

## Release 5b: Named baselines and what-if (ADR-0026)

| Done when | Evidence |
| --- | --- |
| 1. Every date of a baseline is as it was after any edit; setting one starts no run | `scenarios.spec.ts` "has a name and keeps its dates while the plan changes"; the fidelity suite's `baseline` family; `schedule-runner.test.ts` (no engine run for a change the scheduler does not see) |
| 2. The Variance has every task whose dates differ, those added and removed since, and no other | `src/lib/schedule/scenarios.test.ts`; `scenarios.spec.ts` "lists a deleted task as removed" |
| 3. A moved or renamed task is still found in every baseline; one Undo takes back both | `src/lib/tjp/edit/baselines.test.ts` |
| 4. A baseline comes along through a reload, a folder, a commit and a pull, and an export | `scenarios.spec.ts` (reload); it is one of the plan's files, so the folder, sync and zip tests cover it; `commit-message.test.ts`, `export.spec.ts` |
| 5. A new scenario starts with the dates of the one it is made from; deleting it leaves the text as before | `scenarios-manage.{test,property.test,engine.test}.ts`; native `tj3` read 89 golden plans after a deletion as it did before |
| 6. A plan with neither looks as it did; a release-5 plan with "Actual" works as it did | `scenarios.spec.ts`, `scenarios.test.ts` |

`scenarios.spec.ts` runs on the desktop, Pixel 7 and iPhone 14, with axe on the lists, the card and the Variance. Pictures:
`screenshots/phase-5/baselines-*`.

Sizes: the whole app's guard rose from 915,000 to 930,000 (922,810 measured, decision 10). First loads: 363,650 and 476,960 bytes,
within their limits: the edits and the card load when they are first opened.

**Two independent reviews** (native 3.8.4 and the wasm engine). Deleting a scenario: 108 of 120 random plans kept every other
scenario's dates and the rest were refused. Found and fixed, with tests: a macro called after a value of the scenario could hold one that
the value had stopped, so deleting it moved the plan's own dates (refused now); a report that lists the scenario twice stopped the edit.
Baselines: two people's first baselines were two versions of one file, and only one could be kept (both can now, and their ids
differ); a task moved to the id of a deleted one took that one's dates; a baselines file that a plan includes through a macro was not
sent to the scheduler; the newest baseline was the last in the file, not the latest set; the commit message named the plan's own scenario
as added; and "Set baseline" on a plan with errors gave the wrong reason. The ADR now says what a merge and an earlier version do.
Left: a baseline set within two seconds of an edit's schedule keeps that schedule out of the cache, so the next open schedules again.

## Release 5c: Desktop sizes, and the details of People and Workload

| Done when | Evidence |
| --- | --- |
| 1. No dialog on a desktop is larger than its content needs, and none lost a control | `desktop-layout.spec.ts`, and the tests of each dialog |
| 2. The phone's sheets are unchanged by step 1 | Their own tests, on Pixel 7 and iPhone 14 |
| 3. Step 2 is as the approved mock-up (`evidence/people-workload-mock-up.html`), with every action of before | `workload.spec.ts`, `workload-edits.spec.ts`, `rebalance.spec.ts`, `resources.spec.ts`, `lanes.spec.ts` on three devices; `desktop-layout.spec.ts` for the shared panel |

Also in step 1: switching or pulling a branch with changes that are not committed says so first.

Pictures, phone and desktop: `screenshots/phase-5/details-cell-*`, `details-team-*`, `details-person-*`.

Sizes: first loads 364,554 and 477,864 bytes, within their limits (365,000 and 480,000). The lazy People and Workload chunks
are 115,289 (guard 116,000) and the whole app 931,284 (guard 935,000).

**An independent review** ran the app and found eleven problems, all fixed. The ones that mattered: with a cell open, any
new schedule put the cell back over Settings or Health and lost the focus; on a phone, a cell pressed under an open card could
scroll out of view; and "This week", the strip and the next leave were wrong for a plan that starts after the status date or ended
before it. The lost focus after moving a task from its cell came up while checking the fixes, and is fixed too.

Left out on purpose, as the mock-up has them out: the effective hours of each task (the cell's sum stays), and the sentence that waiting
hours are approximate. Left: a group's cell lists its tasks without saying that they are moved from a person's own cell.

## Release 6: Depth

| Done when | Evidence |
| --- | --- |
| 1. Each control writes a minimal patch that native `tj3` accepts | `src/lib/tjp/edit/depth.engine.test.ts` and the other `*.engine.test.ts` there: the bytes, and the schedule in the app's engine; `depth.spec.ts` changes each control in the app on desktop, Pixel 7 and iPhone 14, and one Undo gives the bytes back |
| 2. Each has a fidelity family | `tests/fidelity/families`, and the property tests beside the edits |
| 3. Each has a golden plan that matches native output | `syn-28` (custom fields, placeholder flags, link types); limits, shifts and alternatives were in the corpus already |

Pictures, phone and desktop: `screenshots/phase-5/depth-*`.

Sizes: first loads 364,392 and 477,745 bytes, within their limits (365,000 and 480,000). The controls are one lazy chunk. The lazy
People and Workload chunks are 143,654 (guard 146,000) and the whole app 958,278 (guard 960,000).

**An independent review** ran the app and TaskJuggler and found nine problems, all fixed. The ones that mattered: changing a link to or
from finish to finish froze the page until a reload; the Workload showed free hours in a week when a month's limit was used up
already; "Replace with" offered people that TaskJuggler does not know yet at that place, and dropped the limit a task has for the
person it replaced; and the keyboard's place was lost when a control took itself away.

Left: tasks that someone is on only through an allocated group are not swapped or counted; no edit renames or deletes a declared shift;
a new shift and putting someone on it are two undo steps; custom fields that differ by scenario are read only.

## Release 7: Import from Microsoft Project (ADR-0027)

| Done when | Evidence |
| --- | --- |
| 1. Each imported file is accepted, and all of it is in the plan or in the report | `cases.engine.test.ts` and `convert.engine.test.ts` in the app's engine; `notes.test.ts` and `convert.property.test.ts`: every link, person and assignment of each fixture and of random files. Native `tj3` accepted 395 of 395 random projects, 500 of 500 with nested summary tasks, and all 102 real files of other projects' tests that hold a plan |
| 2. The report lists every task whose dates differ, and no other | `compare.test.ts`, `import-project.spec.ts`. In the real files 2,455 of 2,529 tasks have Project's dates |
| 3. One clear message for a file that is no plan; the open plan untouched | `import-project.spec.ts` on desktop, Pixel 7 and iPhone 14 |
| 4. 2,000 tasks without blocking the page; in no first load | The file is read in a worker, in about 0.3 s; `scripts/js-sizes.mjs` |

Pictures, phone and desktop: `screenshots/phase-5/import-*`.

Sizes: the report 6,756 bytes and the worker 21,723 (guards 7,400 and 23,000); the whole app 987,321 (guard 990,000); first loads 364,575 and
477,935, within their limits.

**Two independent reviews.** The converter's found eleven problems and, in a second look, one more, all fixed: the ones that mattered were a plan that TaskJuggler refused, finish
to finish links that moved tasks which were right before, date changes on weekends that were not listed, and a damaged file that could
keep the worker busy for minutes. The screen's found fifteen: a plan too large to open is now refused before the report, Cancel after
"Open plan" now cancels, "Open files…" now offers Project's files too, and the report no longer claims that everything was taken over.

Left: a person with a 7 h 36 min day in a plan of 8-hour days ends some minutes later than in the file (the report says so); after "Open plan" the plan is scheduled a second time, although the report has scheduled it already; two Project files at once are
not taken.

## Release 9: Status notes (ADR-0029)

| Done when | Evidence |
| --- | --- |
| 1. "Status" adds a note, the newest first; each can be changed and removed | `status.spec.ts` on desktop, Pixel 7 and iPhone 14, each step with its Undo; `StatusBody.svelte.test.ts`; `status-notes.test.ts` for the bytes |
| 2. A mark on the Gantt, the Plan tab, the board and My work, with native's level | `status.spec.ts` and `status-levels.spec.ts` (a plan with levels of its own); golden plan `syn-29` holds native `tj3`'s level of every task, and `notes.test.ts` checks the marks' words against it |
| 3. An accepted update writes its note; the same reply again writes nothing | `ask-updates.spec.ts` and the tests beside `src/lib/updates` |
| 4. Two people's notes are both there after a merge | `merge/notes.test.ts` and `notes.property.test.ts`: random notes and forms of a task, the same both ways round |
| 5. No date changes; a plan without notes looks as before | `status-notes.engine.test.ts` adds notes to the golden plans; `status.spec.ts` |

Pictures, phone and desktop: `screenshots/phase-5/status-*`.

Sizes: first loads 363,947 (with the marks: the measured plan has status notes) and 474,765 bytes, within their limits (365,000 and
480,000). The edits of leaves and working hours and "Move to file…" left the first load for it, about 4,500 bytes; they load with the
views that offer them. The form and the list are 5,025 (guard 5,600), the People views 153,160 (guard 158,000), the whole app 1,014,415
(guard 1,015,000).

**Two independent reviews.** The edits' led to the rule that no edit moves a task above the person its note names. The screens' found four
faults, all fixed with a test each: a changed note could be saved over another note of the same hour that had just arrived; the words
of a changed note were lost when an older one was removed meanwhile; a second press on Add wrote a second note; and a group showed its
own older level instead of its subtask's while the plan was being scheduled. Words that are not sent now also stay when another task is selected or the sheet is closed.

Left: after "Open" of a subtask, as after any dependency, the keyboard's place is at the start of the page; on a phone's Gantt the
mark touches a name of two lines.

## Release 10: Freeze (ADR-0029)

| Done when | Evidence |
| --- | --- |
| 1. "Freeze" beside the status date, today unless changed, never later | `freeze.spec.ts` on desktop, Pixel 7 and iPhone 14; `freeze-flow.svelte.test.ts`; `freeze-plan.engine.test.ts` for today in the plan's zone |
| 2. Changes to the past move nothing before the date | `freeze.property.test.ts`: any plan, frozen, "holds, stays as it is after changes, can be cleared and moved, and has a way out"; `freeze.spec.ts` puts a leave into the past in the app |
| 3. The bookings equal native `tj3 --freeze` | `freeze.engine.test.ts` against native's own files in `tests/fixtures/freeze/`; the review of the edits compared 207 freezes with native TaskJuggler |
| 4. Tasks behind, with "Work left" | `freeze-plan.engine.test.ts`: "Work left" in the same edit, and none where a later task has begun; `freeze.spec.ts` |
| 5. Tried first; the tasks that would move are named; one Undo | `freeze.spec.ts`: shows what moves, and Undo gives the text back byte for byte; `freeze-flow.svelte.test.ts`: writes nothing before the yes, nor when the trial stops |
| 6. A way out of a frozen plan's errors | `freeze-way.test.ts` and `freeze-out.test.ts`, on the engine; `freeze.spec.ts` |
| 7. Record work and accepted updates on a frozen day | `frozen-days.test.ts`, `review-frozen.engine.test.ts`, `record-frozen.test.ts`; `frozen-stop.engine.test.ts`: a record is offered exactly where the plan still schedules; `freeze.spec.ts` records a day |
| 8. Moving, renaming and deleting a frozen task | `freeze-ids.test.ts` |
| 9. A person who wrote status notes can be deleted | `person-edit.test.ts`, `status-authors.test.ts` |

Pictures, phone and desktop: `screenshots/phase-5/freeze-*`.

**Review.** One review before it went live, with the engine and native TaskJuggler (52 of 52 plans agree). It found two faults that
blocked, both fixed:

- Recorded work and accepted updates could stop a frozen plan without a word: of 424 records on 93 random plans 232 did, and of the
  updates ticked by default 96 of 149. The check now looks at the recorded task itself, at tasks without recorded work that have a
  start, and at what the task waits for. On 382 records that were offered 5 stop the plan, all with a gap between tasks
  (`gapduration`), which the check does not know; nothing was refused that would have been fine.
- A preview could be written into another plan that was opened meanwhile. The text is compared now, not its version, and the sheet
  closes with its plan.

Smaller ones, fixed too: today refused by a later status date said "Choose a later day"; the first freeze scheduled the plan twice; a
half-typed year still allowed Preview; a read-only plan got an empty file; the preview said "Frozen" before anything was.

Known: a cancelled preview lets the engine finish what it began; on a plan that is not frozen, a record before the end of the task
it waits for still stops the plan, and only the message after it says so.

Sizes: first loads 364,179 and 475,008 bytes, within their limits. Everything of the freeze loads when it is opened: the sheet, its
steps and the edits, each under 5,600. The People views are 164,201 (guard raised to 165,000: "Record work" of a lane loads the
freeze's edits and its check on a frozen plan) and the whole app 1,041,843 (guard 1,045,000).

## Release 11: Costs (ADR-0030)

| Done when | Evidence |
| --- | --- |
| 1. No cost field anywhere without costs, except "Costs" in Settings | `costs.spec.ts`, "turns on with one Undo, and off again keeping the amounts"; `person-rows.test.ts` |
| 2. Turning on is one step and one Undo; native accepts the plan | `costs.engine.test.ts`: on, an amount, a payment and an account change no schedule of the golden plans; `costs.spec.ts` |
| 3. Figures equal native reports to the cent, in each scenario | `costs.native.test.ts` against native's reports: `syn-31` with every kind of charge, credits, account groups and two scenarios |
| 4. A rate, a fixed cost, an account and a payment in the details | `costs.spec.ts` on desktop, Pixel 7 and iPhone 14 |
| 5. Actual to Balance, and Budget and Variance against a baseline | `costs.spec.ts`; `table.test.ts`, `budget.test.ts` |
| 6. Tasks with work and no account are listed | `costs.spec.ts`, "a budget from a baseline, and a task without an account"; `costs.engine.test.ts`: one press gives them one |
| 7. A Microsoft Project file with rates and fixed costs | `import/msproject/costs.test.ts`, with the engine |

Pictures, phone and desktop: `screenshots/phase-5/costs-*`.

**Two people on the costs of one plan.** An amount keeps the account it had, or the choice is asked. The final merge code gave 750 random
merges and 300 plans with moves that the engine accepts, and the review of the edits compared 676 pairs with native
TaskJuggler: none refused. A plan without costs merges as fast as before; one with costs takes 21 to 26 ms more on 1,000
tasks, and 35 to 75 ms more with conflicts, in steps that are mostly under 12.5 ms.

**Review.** One review of the edits before the screens were built on them, and one of the screens before they went live. In the second, 484
figures of the views (tasks, accounts, people, months; actual, remaining, balance; three scenarios) were compared with native
TaskJuggler: all agree but 14, which the script that prepared the native report had left out; two of those were checked by hand. Rounded
rows can differ from their total by 1. It found two faults that blocked, both fixed:

- A fixed cost taken back with Undo came back when its time was changed. The same cause could write the old amount over one just typed.
- "As the group has it" in Account could turn a payment into a cost. A choice that moves an amount to the other side, or leaves it
  without an account, is not offered any more.

Fixed too: "1.200" in an English browser was read as 1.2 and is asked for again now; "Open Costs" did nothing until the first result with
costs; a plan with an error said "Scheduling…" for ever; an edit waited without end for a load that hangs; the focus was lost after the
buttons that go away; amounts from ten millions up overlapped at 320 px; what was closed in one plan stayed closed in the next.

Known: Safari keeps a failed load until the page is loaded again, and the message says so. A task on an account outside `balance` is
listed as having no account. Not tried: two tabs on one plan's costs at once, and a screen reader.

**Loading.** The cost edits are fetched at the first touch or key in a plan that has costs, and every edit waits for them. So a plan
with costs opens as light as any other: first loads 364,188 and 474,906 bytes, within their limits. The People views are
184,055 (guard raised to 185,000: a person's rate and costs) and the whole app 1,077,911 (guard 1,080,000).

## Release 12: Reports, calendar and print (ADR-0031)

| Done when | Evidence |
| --- | --- |
| 1. The plan's own reports and the ready-made ones | `reports.spec.ts`, "shows the plan's own reports and ready-made ones, and runs nothing"; on the live site a plan without reports shows the ready-made ones only |
| 2. A press shows the report; text and schedule do not change | The same test |
| 3. Every report equals native's | `reports.native.test.ts`: 187 reports of the golden plans and of TaskJuggler's examples |
| 4. Pages without a cut row, wide ones on landscape, the heading on each | `reports.spec.ts`, "prints a page laid out for paper"; `print.test.ts`; the paper in `reports-paper.png` |
| 5. One HTML file that opens by itself, or the CSV | `reports.spec.ts`, "downloads one page that opens by itself", on desktop and iPhone 14 |
| 6. "Add to plan" is one edit and one Undo; native makes the same report | `reports.spec.ts`, "adds a ready-made report"; `reports-add.engine.test.ts` |
| 7. A calendar file with each milestone on the day the app shows | `reports.spec.ts`, "gives a calendar file". **Open:** the import into Outlook, Google Calendar and Apple Calendar |
| 8. No script of a plan runs, on screen or downloaded | `reports.spec.ts` with a hostile plan; `page.test.ts`; the reviews' 48 attacks in Chromium and WebKit |
| 9. Progress and Cancel; the schedule goes on | `reports.spec.ts`, "can be cancelled" |

Pictures, phone and desktop: `screenshots/phase-5/reports-*`.

**Review.** One review of the engine's part and the edit, and two of the view. The first of the view found three faults that blocked,
all fixed: another plan's report could be shown after a switch; a downloaded page could run a script in Safari's engine; on paper some
columns stood under the wrong heading. A report is now copied into a new page that takes only what is on a list. The second compared
15,912 cells of 91 new reports on screen and on paper, all under their own heading, and found four small faults, fixed in `1e28e14`.

**Speed** (desktop Chromium): a small plan's first report 1.6 s; with 1,000 tasks the first takes 15 s, reading the plan included, and
the others at most 5.4 s. Making reports takes up to 560 MB for such a plan, given back 30 s after leaving the view.

Known: a table wider than 2,757 px loses its right end on paper, and the app says so before it prints. A weekly report of every task for
every person of a large plan took 60 s. The reports are in TaskJuggler's English.

Sizes: first loads 364,686 and 475,394 bytes, within their limits. The view loads when it is opened; the whole app is 1,093,542 (guard
1,095,000).

**With it, for the Plan tab** (user, 2026-12-26): on a phone another tap on a task closes what the first one opened, and its details.
`plan-tab-actions.spec.ts` on Pixel 7 and iPhone 14; pictures `plan-tab-task-open` and `plan-tab-task-closed`.
