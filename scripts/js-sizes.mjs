// SPDX-License-Identifier: GPL-2.0-or-later
// JS sizes of the built app (phase-2.md 11.3, 13.4, 18.11; budget amended by the user 2026-11-16,
// raised by the user 2026-11-17).
// The budgets are on what a first load fetches, where the user waits, plus a loose guard on the
// whole app and caps on named lazy chunks:
//
//   0. reported only: the JS a returning visit fetches, a stored plan restored on start (T4 review
//      M3; phase-4.md 12.1), in Visual and Text mode;
//   1. the JS a first load fetches in Visual mode (365,000 bytes gzip) and in Text mode (480,000): alarms for a large jump (a library pulled into the first load), not budgets; small fixes need no sign-off under them (user, 2026-12-17: "it doesn't save us that much"). Tripwires against creep, not budgets (user, 2026-11-30; phase-4.md 27),
//      measured in a browser against a preview: enforced (exit 1). The code-split CodeMirror chunk
//      is fetched in Text and Split, never in Visual: enforced too. So is the keyword docs asset
//      (`engine/tj-docs.*.json.gz`, ADR-0017): a Visual-first load never requests it (a Text-first
//      load does, after the editor mounts; that is reported, not enforced);
//   2. the total gzip of every script in dist/_astro: a guard of 700,000 bytes against accidents,
//      enforced;
//   3. each named lazy chunk (CHUNK_CAPS, matched by file name): its own cap, enforced;
//   4. reported only: the service worker script, dist/sw.js (phase-4.md 12.1), which no page load
//      counts;
//   5. chunks a first load may fetch only after the first paint (`afterPaint` in CHUNK_CAPS, today
//      the last-schedule cache, phase-4.md 35 A10; user, 2026-12-17): reported apart and left out
//      of the page totals, like sw.js, under their own caps; a first load that starts fetching one
//      before its first contentful paint fails.
//
//   npm run build
//   node scripts/js-sizes.mjs --serve [--out file.json]      serves dist itself, as Pages does
//   node scripts/js-sizes.mjs --dist-only                    the total and the chunks, no browser
//   BASE_URL=http://localhost:4321 node scripts/js-sizes.mjs   against a preview that is running
//
// CHROMIUM_PATH picks a browser that is already installed. PORT (default 4399) is the port of
// --serve. In GitHub Actions the table goes to the step summary and the warning to an annotation.
//
// Over 400 lines: the chunk caps, the walks of the built graph and the browser measurement are one
// gate, and each cap carries the reason for its number.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * The whole app, every script in dist/_astro (the build with the test pages in CI): a tripwire
 * against creep, not a budget (user, 2026-11-30; phase-4.md 27). Raised from 650,000 to 700,000
 * when the lazy GitHub provider (T8, 10,429 bytes) took the CI build to 651,147, with the rest of
 * Phase 4's lazy views still to come (the Pages build that ships was 638,035). Raised from 700,000
 * to 720,000 with T14 part two (2026-12-01): its lazy Commit sheet, review views, queue and
 * Ctrl+S module, and the panel's and the controller's copy, took the CI build from 694,440 to
 * 705,728 (11,288 bytes, all in lazy chunks with caps of their own); T11, T15 and T16 are still to come.
 * Raised from 720,000 to 780,000 by the user (2026-12-01) when the conflict view (T16, its chunk and
 * the zip writer for "Download both versions") measured 719,805, with T15 and T17 still to come.
 * Raised from 780,000 to 790,000 (2026-12-22): the short details, plan health in the details, and the
 * filter and dragging on the Plan tab (T31 to T43), all in lazy chunks, measured 782,974.
 * Raised from 790,000 to 800,000 (2026-12-22): the sign-in on GitHub's page and the text changes in the Commit
 * sheet measured 791,467, with branches and past versions (T42) still to come, all in lazy chunks.
 * Raised from 800,000 to 810,000 (2026-12-22): T42 measured 801,097.
 * Raised from 810,000 to 820,000 (2026-12-22; phase-5.md decision 10): the board and My work measured 815,521.
 * Raised from 820,000 to 835,000 (2026-12-22; phase-5.md decision 10): Issues measured 831,838;
 * none of it is in a first load.
 * Raised from 835,000 to 850,000 (2026-12-22; phase-5.md decision 10): Add to plan measured 843,538, with the
 * edits it needs (3,300 of it is in a first load, whose caps stay).
 * Raised from 850,000 to 865,000 (2026-12-22; phase-5.md decision 10): Tracking measured 855,463 (recording
 * work with its edits, the status date, the badges); its form loads when it is opened.
 * Raised from 865,000 to 885,000 (2026-12-23; phase-5.md decision 10): the desktop layout's second step measured 872,006
 * (Settings in the panel, the details' sections, one table of people); nothing of it is in a first load.
 * Raised from 885,000 to 905,000 (2026-12-23; phase-5.md decision 10): Ask for updates measured 897,435 (the page
 * people answer on, the sheet that asks and reviews, several edits as one); 400 of it is in a first load.
 * Raised from 905,000 to 915,000 (2026-12-23; phase-5.md decision 10): scenarios and the baseline measured 910,804
 * (edits per scenario, the switcher, the variance).
 * Raised from 915,000 to 930,000 (2026-12-23; phase-5.md decision 10): named baselines and what-if scenarios measured
 * 922,040 (their file, the edits that rename and delete a scenario, their lists in the settings).
 * Raised from 930,000 to 935,000 (2026-12-23; phase-5.md decision 10): the details of People and Workload measured
 * 930,759 (the Team list's row, the cell details in the grid, the legend with the thresholds).
 * Raised from 935,000 to 960,000 (2026-12-23; phase-5.md decision 10): release 6 measured 956,911 (the details'
 * depth chunk with custom fields and placeholders, the edits it sends, limits in the Workload); nothing of the
 * controls is in a first load, whose caps stay.
 * Raised from 960,000 to 990,000 (2026-12-23; phase-5.md decision 10): the import from Microsoft Project measured 987,082
 * (the converter in its worker, 21,507, and the report, 6,731); nothing of it is in a first load.
 * Raised from 990,000 to 995,000 (2026-12-24; phase-5.md decision 10): an accepted update that becomes a status note
 * measured 994,235 (the edits of status notes, in the sheet that reviews an update).
 * Raised from 995,000 to 1,005,000 (2026-12-24; phase-5.md decision 10): the sync core of OneDrive and Dropbox measured
 * 1,001,620 (its flows, timers and Undo beside colleagues in a chunk of their own, 6,141); a first load has 108 more,
 * names of chunks.
 * Raised from 1,005,000 to 1,015,000 (2026-12-24; phase-5.md decision 10): with the screens of status notes it measured
 * 1,010,961 (the form and the list, the row in the details and the cards, the marks); 130 of it is in every first load.
 * Raised from 1,015,000 to 1,022,000 (2026-12-24; phase-5.md decision 10): with updates on a frozen plan it measured
 * 1,020,290 (the edits of a freeze, 5,875, fetched by the review of an update only when the plan is frozen).
 * Raised from 1,022,000 to 1,045,000 (2026-12-24; phase-5.md decision 10): with the screens of the freeze it
 * measured 1,040,180 (the sheet and its flow, the way out, Record work on a frozen day, each a lazy chunk); a
 * first load has 196 more, the notice's condition and names of chunks.
 * Raised from 1,045,000 to 1,050,000 (2026-12-24; phase-5.md decision 10): with the costs of a merge it measured
 * 1,046,718 (the accounts and amounts of the whole merged plan, 5,283, in the merge chunk); a first load has 65 less.
 * Raised from 1,050,000 to 1,080,000 (2026-12-24; phase-5.md decision 10): with the screens of costs it measured
 * 1,076,469 (the edits and their reads, Settings, the two details and the Costs view, none in a first load).
 * Raised from 1,080,000 to 1,095,000 (2026-12-26; phase-5.md decision 10): with reports, calendar and print it
 * measured 1,091,617 (the Reports view and the edit behind "Add to plan"; a first load has only the way there).
 */
export const TOTAL_CAP = 1_095_000;
/**
 * Raised from 360,000 and 470,000 by the user (2026-12-23): scenarios measured 363,219 and 476,463. The edits per
 * scenario and the scenario on screen are part of every edit and every view, so they are in the first load.
 */
export const VISUAL_FIRST_CAP = 365_000;
export const TEXT_FIRST_CAP = 480_000;
/**
 * All the People views' lazy chunks together (the heatmap, the lanes, the Calendar, the Resources
 * table, the person details and what they share; found from the built graph, `viewChunkSet`). The
 * 60,000 of phase-3.md 8.3 was one chunk's target; the views are now one chunk each (23.1) with
 * caps of their own, and 90,589 bytes were measured together on 2026-11-23 (T22): this guard keeps the sum
 * from growing unseen. Raised to 104,000 (2026-12-22): 101,474 with the record of work, which the lanes
 * open and the Work view shares. Raised to 110,000 (2026-12-23): 107,256 with the details' own copy, which the
 * first load had before, and the table of people that shares its rows with the lanes. Raised to 111,000
 * (2026-12-23): 110,269 with the cell details in the panel or under their row. Raised to 116,000 (2026-12-23):
 * 114,840 with the phone's Team list, the weeks beside a name and the new person's details. Raised to 146,000
 * (2026-12-23): 142,449 with release 6, as a person's details reach the depth chunk and its edits. Raised to 158,000
 * (2026-12-24): 156,632 with the edits of leaves, working hours and "Move to file…", which left the first load (4,500 less
 * there), and with what keeps the status notes of a deleted person, fetched by the delete. Raised to 164,000
 * (2026-12-24): 162,834 with the freeze's edits, which a lane's "Record work" fetches on a frozen plan. Raised to
 * 165,000 (2026-12-24): 164,201 with the check that a record does not stop a frozen plan (tracking/frozen-stop.ts).
 * Raised to 185,000 (2026-12-24): 183,338 with costs, as a person's details reach the costs edits.
 */
export const PEOPLE_VIEWS_CAP = 185_000;
/**
 * Lazy chunks with their own cap, by file name (Rollup names a chunk after its entry module, and
 * a chunk two views share after one of its modules). `lazy: true` marks a chunk no first load may
 * fetch (export, phase-4.md 12.1). `view: true` marks a People view chunk: none
 * of them may load with a Gantt-first load (phase-3.md 8.3). A pattern that matches no chunk is a
 * problem too (the split moved, and the cap guards nothing).
 *
 * The People views are one chunk each (phase-3.md 23.1): PeopleView.svelte is only the shell that
 * imports a view when it first opens; the others are what it imports.
 */
export const CHUNK_CAPS = [
	{ name: 'editor', pattern: /^editor-controller/, cap: 118_000 },
	{ name: 'people', pattern: /^PeopleView/, cap: 3_700, view: true },
	{ name: 'workload', pattern: /^Workload\./, cap: 7_000, view: true },
	// What the heatmap and the lanes share (the canvas plot, names, header, details, the model).
	{ name: 'heat', pattern: /^WorkloadBar/, cap: 34_000, view: true },
	// What the heatmap and the lanes share, named after one of its modules (WhichTask: the plot, the
	// painters, the details; 19,196 on 2026-11-23): it had no cap of its own (T22). Optional: only the
	// build with the test pages (CI's, MAINSPRING_DEV_PAGES) splits it off; the Pages build folds it
	// into the heat chunk above (24,407 there), whose cap then covers it.
	{ name: 'heat-shared', pattern: /^WhichTask/, cap: 21_000, view: true, optional: true },
	{ name: 'lanes', pattern: /^Lanes\./, cap: 12_200, view: true },
	{ name: 'calendar', pattern: /^(Calendar\.|calendar-state)/, cap: 16_400, view: true },
	// The Resources view: the resource table, its drag and the divider's rules (T17).
	{ name: 'resources', pattern: /^ResourcesView/, cap: 9_400, view: true },
	// A person's details and the working-hours editor, fetched when a person is selected (T17).
	{
		name: 'person',
		pattern: /^(ResourcePanel|WorkingHoursEditor|person-edit|rows)\./,
		cap: 15_800,
		view: true,
	},
	// The board and My work (phase-5.md release 1): fetched when Work first shows (8,102 bytes on 2026-12-22;
	// 8,723 with the review's fixes and the columns on a phone; 10,191 with
	// dragging a card, by mouse and by finger; 12,034 with the Issues part's way in and the cards it shares;
	// 13,273 with the status date's card, release 4).
	{ name: 'work', pattern: /^WorkView\./, cap: 13_700, lazy: true },
	// The record of work with the booking edits (phase-5.md release 4): fetched when it is opened, 7,485 bytes on
	// 2026-12-22.
	{ name: 'record', pattern: /^RecordWork\./, cap: 8_000, lazy: true },
	// GitHub issues (phase-5.md release 2): fetched when Issues first shows (11,771 bytes on 2026-12-22;
	// 16,561 with the form that makes an issue a task, release 3).
	{ name: 'issues', pattern: /^IssuesView\./, cap: 17_200, lazy: true },
	// Plan health (T18, phase-3.md 9.7). The panel (findings, fixes, settings, the sheet) and "Why
	// here?" are fetched when first asked for, and not by a first load; `text` is the findings'
	// sentences (lib/health/text.ts with the panel's copy). Not a People chunk: the Gantt's details
	// fetch them as well.
	{ name: 'health', pattern: /^(HealthPanel|HealthSheet|WhyHere|text)\./, cap: 16_700 },
	// The checks and the explainer's context (lib/health/compute.ts). A first load fetches them in
	// an idle task after the first result: the Health button's count is made from them. What they
	// import (demand, analysis, ...) is counted in the first load.
	{ name: 'health-checks', pattern: /^(compute|health-checks)\./, cap: 13_300 },
	// Export (T18, phase-4.md 18.20): the Gantt picture's renderer, the CSV writer and what they say,
	// fetched by the first use of the "More actions" menu's export entries and by no first load
	// (3,356 bytes on 2026-11-23).
	{ name: 'export', pattern: /^run-export\./, cap: 3_700, lazy: true },
	// Plans kept in the browser (T4, phase-4.md 12.1): the local store, the owner lock and autosave,
	// fetched when a plan has to be kept (a stored plan restores, a sample's first change, New plan),
	// never by a first visit that only reads a sample (3,881 bytes on 2026-11-23, after the T4
	// review and re-check: the owner epoch, the lock's channel without Web Locks, damaged plans,
	// changes a lost plan leaves unstored).
	{ name: 'keeper', pattern: /^plan-keeper\./, cap: 4_200, lazy: true },
	// The last-schedule cache (T28, ADR-0015 #12; phase-4.md 35): the text key, the reuse rules, its
	// own IndexedDB database and the writer. Loaded by the keeper for a stored plan and by a sample's
	// start run: a sample's first visit fetches it after the first paint, while the engine boots, so
	// it is reported apart from the first loads and must start after their first contentful paint
	// (A10, user 2026-12-17; 1,861 bytes on 2026-12-17).
	{ name: 'schedule-cache', pattern: /^schedule-cache\./, cap: 2_000, afterPaint: true },
	// The notice under the top bar (read-only, could not open, cleared, not kept, and changes another
	// tab refused with "Copy the text", T4 re-check N1; 1,308 bytes on 2026-11-23; 1,302 on
	// 2026-11-24 with T5's "which plan?" question).
	// T17 (2026-12-02): the same chunk mounts Settings and the install hint (the host), so that a first
	// load holds no mount of its own for them: 1,343 bytes.
	// 1,876 with the mount of a past version's bar and what that preloads (T42, 2026-12-22).
	{ name: 'plan-notice', pattern: /^PlanNotice\./, cap: 2_000, lazy: true },
	// Settings and the install hint (T17, phase-4.md 9.2, 11.1, 18.21): the host (the hint, and the mount of
	// the sheet), loaded when Settings is asked for and on a visit after plans were kept; never by a first
	// visit (1,856 bytes on 2026-12-02).
	{ name: 'settings-host', pattern: /^SettingsHost\./, cap: 2_000, lazy: true },
	// The Settings sheet: offline, storage, install, updates, folder plans and the accounts of GitHub, with
	// the state behind them (settings.svelte.ts, settings-view.ts, folder-autosave.ts) and its copy
	// (strings-settings.ts); fetched by the first press of Settings…, never by a first load (5,121 bytes on
	// 2026-12-02; 5,775 with the editor's text size, T29, 2026-12-22).
	{ name: 'settings', pattern: /^SettingsSheet\./, cap: 6_000, lazy: true },
	// What Settings and the sheet for signing in share: the problems' words (sign-in-text.ts) with the copy
	// they use (strings-github.ts), named after one of its modules (1,548 bytes on 2026-12-02;
	// 2,004 with the sign-in on GitHub's own page, 2026-12-22).
	{ name: 'sign-in-text', pattern: /^sign-in-text\./, cap: 2_100, lazy: true },
	// The Sync panel behind the status control (T14, phase-4.md 11.1): a popover or a bottom sheet with
	// the state's sentence, the location and the actions that exist, and its copy (strings-sync.ts), fetched
	// by the first press of the control and by no first load (2,445 bytes on 2026-11-24; 2,897 on
	// 2026-11-30 with T15's Export and Save to folder… buttons and their waiting state; 3,326 on
	// 2026-12-01 with T14 part two's provider buttons, the queue and the note under them, whose
	// lists and review views are the chunks below).
	// Raised from 3,600 to 3,700 for T17 (2026-12-02): the Settings… button (3,612 bytes).
	// 4,663 with the branch and past version rows and the mount of their lists (T42, 2026-12-22).
	{ name: 'sync-panel', pattern: /^SyncPanel\./, cap: 4_900, lazy: true },
	// Branches and past versions (T42, phase-4.md 44): the panel's two lists, what they do with its copy
	// (plan-versions.ts, strings-versions.ts), and the bar over a past version, each fetched when
	// first asked for (2,935, 3,655 and 1,352 bytes on 2026-12-22; plan-versions 3,913 on 2026-12-23 with
	// the question about uncommitted changes before a switch).
	{ name: 'plan-lists', pattern: /^PlanLists\./, cap: 3_200, lazy: true },
	{ name: 'plan-versions', pattern: /^plan-versions\./, cap: 4_100, lazy: true },
	{ name: 'version-bar', pattern: /^VersionBar\./, cap: 1_500, lazy: true },
	// The Commit sheet (T14 part two): the message, the files, the check line, "Commit anyway", the
	// question and the problem views, and its copy (strings-commit.ts); fetched by the panel's Commit or
	// Ctrl or Cmd+S, never by a first load (4,049 bytes on 2026-12-01; 4,944 with the draft taken again when the text
	// moves, the version check at Commit and the question the panel hands over, review B1 and M2).
	// 5,553 with "Show the text changes", 2026-12-22; 6,028 with the offer to close a finished task's issue.
	{ name: 'commit-sheet', pattern: /^CommitSheet\./, cap: 6_100, lazy: true },
	// The text changes of the Commit sheet (phase-4.md 44): the line diff and its rows, fetched when they are
	// first shown (2,095 bytes on 2026-12-22).
	{ name: 'text-diff', pattern: /^TextDiff\./, cap: 2_300, lazy: true },
	// The conflict view (T16, phase-4.md 8.3): the large sheet, the groups and choices, the result of Apply,
	// what it does (choices, Apply, Later, the download) and its copy (strings-conflict.ts); fetched when
	// `conflictOpen` is first set, never by a first load. Download both versions is in the export-files
	// chunk, with fflate. 8,421 bytes on 2026-12-01; 9,679 after the review fixes (folder check and its errors, line shapes of Edit…, the outcomes of a folder Save, a view closed while it applies).
	{ name: 'conflict-view', pattern: /^ConflictView\./, cap: 9_900, lazy: true },
	// What the panel and the sheet share for a merge that needs a look (26): the messages with Show in text,
	// what each side changed, the queue's list and its Discard question, and the diff of a side's lines
	// (1,886 bytes on 2026-12-01).
	{ name: 'sync-review', pattern: /^ReviewList\./, cap: 2_100, lazy: true },
	// Ctrl or Cmd+S (save-key.ts): which of Save, Commit or the panel the key is for, and a folder's Save
	// with its question; fetched by the first press of the key (1,668 bytes on 2026-12-01).
	// Raised from 1,900 (2026-12-23): what a place does and the cloud's words in the panel (ADR-0028), 2,028 bytes.
	{ name: 'sync-save-key', pattern: /^save-key\./, cap: 2_200, lazy: true },
	// The panel's and the controller's copy (strings-sync.ts), shared by their chunks (2,220 bytes on
	// 2026-12-01 with the buttons, the queue and the review's words).
	// 2,556 on 2026-12-22 with the commit message's own words for progress, sizes and people.
	{ name: 'strings-sync', pattern: /^strings-sync\./, cap: 2_800, lazy: true },
	// The plan chooser behind the plan chip (T15, phase-4.md 11.1): the popover or sheet, the list, the
	// hidden file inputs; fetched by the first press of the chip, never by a first load (2,560 bytes
	// on 2026-11-30).
	{ name: 'plan-chooser', pattern: /^PlanChooser\./, cap: 3_200, lazy: true },
	// "New file…" behind the file switcher's + (T27b, phase-4.md 21): the popover or sheet, the form, the
	// name and include checks (state/new-file.ts) and the copy (strings-newfile.ts); fetched by the first
	// press of the + and by no first load (3,008 bytes on 2026-11-30).
	{ name: 'new-file', pattern: /^NewFileDialog\./, cap: 3_400, lazy: true },
	// "Move to file…" in a task's and a person's details (phase-4.md 38): the sheet, its check and its
	// copy; fetched by the first press of the button and by no first load (3,275 bytes on 2026-12-22; 5,499 on
	// 2026-12-24 with the edit itself, which left the first load).
	{ name: 'move-file', pattern: /^MoveFileSheet\./, cap: 6_000, lazy: true },
	// A selected task's details (phase-4.md 37 to 40) and the phone's Plan tab (38 to 42): a first load
	// shows neither (11,483 and 4,290 bytes on 2026-12-22, when both left the first load).
	// Raised from 12,500 to 13,700 (2026-12-23): 13,137 with release 6's rows and sections and the person's chip
	// that opens their options. Raised to 13,900 (2026-12-24): 13,876 with the "Cost" rows and section, whose
	// own code is a chunk fetched for plans with costs.
	{ name: 'task-details', pattern: /^TaskDetails\./, cap: 13_900, lazy: true },
	// What release 6 adds to the details (depth.ts): link type, a person's options, limits, custom fields,
	// shifts and placeholders with their edits, fetched when details first show (18,881 bytes on 2026-12-23).
	{ name: 'depth', pattern: /^depth\.(?!svelte)/, cap: 19_500, lazy: true },
	{ name: 'plan-tab', pattern: /^PlanTab\./, cap: 4_800, lazy: true },
	// Status notes (ADR-0029; phase-5.md release 9): the marks, fetched once a result has notes, so a first
	// load of a plan with notes (the measured tutorial has them) counts them; the form, the list and the rows,
	// fetched when a status shows or is opened; and the edits, shared with the review of updates (3,150,
	// 5,025 and 4,356 bytes on 2026-12-24, after the review: words that are not sent are kept by task).
	{ name: 'status-marks', pattern: /^status-marks\./, cap: 3_500 },
	{ name: 'status', pattern: /^StatusPart\./, cap: 5_600, lazy: true },
	{ name: 'status-notes', pattern: /^status-notes\./, cap: 4_800, lazy: true },
	// The freeze (ADR-0029; phase-5.md release 10), none of it in a first load: the row and words beside the
	// status date with the flow's date text, fetched with its card; the sheet; what the screens read of the app
	// and of the plan; the edits; the way out of an error; the date in the Plan tab's head, which fetches nothing
	// else of the freeze; and Record work on a frozen day (2,925, 3,717, 5,167, 4,090, 1,531, 518 and 706 bytes
	// on 2026-12-24).
	{ name: 'freeze-part', pattern: /^FreezePart\./, cap: 3_200, lazy: true },
	{ name: 'freeze-sheet', pattern: /^FreezeSheet\./, cap: 4_100, lazy: true },
	{ name: 'freeze-host', pattern: /^freeze-host\./, cap: 5_600, lazy: true },
	{ name: 'freeze-edits', pattern: /^freeze\./, cap: 4_500, lazy: true },
	{ name: 'way-out', pattern: /^WayOutNotice\./, cap: 1_800, lazy: true },
	{ name: 'plan-date', pattern: /^PlanDate\./, cap: 700, lazy: true },
	// 1,028 bytes on 2026-12-24, when it got the check whether a record stops the plan.
	{ name: 'record-frozen', pattern: /^record-frozen\./, cap: 1_150, lazy: true },
	// Costs (ADR-0030; phase-5.md release 11), none of it in a first load: Settings' row, the two details' parts,
	// the view, what they share of money, and the edit side (what the handlers need is fetched for plans with cost
	// statements). The row is fetched with Settings themselves, so that it does not appear late, in one chunk with
	// the list of baselines and scenarios, which both settings use too. 9,869, 3,193, 1,421, 6,764, 727, 2,317,
	// 5,264 and 5,024 bytes on 2026-12-24. The task's part is 3,620 since the review: an amount being typed is
	// kept until the plan has it, and the accounts offered are those that keep an amount on its side.
	{ name: 'costs-setting', pattern: /^CostsSetting\./, cap: 10_300, lazy: true },
	{ name: 'costs-task', pattern: /^TaskCost\./, cap: 3_800, lazy: true },
	{ name: 'costs-person', pattern: /^PersonCosts\./, cap: 1_600, lazy: true },
	{ name: 'costs-view', pattern: /^CostsView\./, cap: 7_300, lazy: true },
	{ name: 'costs-money', pattern: /^money\./, cap: 900, lazy: true },
	{ name: 'costs-actions', pattern: /^costs-actions\./, cap: 2_600, lazy: true },
	{ name: 'costs-read', pattern: /^costs-read\./, cap: 5_400, lazy: true },
	{ name: 'costs-edits', pattern: /^costs\./, cap: 5_200, lazy: true },
	// Reports, calendar and print (ADR-0031; phase-5.md release 12): the view with its page, paper and calendar
	// file (14,848: a page is written from what is allowed, clean.ts), and the edit (514). TaskJuggler's part is in the engine's bundle, as before.
	{ name: 'reports-view', pattern: /^ReportsView\./, cap: 15_600, lazy: true },
	{ name: 'reports-edit', pattern: /^add-report\./, cap: 700, lazy: true },
	// Import from Microsoft Project (ADR-0027): the report with its copy, fetched when a file is chosen, and the
	// reader and converter in a worker of their own (6,731 and 21,507 bytes on 2026-12-23, after the review).
	{ name: 'import-sheet', pattern: /^ImportSheet\./, cap: 7_400, lazy: true },
	{ name: 'import-worker', pattern: /^import-worker-/, cap: 23_000, lazy: true },
	// "Which plan?" and the question about bytes that are not UTF-8 (T15): fetched when one is asked
	// (976 bytes on 2026-11-30).
	{ name: 'files-questions', pattern: /^FilesQuestions\./, cap: 1_300, lazy: true },
	// The chooser's copy and the questions' (strings-chooser.ts), the chunk the two above share
	// (753 bytes on 2026-11-30). Optional: a build that folds it into one of them has it under that cap.
	{
		name: 'strings-chooser',
		pattern: /^strings-chooser\./,
		cap: 1_000,
		lazy: true,
		optional: true,
	},
	// Opening a folder or files, Save to… a folder (T5, phase-4.md 7.2, 12.1): the folder provider,
	// the import and what they say, fetched by the app's open and Save to… (T15's controls) and by no
	// first load. 5,148 bytes on 2026-11-24 in the Pages build, the folder provider in it (the content
	// check, case lookups and digests of the T5 review); 2,633 in the build with the test pages.
	{ name: 'plan-files', pattern: /^plan-files\./, cap: 5_800, lazy: true },
	// The folder provider alone (2,845 bytes on 2026-11-24). Optional: only the build with the test
	// pages splits it off (the /dev/folder page imports it too); elsewhere it is in plan-files.
	{ name: 'folder', pattern: /^folder\./, cap: 3_200, lazy: true, optional: true },
	// Export of the plan's files (T5): the zip writer (fflate) and the delivery, fetched by Export.
	{ name: 'export-files', pattern: /^export-files\./, cap: 5_200, lazy: true },
	// The GitHub provider (T8, phase-4.md 7.3, 12.1): net.ts, sign-in (token, device flow, refresh),
	// the credential store, the listing and the provider (github-client), fetched by Open from
	// GitHub, sync of a GitHub plan and the e2e hook (github-hook), never by a first load. Until T15
	// imports github-client, the hook is its only importer and the whole provider is one chunk
	// named after it; then the two chunks together keep this cap. 10,399 bytes on 2026-11-30. Since
	// T7 the page's one client (github-shared.ts) is its entry and the chunk is named after it.
	// Raised from 11,500 to 11,800 for the T15 review (2026-12-02): `WriteRequest.createOnly` and
	// `planNames` at a commit, with folders that differ only by case (11,627 bytes).
	{ name: 'github', pattern: /^github-(client|hook|shared)\./, cap: 11_800, lazy: true },
	// The GitHub sheet (T15, phase-4.md 7.3, 11.1): Open from GitHub…, Save to GitHub… and Reconnect, the
	// sign-in (token, device flow), the repository, branch and folder steps, and the flows behind them
	// (state/github-*.svelte.ts), fetched when `githubAsk` is first set, never by a first load (10,713
	// bytes on 2026-12-02; 11,620 after the T15 review: the token field with its show toggle and Enter, the
	// device screen and the keep choice as components of their own, denied and the account named).
	{ name: 'github-sheet', pattern: /^GitHubSheet\./, cap: 11_900, lazy: true },
	// What the sheet and plan-files-github share: the sheet's copy (strings-github.ts, 3,942 bytes on
	// 2026-12-02 with the location checks, named after one of its modules). Optional: a build that folds
	// it into one of the chunks has it under that chunk's cap.
	{ name: 'github-strings', pattern: /^location\./, cap: 4_300, lazy: true, optional: true },
	// Open from GitHub and Save to GitHub… as the app does them (plan-files-github.ts), fetched from
	// plan-files by the first use of either (1,498 bytes on 2026-12-02).
	{ name: 'plan-files-github', pattern: /^plan-files-github\./, cap: 1_700, lazy: true },
	// The sync controller of a plan at a folder or on GitHub (T7, phase-4.md 6.3, 12.1): the core, the
	// merge flow, the queue, the check, the commit message and its copy (attach.ts is its entry),
	// fetched when such a plan opens, never by a first load. 9,254 bytes on 2026-11-30; 10,531 in CI on
	// 2026-12-01 after the T7 re-check fixes (a landed merge commit found by its parent and text, a
	// pending merge dropped when the branch no longer reaches it), so the cap moved from 10,500.
	{ name: 'sync', pattern: /^attach\./, cap: 11_500, lazy: true },
	// What only a plan in OneDrive or Dropbox needs of it (T35, ADR-0028): looking, saving, waiting and the
	// timers (cloud.ts), fetched by attach.ts for such a plan alone (3,974 bytes on 2026-12-23; 4,923 on
	// 2026-12-24 after the reviews: the service's history says which upload arrived, and a lost plan is
	// put back only once its save may go; 6,141 with Undo in a plan that others change too,
	// workspace/history-remote.ts).
	{ name: 'sync-cloud', pattern: /^cloud\./, cap: 6_500, lazy: true },
	// A browser-only plan's controller (T7): its status only (388 bytes on 2026-11-30).
	{ name: 'sync-browser', pattern: /^browser-only\./, cap: 600, lazy: true },
	// The three-way merge (T6, phase-4.md 6.4): fetched by the sync controller when a pull meets local
	// text, or a conflict is shown (16,338 bytes on 2026-11-30; 18,256 on 2026-12-01 after the review
	// round 5 fixes: move detection, resources at two levels, declarations kept ahead). 23,000 on 2026-12-24
	// with the costs of the merged plan (T49, tjp/merge/charges.ts), so the cap moved from 19,500.
	{ name: 'merge', pattern: /^merge\./, cap: 24_000, lazy: true },
	// The service worker's registration (T11, phase-4.md 9.1, 9.4): registering, its status, the
	// update flow's effects and the persistence request. A first load fetches it in an idle task after
	// the first result, so the measured first loads count it, as they count health-checks. 1,196
	// bytes on 2026-12-01; 1,435 after the T11 reviews (Reload kept offline and said, a worker of another
	// build, the store before the reload, a failed install retried). sw.js itself is not page JS: it
	// is reported apart (`serviceWorker`).
	{ name: 'pwa-register', pattern: /^pwa-register\./, cap: 1_600 },
];

/**
 * The service worker script (phase-4.md 12.1: reported separately, not counted in a first load):
 * the browser fetches it when the page registers it and on each update check, past the HTTP cache.
 * Null when the build has none.
 */
export function serviceWorkerSize(dir) {
	const file = path.join(dir, 'sw.js');
	if (!fs.existsSync(file)) return null;
	const buf = fs.readFileSync(file);
	return { file: 'sw.js', raw: buf.length, gzip: gzip(buf) };
}

/** The caps whose pattern matches no built file: the split moved, and the cap guards nothing. */
export function unmatchedCaps(files) {
	return CHUNK_CAPS.filter((c) => !c.optional && !files.some((f) => c.pattern.test(f.file))).map(
		(c) => `the ${c.name} chunk cap matches no built file (${c.pattern}); did the split move?`,
	);
}

/** Whether a built file is one of the capped People view chunks (by name). */
export const isViewChunk = (file) => CHUNK_CAPS.some((c) => c.view && c.pattern.test(file));

/** Whether a built file is a capped chunk that no first load may fetch (`lazy`), by name. */
export const isLazyChunk = (file) => CHUNK_CAPS.some((c) => c.lazy && c.pattern.test(file));

/**
 * Whether a built file is a chunk a first load may fetch only after its first paint (`afterPaint`):
 * reported apart and left out of the page's total, by name.
 */
export const isAfterPaintChunk = (file) =>
	CHUNK_CAPS.some((c) => c.afterPaint && c.pattern.test(file));

const STATIC_REF = /(?:from|import)\s*["']\.\/([A-Za-z0-9._-]+\.js)["']/g;
const ANY_REF = /["'`]\.\/([A-Za-z0-9._-]+\.js)["'`]/g;
const ENTRY_REF = /_astro\/([A-Za-z0-9._-]+\.js)/g;

const refs = (text, re) => [...text.matchAll(re)].map((m) => m[1]);

/**
 * Every chunk that belongs to the People views, found from the built graph and not from names (a
 * chunk two views share is named after one of its modules, and a shared module such as the leave
 * card or a strings module has no cap of its own): what the shell chunk (`PeopleView`) and the person details (`ResourcePanel`) reach by
 * static or dynamic imports, minus what a first load reaches by static imports from the page's
 * scripts, and minus what plan health shares with them. A Gantt-first load that fetches one of
 * them has pulled a People view in. `sources` maps a file name to its text; `html` is the page's
 * HTML.
 *
 * Plan health is shared: the heatmap's "Why here?" (`WhyHere`) and the Health button's count
 * (`compute`, which the first load fetches in an idle task) are reached from the People views and
 * from code a Gantt-first load runs, so what they reach is not a People chunk (phase-3.md 25). The same goes
 * for the status marks: the Gantt fetches them, and the delete of a person shares how a note's words are read.
 */
export function viewChunkSet(sources, html) {
	const firstLoad = new Set();
	// `stop`: chunks whose own imports are not followed. A chunk a first load fetches may be shared
	// with the People views (a shared module is named after one of its members, such as the status
	// control's chunk); what it imports lazily is the first load's own (the Sync panel, the Commit
	// sheet), not a People view's.
	const walk = (start, re, into, stop = new Set()) => {
		const todo = [...start];
		while (todo.length) {
			const f = todo.pop();
			if (into.has(f) || !(f in sources)) continue;
			into.add(f);
			if (!stop.has(f)) todo.push(...refs(sources[f], re));
		}
	};
	walk(refs(html, ENTRY_REF), STATIC_REF, firstLoad);
	const shell = Object.keys(sources).filter((f) => /^(PeopleView|ResourcePanel)/.test(f));
	const reach = new Set();
	walk(shell, ANY_REF, reach, firstLoad);
	const shared = new Set();
	walk(
		Object.keys(sources).filter((f) => /^(compute|health-checks|WhyHere|status-marks)\./.test(f)),
		ANY_REF,
		shared,
	);
	return new Set([...reach].filter((f) => !firstLoad.has(f) && !shared.has(f)));
}

/** The set for a build in `dist/` (the app page's scripts are the first load's entries). */
export function builtViewChunks(dir = path.join(process.cwd(), 'dist')) {
	const astro = path.join(dir, '_astro');
	const sources = Object.fromEntries(
		fs
			.readdirSync(astro)
			.filter((f) => f.endsWith('.js'))
			.map((f) => [f, fs.readFileSync(path.join(astro, f), 'utf8')]),
	);
	return viewChunkSet(sources, fs.readFileSync(path.join(dir, 'app', 'index.html'), 'utf8'));
}

/** The People views' lazy chunks together: how many files and their gzip bytes. */
export function peopleViewsSize(files, viewChunks) {
	const mine = files.filter((f) => viewChunks.has(f.file));
	return {
		files: mine.length,
		gzipBytes: mine.reduce((n, f) => n + f.gzip, 0),
		cap: PEOPLE_VIEWS_CAP,
	};
}

const gzip = (buf) => zlib.gzipSync(buf, { level: 9 }).length;
const arg = (name) =>
	process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null;
const flag = (name) => process.argv.includes(name);

/** Every script in `dir` with its gzip size, biggest first. */
export function distScripts(dir) {
	return fs
		.readdirSync(dir)
		.filter((f) => f.endsWith('.js'))
		.map((f) => {
			const buf = fs.readFileSync(path.join(dir, f));
			return { file: f, raw: buf.length, gzip: gzip(buf) };
		})
		.sort((a, b) => b.gzip - a.gzip);
}

async function firstLoad(browser, base, query, viewChunks) {
	return measurePage(await browser.newPage(), base, query, viewChunks);
}

/**
 * A returning visit (phase-4.md 12.1; T4 review M3): a stored plan restores on start. In a fresh
 * context the Tutorial's copy is stored (an edit), that page closes, and a new page of the same
 * context opens `/app?mode=<mode>`, which opens the last plan: what it fetches is measured. It
 * fetches the keeper chunk (the store, the lock, autosave) and not the sample's own module.
 * Reported, not capped: the budget for it is the user's decision.
 */
async function returningLoad(browser, base, mode, viewChunks) {
	const context = await browser.newContext();
	try {
		const first = await context.newPage();
		await first.goto(`${base}/app?sample=upstream-tutorial&mode=text`);
		await first.getByTestId('engine-status').filter({ hasText: 'Engine: Ready' }).waitFor({
			timeout: 180_000,
		});
		await first.getByRole('textbox', { name: /^Editor for / }).click();
		await first.keyboard.press('Control+Home');
		await first.keyboard.insertText('# kept\n');
		// The copy is stored: the address drops ?sample= (App.svelte).
		await first.waitForURL((u) => !u.search.includes('sample='), { timeout: 30_000 });
		await first.close();
		return await measurePage(await context.newPage(), base, `mode=${mode}`, viewChunks);
	} finally {
		await context.close();
	}
}

async function measurePage(page, base, query, viewChunks) {
	const seen = new Map();
	const docs = [];
	page.on('request', (req) => {
		if (/\/tj-docs\.[0-9a-f]{12}\.json\.gz(\?|$)/.test(req.url())) docs.push(req.url());
	});
	page.on('response', async (res) => {
		const url = res.url();
		if (!/\.js(\?|$)/.test(url) || !url.startsWith(base)) return;
		// The service worker script is not page JS (serviceWorkerSize).
		if (/\/sw\.js(\?|$)/.test(url)) return;
		try {
			const body = await res.body();
			seen.set(url, { raw: body.length, gzip: gzip(body) });
		} catch {
			// A response that was cancelled with the page.
		}
	});
	await page.goto(`${base}/app?${query}`);
	await page.getByRole('group', { name: 'Plan status' }).waitFor({ timeout: 180_000 });
	await page.getByTestId('engine-status').filter({ hasText: 'Engine: Ready' }).waitFor({
		timeout: 180_000,
	});
	await page.waitForTimeout(1500);
	// When the page painted first and when each script's fetch started (ms since navigation).
	const timing = await page.evaluate(() => ({
		fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null,
		starts: performance.getEntriesByType('resource').map((r) => [r.name, r.startTime]),
	}));
	await page.close();
	const starts = new Map(timing.starts);
	const all = [...seen].map(([url, v]) => ({
		file: path.basename(new URL(url).pathname),
		...v,
		startMs: starts.has(url) ? Math.round(starts.get(url)) : null,
	}));
	const list = all.filter((f) => !isAfterPaintChunk(f.file)).map(({ startMs: _, ...f }) => f);
	return {
		files: list.sort((a, b) => b.gzip - a.gzip),
		gzipBytes: list.reduce((n, f) => n + f.gzip, 0),
		rawBytes: list.reduce((n, f) => n + f.raw, 0),
		fcpMs: timing.fcp === null ? null : Math.round(timing.fcp),
		afterPaint: all.filter((f) => isAfterPaintChunk(f.file)),
		loadsEditorChunk: list.some((f) => f.file.startsWith('editor-controller')),
		loadsPeopleChunk: list.some((f) => isViewChunk(f.file) || viewChunks.has(f.file)),
		loadsLazy: list.filter((f) => isLazyChunk(f.file)).map((f) => f.file),
		loadsDocs: docs.length > 0,
	};
}

async function measureLoads() {
	const { chromium } = await import('@playwright/test');
	let server = null;
	let base = process.env.BASE_URL ?? 'http://localhost:4321';
	if (flag('--serve')) {
		// The built site served in this process as Pages serves it (scripts/serve-pages.mjs), at the
		// root: nothing to start and nothing to stop that could outlive the script.
		const { createPagesServer } = await import('./serve-pages.mjs');
		server = createPagesServer({ dir: path.join(process.cwd(), 'dist'), base: '/' });
		await new Promise((resolve) =>
			server.listen(Number(process.env.PORT ?? 4399), 'localhost', resolve),
		);
		base = `http://localhost:${server.address().port}`;
	}
	const browser = await chromium.launch(
		process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
	);
	try {
		const views = builtViewChunks();
		return {
			viewChunks: [...views].sort(),
			visualFirst: await firstLoad(browser, base, 'sample=upstream-tutorial&mode=visual', views),
			textFirst: await firstLoad(browser, base, 'sample=upstream-tutorial&mode=text', views),
			returningVisual: await returningLoad(browser, base, 'visual', views),
			returningText: await returningLoad(browser, base, 'text', views),
		};
	} finally {
		await browser.close();
		server?.closeAllConnections();
		server?.close();
	}
}

const kb = (n) => `${(n / 1000).toFixed(1)} KB`;

/**
 * The budget problems of a measurement (empty when it is within every budget). `loads` is absent
 * with --dist-only. Pure, so it is unit-tested (tests/scripts/js-sizes.test.ts).
 * @typedef {{ gzipBytes: number, loadsEditorChunk: boolean, loadsPeopleChunk?: boolean, loadsLazy?: string[], loadsDocs?: boolean, fcpMs?: number | null, afterPaint?: { file: string, startMs: number | null }[] }} Load
 * @param {{ files: { file: string, gzip: number }[], peopleViews?: { gzipBytes: number, cap: number }, loads?: { visualFirst: Load, textFirst: Load } }} m
 * @returns {string[]}
 */
export function checkBudgets({ files, loads, peopleViews }) {
	const problems = [];
	const total = files.reduce((n, f) => n + f.gzip, 0);
	if (total > TOTAL_CAP)
		problems.push(`the app's JS is ${total} bytes gzip; the guard is ${TOTAL_CAP}`);
	for (const c of CHUNK_CAPS) {
		const size = files.filter((f) => c.pattern.test(f.file)).reduce((n, f) => n + f.gzip, 0);
		if (size > c.cap)
			problems.push(`the ${c.name} chunk is ${size} bytes gzip; its cap is ${c.cap}`);
	}
	if (peopleViews && peopleViews.gzipBytes > peopleViews.cap)
		problems.push(
			`the People views' chunks are ${peopleViews.gzipBytes} bytes gzip together; the cap is ${peopleViews.cap}`,
		);
	if (loads) {
		const { visualFirst: v, textFirst: t } = loads;
		if (v.gzipBytes > VISUAL_FIRST_CAP)
			problems.push(
				`a Visual-first load fetches ${v.gzipBytes} bytes gzip; the cap is ${VISUAL_FIRST_CAP}`,
			);
		if (t.gzipBytes > TEXT_FIRST_CAP)
			problems.push(
				`a Text-first load fetches ${t.gzipBytes} bytes gzip; the cap is ${TEXT_FIRST_CAP}`,
			);
		if (v.loadsEditorChunk)
			problems.push('a Visual-first load fetched the CodeMirror chunk (it must stay split off)');
		// Only an editor needs the full keyword docs (ADR-0017).
		if (v.loadsDocs)
			problems.push(
				'a Visual-first load requested the keyword docs asset (only an editor loads it)',
			);
		if (!t.loadsEditorChunk)
			problems.push('a Text-first load did not fetch the CodeMirror chunk (the split moved?)');
		// The People views load when one opens, never with a Gantt-first load (phase-3.md 8.3).
		if (v.loadsPeopleChunk || t.loadsPeopleChunk)
			problems.push('a Gantt-first load fetched the People chunk (it must stay lazy)');
		// Export waits for its first use (phase-4.md 12.1).
		const lazy = [...(v.loadsLazy ?? []), ...(t.loadsLazy ?? [])];
		if (lazy.length > 0)
			problems.push(`a first load fetched a chunk that must stay lazy: ${lazy.join(', ')}`);
		// The last-schedule cache waits for the first paint (phase-4.md 35 A10).
		for (const [name, l] of [
			['Visual-first', v],
			['Text-first', t],
		])
			for (const c of l.afterPaint ?? [])
				if (l.fcpMs == null || c.startMs == null || c.startMs < l.fcpMs)
					problems.push(
						`a ${name} load fetched ${c.file} before its first paint (started at ${c.startMs ?? '?'} ms, first contentful paint at ${l.fcpMs ?? '?'} ms)`,
					);
	}
	return problems;
}

async function main() {
	const files = distScripts(path.join(process.cwd(), 'dist', '_astro'));
	const total = files.reduce((n, f) => n + f.gzip, 0);
	const result = {
		distTotal: { files: files.length, gzipBytes: total, cap: TOTAL_CAP },
		serviceWorker: serviceWorkerSize(path.join(process.cwd(), 'dist')),
		biggest: files.slice(0, 6),
		chunkCaps: CHUNK_CAPS.map((c) => ({
			name: c.name,
			cap: c.cap,
			...(c.afterPaint && { afterPaint: true }),
			gzipBytes: files.filter((f) => c.pattern.test(f.file)).reduce((n, f) => n + f.gzip, 0),
		})),
	};
	if (!flag('--dist-only')) {
		Object.assign(result, await measureLoads());
		result.peopleViews = peopleViewsSize(files, new Set(result.viewChunks));
		result.visualFirstCap = VISUAL_FIRST_CAP;
		result.textFirstCap = TEXT_FIRST_CAP;
	}
	const problems = [
		...unmatchedCaps(files),
		...checkBudgets({
			files,
			peopleViews: result.peopleViews,
			loads: result.visualFirst
				? { visualFirst: result.visualFirst, textFirst: result.textFirst }
				: undefined,
		}),
	];
	const text = JSON.stringify(result, null, 2) + '\n';
	const out = arg('--out');
	if (out) {
		fs.mkdirSync(path.dirname(out), { recursive: true });
		fs.writeFileSync(out, text);
	}
	console.log(text);

	const lines = [
		'## JS sizes (gzip)',
		'',
		`Total of \`dist/_astro\`: **${kb(total)}** of the ${kb(TOTAL_CAP)} guard (${files.length} files).`,
	];
	if (result.visualFirst) {
		const docs = (l) => (l.loadsDocs ? 'requested' : 'not requested');
		const later = (l) =>
			l.afterPaint.length === 0
				? ''
				: `; after the first paint (${l.fcpMs} ms), not counted: ${l.afterPaint.map((c) => `${c.file} ${kb(c.gzip)} at ${c.startMs} ms`).join(', ')}`;
		lines.push(
			`First load, Visual mode: **${kb(result.visualFirst.gzipBytes)}** of ${kb(VISUAL_FIRST_CAP)}; keyword docs ${docs(result.visualFirst)}${later(result.visualFirst)}.`,
			`First load, Text mode: **${kb(result.textFirst.gzipBytes)}** of ${kb(TEXT_FIRST_CAP)}; keyword docs ${docs(result.textFirst)}${later(result.textFirst)}.`,
			`Returning visit (a stored plan restored, not capped), Visual: **${kb(result.returningVisual.gzipBytes)}**; Text: **${kb(result.returningText.gzipBytes)}**${later(result.returningText)}.`,
		);
	}
	if (result.serviceWorker)
		lines.push(
			`Service worker \`sw.js\` (not in a first load): **${kb(result.serviceWorker.gzip)}** (${result.serviceWorker.raw} bytes raw).`,
		);
	if (result.peopleViews)
		lines.push(
			`People views, all ${result.peopleViews.files} lazy chunks together: **${kb(result.peopleViews.gzipBytes)}** of ${kb(PEOPLE_VIEWS_CAP)}.`,
		);
	for (const c of result.chunkCaps)
		lines.push(
			`${c.afterPaint ? 'After-paint' : 'Lazy'} chunk ${c.name}: **${kb(c.gzipBytes)}** of ${kb(c.cap)}.`,
		);
	lines.push(
		'',
		'| Chunk | gzip |',
		'| --- | ---: |',
		...files.slice(0, 6).map((f) => `| ${f.file} | ${kb(f.gzip)} |`),
	);
	if (process.env.GITHUB_STEP_SUMMARY)
		fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
	for (const p of problems) console.error(`js-sizes: ${p}`);
	if (problems.length) process.exitCode = 1;
}

// Run only as a script, so the tests can import checkBudgets.
if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
	main().catch((e) => {
		console.error(e);
		process.exit(1);
	});
}
