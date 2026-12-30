# Phase 5: Tasks, tracking, scenarios and depth (v1)

Status: **in progress.** The user agreed to every recommendation of section 15 and approved the Phase 4 gate on
2026-12-22, and asked for release 1 first. Release 1 (T1 to T4) is built; ADR-0022 has what was decided on the way.
Sources: `docs/BUILD_PLAN.md` ("Phase 5" and the v1 column of "Product scope"), `docs/phases/phase-4.md` sections 36, 37
and 44, `docs/phases/phase-4-gate.md`, polish 28, ADR-0008, 0010, 0014, 0015, 0019 and 0021. TaskJuggler facts were
read in `engine/tj` at `3b36c79`; file and line are given where a rule rests on one. They were **read, not run**,
unless this document says otherwise (section 14).

OneDrive and Dropbox come after release 7, as release 8 (ADR-0028, and decision 1 with ADR-0019 #1, amended).
Status notes, freeze and costs are releases 9 to 11 (ADR-0029 and ADR-0030; user, 2026-12-24).

## 1. Goal

Today Mainspring is a planner: it says when work should happen. After this phase it also helps to do the work. A person
sees their own tasks, moves them along on a board, and keeps small jobs as issues in the repository, where GitHub tells
the person who was assigned. A small job that grows becomes a real task in the plan. The plan can then be compared with
what really happened, and the remaining TaskJuggler settings of v1 get controls.

The text stays the only source of truth, and TaskJuggler in the browser stays the only scheduler.

## 2. What the user gets, in order of value

Each release goes live by itself and is useful without the next one.

### Release 1: Board and My work

- **Board.** Three columns: Not started, In progress, Done. A card is a task without subtasks.
- **My work.** One person's tasks: Late, Now, Next, then Later and Done, both closed at first.
- Both read the schedule and write only `complete`.

Done when:

1. On a golden plan with every kind of progress, each leaf task is in exactly one column, by the rule in 5.1.
2. Moving a card writes one `complete` statement, changes nothing else in the text, and one Undo reverts it.
3. No task's dates change when a card moves (an engine test compares both results).
4. My work lists exactly the tasks the engine booked the person on, each in the group that 5.1 gives.
5. Everything works by keyboard and without a drag, on desktop, Pixel 7 and iPhone 14, with axe clean.

### Release 2: Issues

- For a plan on GitHub: the repository's open issues beside My work. Create, assign, rename, start, close and reopen,
  in a list or on a board (user, 2026-12-22; ADR-0021 #7).
- GitHub sends the notifications. Mainspring sends none.

Done when:

1. With the fake GitHub: list, create, assign and close work, and pull requests never show as issues.
2. No issue request is made before the person opens Issues.
3. Offline, the last list shows with its date, and the buttons that need a connection say so.
4. Without the Issues permission, the list says what to do, and opening and saving plans still works.
5. If GitHub drops an assignee (it does so silently without push access), the app says the person was not assigned.
6. A move on the board opens or closes the issue and puts the label "in progress" on or takes it off, and changes no
   other label.

### Release 3: Add to plan

- "Add to plan" turns an issue into a task with a size, a place and a person. The task keeps a link to the issue.
- When the linked task reaches 100 %, the Commit sheet offers "Closes #12".

Done when:

1. The result is one edit and one Undo, native `tj3` accepts the text, and the plan schedules without new errors.
2. An issue already linked from the plan shows "In plan" and opens its task; it cannot be added twice.
3. A schedule run of a plan with a link costs at most 10 % more than without one (4.4 says why this needs work).

### Release 4: Tracking

- The status date is visible and settable where progress is shown.
- Ahead and behind badges, from TaskJuggler's own calculation.
- Recording work that was done ("bookings") on the people's lanes. This does move the remaining work.

Done when:

1. Expected progress and gauge equal native output on every golden plan.
2. Recording two days of work writes one `booking` line; the engine books exactly those days and plans the rest after
   the status date.
3. A booking that TaskJuggler would refuse is refused before it is written, with a sentence.

### Release 4d: The desktop layout

Added by the user on 2026-12-22, right after Tracking and before Ask for updates (ADR-0025).

- Step 1: the bar on the left, the one top bar without a footer, the panel that opens with a selection, the Gantt's narrower table,
  and the keyboard shortcuts with their list.
- Step 2: Settings in one panel, shorter details, People as one table with the timelines, one row of tools in every view.

Done when:

1. At 1440 x 900 with nothing selected the Gantt chart has at least 850 px, and the whole sample plan of five people shows.
2. Every control of the desktop before it is still there, by a list, and none is reached with more presses than before.
3. Each view and each setting has a visible name. No text is cut at 1024, 1280, 1440 and 1920 px, in light and dark.
4. The phone's screens are unchanged, by their pictures and tests.
5. Every view, Health, Settings and the filter can be reached with the shortcuts of ADR-0025 #10, and none fires while typing.

### Release 4a: Ask for updates

Added by the user on 2026-12-22, after Tracking and the desktop layout (ADR-0024).

- "Ask for updates" lists the people with work that is late, running or due soon, each with Email and Copy link.
- The link opens a small page with that person's tasks. It works without an account, and its reply is a link too.
- The manager reviews a reply and accepts it. The list says who has answered.

Done when:

1. A link holds one person's tasks and nothing about anybody else's, and stays under 2,000 characters on every golden plan.
2. The page makes no request with the link's data in it, loads no engine, and works without a connection once it is open.
3. An accepted reply is one edit and one Undo, also when its tasks are in several files; it changes only tasks that were
   sent, and only the ones ticked.
4. A reply already taken in, one from an older round, and a task whose progress changed since are marked and start unticked.
5. A cut, changed or made-up link never changes the plan, and says what is wrong.

### Release 5: Scenarios and baseline

- "Set baseline" keeps today's plan as the baseline and adds a scenario "Actual". (First called "Start tracking against
  this plan"; the user asked for the standard terms on 2026-12-23: baseline, actual, variance.)
- A scenario switcher, ghost bars of the baseline in the Gantt, and a list of every task that moved.

Done when:

1. The compare list has every task whose start or end differs between two scenarios, and no other (the gate).
2. An edit made while Actual is shown leaves every date of the baseline as it was.
3. A plan with one scenario looks as it does today: no switcher.

### Release 5b: Named baselines and what-if (ADR-0026)

Added on 2026-12-23 at the user's request, before release 6's controls.

- Any number of baselines, each with a name. A baseline is a snapshot of every task's dates, kept beside the plan in
  `plan.baselines.tji`. Nothing done later moves it, and it costs no scheduling time.
- Scenarios for what-if: new, with a name, below the one on screen; rename; delete.
- "Compare with" a baseline or another scenario: thin bars under the tasks, the days each task moved beside its bar, and the Variance.

Done when:

1. After any edit, and after a new task, link or assignment, every date of a baseline is as it was. Setting one starts no run.
2. The Variance has every task whose dates differ from what is compared with, the tasks added and removed since, and no other.
3. A task that the app moves or whose id it changes is still found in every baseline; one Undo takes back both.
4. A baseline comes along through a reload, a folder, a commit and a pull, and an export.
5. A new scenario starts with the dates of the one it is made from; deleting it leaves the plan's text as it was before, and
   native `tj3` accepts both.
6. A plan with neither looks as it did, and a plan from release 5 with "Actual" works as it did.

### Release 5c: Desktop sizes, and the details of People and Workload

Added by the user on 2026-12-23: "the desktop ui has items that are very large, like the status updates", and the People,
Workload and heatmap details revamped for phone and desktop as the task details and the settings were.

- Step 1: on a desktop, what opens as a sheet at the foot is a dialog in the middle, as small as what is in it; toasts are one
  low line; Ask for updates has one line per person.
- Step 2: People, Workload and the heatmap's cell details, as in the mock-up the user approved on 2026-12-23
  (`docs/phases/evidence/people-workload-mock-up.html`; it opens in a browser and has both screens):
  - **Workload.** On the bar only Day/Week/Month, Hours/%, one Legend button and Today. The thresholds are in the legend's card,
    beside the bands they set. The line about the hovered cell goes from the desktop's bar (it stays the cell's name for a
    screen reader). An empty cell is quieter than one with work. A person's name opens their details.
  - **A cell's details.** Person and period with buttons to the period before and after; "40 of 40 h", one bar and the band's
    word, and the reason when it is over; then the tasks, one row each with hours and a bar. A press on a task opens, under it,
    Person and Week (a choice moves the task), Record work, Show in Gantt and Why here?. No other buttons on the row.
    On a desktop they are in the shared panel, with its Details and Health tabs. On a phone one tap on a cell opens them in
    the grid, right under its row; the rows below move down, and a second tap or the cross closes them.
  - **People.** A name has its initial. On a phone each person has a strip of the next weeks' load, and one tap opens, under the
    row, this week's hours, tasks, the next leave, and Details, Workload, Move and Delete. A bar's label is not cut by its bar.
  - **A person's details.** The name with its initial and group; booked hours, tasks and the next leave; the booked tasks with
    their hours and dates, each a way to the task; then the fields and short rows, as a task has.

Done when:

1. No dialog on a desktop is wider or higher than its content needs, and none lost a control.
2. The phone's sheets are unchanged by step 1, by their tests.
3. Step 2 is as the approved mock-up, with every action of before still there, on phone and desktop.

### Release 6: Depth

- Alternatives, the way to choose among them, persistent and mandatory people; limits, also as caps in the workload;
  shifts; start-to-start and finish-to-finish links; custom attributes as fields; placeholder people with a swap.

Done when: each control writes a minimal patch that native `tj3` accepts, has a fidelity family, and has a golden plan
that matches native output.

How the controls look (T18). Each is a row of the details as they are now, with an editor under it; the names are the usual
ones of project management, and what is not set takes no room on a phone (it is in "Add a setting").

- **A person on a task.** The chip's name opens their options under the chips: Alternatives (names, added from a list), Choose by
  (Least allocated, Least loaded, Most loaded, In this order, Random; only with an alternative), Same person throughout
  (`persistent`), Required (`mandatory`). The chip says "or Ben" when there is an alternative.
- **Link type.** A select in the link's options and in its own details: Finish to start, Start to start, Finish to finish.
  Start to finish is shown and cannot be chosen: TaskJuggler has none. After a change the schedule is awaited; when the engine
  reports an error for it, the message has Undo on a desktop; on a phone Undo is in the top bar.
- **Limits.** One row for a task and for a person: Per day, Per week, Per month, In total (a task only), each an amount of
  hours or empty. Limits from a group say where from; the first own one keeps the others (the edit does it). A minimum in the
  text is shown and left to the text: TaskJuggler does not enforce it. For a group the row says that it holds for each member.
- **Shifts.** A row of a person: the shifts they are on with their dates, Add (shift, first and last day) and remove; New shift
  asks for a name and hours, with the editor of working hours.
- **Limits in the Workload.** The cell details of someone with a limit say "limited to 20 h", mark it on the bar, and count what is free up
  to it, less the work booked elsewhere in the same period; Full and Over are measured by the working time as before. A cell where the limit is reached has a short line at its top ("At
  limit" in the legend). The amounts are the engine's own, with TaskJuggler's periods (a "month" is 30 days).
- **Custom fields.** The attributes that the plan's `extend` declares for tasks or people are rows with a field of their kind (text,
  note, number, date, link: TaskJuggler has no others), with the plan's own names. The app's own Issue and GitHub fields stay as they are.
- **Placeholders.** A person can be marked "Placeholder" (the flag `placeholder`, declared on first use). Their initials have a
  dashed outline in People, the Workload and Work. "Replace with…" in their details puts someone else on every task they are on, as one edit
  and one Undo, and a task's limit for that person goes with it; the placeholder stays in the plan.

### Release 7: Import from Microsoft Project (ADR-0027)

Added on 2026-12-23 at the user's request, after release 6 and before OneDrive and Dropbox.

- Import a plan saved from Microsoft Project as XML (Save As, XML), beside the other ways to open a plan. It is read in the
  browser and becomes an ordinary `.tjp`.
- Taken over: tasks and summary tasks, links with their type and lag, people, assignments, calendars and leave, milestones,
  fixed dates and deadlines, priority, progress, and Project's baseline as a named baseline.
- A report before the plan is opened: what was not taken over, and the tasks whose dates differ from Project's.
- An `.mpp` is not read; the app says how to save it as XML.

Done when:

1. Each imported fixture is accepted by the engine and by native `tj3`, and every task, link, person and assignment of the file is in
   the plan or in the report.
2. The report lists every task whose start or end differs from the file's, and no other. Two times with no working time of the task's
   people between them (Friday 17:00 and Monday 8:00) are the same.
3. A file that is no Project XML, is cut off, or is an `.mpp` gets one clear message, and the open plan is untouched.
4. A file with 2,000 tasks imports without blocking the page. The importer is in no first load.

How the import works (T31). Three pure steps, in a worker of their own chunk, so a large file does not block the page:

```ts
// src/lib/import/msproject/read.ts: what the file says, not yet what it means
type ReadResult = { ok: true; project: MspProject } | { ok: false; reason: 'mpp' | 'not-xml' | 'not-project' | 'cut-off' | 'empty' };
function readProject(bytes: Uint8Array): ReadResult;
// src/lib/import/msproject/convert.ts: the plan, and what it leaves out
interface Imported {
  readonly name: string;
  readonly entry: WorkspacePath;
  readonly files: ReadonlyMap<WorkspacePath, string>; // the plan, and its baselines file when it has any
  readonly notes: readonly ImportNote[]; // { kind, count, names }: no sentences, the view has them
  readonly dates: readonly { task: TaskId; name: string; start: string; end: string; by?: 'people' | 'clock' }[]; // Project's own
  readonly tasks: number; // for the report's head, with people
  readonly people: number;
}
function convertProject(p: MspProject, zone: string | null): Imported; // zone: the browser's, Project has none
// src/lib/import/msproject/compare.ts: after the first schedule
function dateChanges(result: ScheduleResult, dates: Imported['dates']): readonly DateChange[];
```

- **The XML reader is ours**, about a hundred lines: a worker has no `DOMParser`, and Project's XML has elements and text only. It reads
  UTF-8 and UTF-16, entities, comments and CDATA, and no document type.
- **Ids** are made from names as the app makes them for a new task or person.

| In Project | In the plan |
| --- | --- |
| Start, Finish, Status date, title | `project`, with room after the finish; `now` |
| Minutes per day, currency, project calendar | `dailyworkinghours`, `currency`, `workinghours`; its days off are `leaves holiday`; the finest time in the file sets `timingresolution` |
| Summary tasks and tasks | The same tree; blank rows go |
| Work with people | `effort` and `allocate`; a share under 100 % is a daily limit of that person on the task |
| Fixed duration, or nobody assigned | `length` (`duration` for elapsed time), with `allocate` where people are assigned |
| Milestone | `milestone` |
| Links | Finish to start and start to start as the app writes them (`setLinkEnds`), with their lag. Finish to finish, start to finish and a lead are in the report: TaskJuggler writes finish to finish in the first task and then plans that one backwards, which moves it and all that follows it |
| Must start on, start no earlier than, manually scheduled | `start`; when the task also has a predecessor, "no earlier than" is a milestone with that date that it depends on. A manual summary task keeps its start, and the report says so |
| Must finish on, finish no later than, start no later than, deadline | `end`, `maxend`, `maxstart`, `maxend` |
| As late as possible | `scheduling alap`, where something after it holds its end; else in the report |
| Priority, percent complete, notes | `priority`, `complete`, `note` |
| People: e-mail, rate, maximum units, own calendar | `email`, `rate`, a daily limit under 100 % and `efficiency` over it, `workinghours` and `leaves` |
| Baselines 0 to 10 | Named baselines (ADR-0026) |
| Actual dates and work, material and cost resources, costs, custom fields, inactive tasks, splits, task calendars, links to other files | In the report |

- **The plan must schedule.** What would make TaskJuggler refuse it (a date before its predecessor's, a loop through a summary task) is
  left out and in the report, never written. `loops.ts` repeats TaskJuggler's own search for loops, which also goes through the ends of
  summary tasks.
- **Tests.** Written fixtures for each row above; real files of other projects' test suites are run on this machine and not committed;
  native `tj3` accepts every result; TaskJuggler's own `mspxml` export of the golden plans, imported again, is accepted (it cannot have the
  same dates: the export leaves out limits, gaps and what holds a start); a
  fuzz test on cut and changed files; 2,000 tasks within 2 s in the worker.

### Release 8: OneDrive and Dropbox (ADR-0028)

Agreed on 2026-12-23, after release 7 and before the gate. It goes live in two steps: **8a OneDrive**, **8b Dropbox**.
**Dropbox goes first** (user, 2026-12-25): 8b goes live before 8a, and what both share is built with it.

- Open a plan from a folder in OneDrive or Dropbox, or save a plan there. Phone and desktop alike.
- The app saves by itself, looks for other people's changes, and merges them with the merge and conflict view that exist.
- It works offline first: edits stay in this browser and are sent later.
- A plan that a colleague shared, also in SharePoint or Teams, opens from its link.
- Not in it: live co-editing, a list of "Shared with me", browsing SharePoint sites, deleting or renaming files at the service.

Done when:

1. On a phone and a desktop, a person signs in, picks a folder, opens a plan of three files, edits it, and the other device shows the edit within a minute without a tap.
2. Two devices change different tasks, one of them offline: both changes are in the plan on both. They change the same field: the conflict view opens, and nothing is written until it is resolved.
3. A save cut off after any file, or whose answer is lost, followed by more typing, ends with every edit in the plan and no conflict with oneself.
4. No write replaces a version the app has not read. This is shown against the fakes for every write, and against the real services with the check of T33.
5. Each state of the table below is shown with its action, and edits survive a reload in every one of them.
6. No token is in localStorage, an address, a log or a message; each token goes only to its own service.
7. The first-load caps hold. A build without the two ids shows no trace of the services and has today's CSP.

#### What the services say, and what follows

| Subject | Documented | What we do |
| --- | --- | --- |
| Sign-in | Both support the code flow with PKCE and no secret: [Microsoft](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow), [Dropbox](https://docs.dropboxapi.com/dropbox-api/docs/oauth). Microsoft calls pop-ups less reliable and advises its own library | Full-page redirect and `fetch`, as for GitHub, without the relay. No library: the pattern exists here and size is short |
| Staying signed in, Microsoft | A page's refresh token ends [after 24 hours](https://learn.microsoft.com/en-us/entra/identity-platform/reference-third-party-cookies-spas), renewed or not. Then the page must visit the sign-in page, usually without typing | State "Sign in", edits kept, one tap there and back. Never a redirect by itself |
| Staying signed in, Dropbox | Short access tokens; a refresh token with `token_access_type=offline`. For page apps Dropbox [recommends no refresh token](https://docs.dropboxapi.com/dropbox-api/docs/oauth) | Kept by default, or for the session (decision 4) |
| Own files, Microsoft | [`Files.ReadWrite`](https://learn.microsoft.com/en-us/graph/permissions-reference) needs no admin by itself. The [app folder](https://learn.microsoft.com/en-us/graph/onedrive-sharepoint-appfolder) is smaller, but Microsoft advises against it when files are also used outside the app | `Files.ReadWrite` at sign-in |
| Shared, SharePoint, Teams | `Files.ReadWrite.All` needs no admin by itself, but Microsoft's [default policy](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-app-consent-policies) for new organizations excludes it from what users may approve | Asked for only when a person opens a shared folder |
| Unverified app | With [risk-based consent](https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview) on, users of other organizations cannot approve most unverified apps, even for their own files. Verification needs a partner account and an own domain | The sheet says "Your organization has to approve Mainspring" and gives a text to send to the admin |
| "Shared with me" list | [Deprecated](https://learn.microsoft.com/en-us/graph/api/drive-sharedwithme?view=graph-rest-1.0), without data after November 2026 | A pasted [sharing link](https://learn.microsoft.com/en-us/graph/api/shares-get?view=graph-rest-1.0), or a shortcut in the person's own files |
| Dropbox access | [App folder or the whole Dropbox](https://docs.dropboxapi.com/dropbox-api/docs/developer-resources/developer-guide). After 50 linked users, two weeks to get approval, else no new users; at most 500 before it | The whole Dropbox (decision 2) |
| Folder picker | Microsoft's is [a page in a frame or pop-up](https://learn.microsoft.com/en-us/onedrive/developer/controls/file-pickers/?view=odsp-graph-online), opened by a form post and with extra SharePoint tokens. Our CSP forbids it (`form-action 'none'`) | A small folder list of our own for both services |
| Changes, Microsoft | [Delta](https://learn.microsoft.com/en-us/graph/api/driveitem-delta?view=graph-rest-1.0) covers a whole drive; push messages need a server | List the plan's own folders |
| Changes, Dropbox | A cursor per folder; a [long poll](https://github.com/dropbox/dropbox-api-spec/blob/main/files.stone) on a third host | The cursor, on the same timer. No long poll |
| Limits | 429 or 503 with [`Retry-After`](https://learn.microsoft.com/en-us/graph/throttling). SharePoint: [listing costs 2 units](https://learn.microsoft.com/en-us/sharepoint/dev/general-development/how-to-avoid-getting-throttled-or-blocked-in-sharepoint-online); the smallest organizations have 1,250 units a minute per app | Two checks a minute cost 4 units for a one-folder plan: about 300 people at once there. All calls pause for `Retry-After` |
| Conditional write, Microsoft | `if-match` is documented for the [upload session](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession?view=graph-rest-1.0), not for the [simple upload](https://learn.microsoft.com/en-us/graph/api/driveitem-put-content?view=graph-rest-1.0), which replaces by default | A page may send `if-match` to both (preflight checked 2026-12-23). T33 tries both; the simple upload only if it refuses an old eTag on both account types |
| Conditional write, Dropbox | [`update` with `rev`](https://github.com/dropbox/dropbox-api-spec/blob/main/files.stone); `strict_conflict` also refuses when the file was deleted | `update`, `strict_conflict: true`, `autorename: false`; `add` for new files |
| Browser access, Microsoft | `/content` cannot be read from a page; the listing gives a [download address](https://learn.microsoft.com/en-us/onedrive/developer/rest-api/concepts/working-with-cors?view=odsp-graph-online) on another host, fetched without the token | As documented; that address is never stored or logged |
| Browser access, Dropbox | The [page for browser code](https://docs.dropboxapi.com/dropbox-api/docs/technical-reference/request-response-formats) puts the token in the address | Not allowed here. The headers are: both hosts answer our origin's preflight for `Authorization`, `Dropbox-API-Arg` and `Dropbox-API-Path-Root` (checked 2026-12-23). `Retry-After` cannot be read there, so the wait comes from the answer's text |

#### How the sync works

- **One behaviour for both services.** Two locations and two providers behind the interface that exists. What differs from GitHub and a folder is a small table of traits in place of the `github` boolean in `sync/core.ts`.
- **The base of the merge** is the text this device last read from or wrote to the service: `SyncBase.files`, with each file's version in `SyncBase.revision`, in this browser's IndexedDB. It is never at the service. So a save by an editor without the app is simply "theirs", and the base stays right.
- **`sending`.** Files are written one by one, with no transaction, and an answer can be lost. Before the first upload the app stores each
  text it sends, and keeps those that went out until a write is answered, at most five for a file. This closes a gap the folder path has: a
  save that landed unnoticed, then more typing, looks like a conflict with oneself. One attempt is not enough: an upload that was given up
  can arrive after the next one began. So a provider says with each failure which files went out (`WriteResult.sent`).
- **What arrived is asked, not guessed** (after T35's second review, 2026-12-24). At the next read `StorageProvider.held` asks the
  service's version history which of those texts the file has held since the base; the last of them is the new base, whole. Guessing it
  from the text went wrong for moved tasks and for changes a colleague had partly taken back. OneDrive lists each version's size and a
  [download address](https://learn.microsoft.com/en-us/graph/api/resources/driveitemversion?view=graph-rest-1.0), so only versions of the
  same length are read; Dropbox lists a [content hash](https://docs.dropboxapi.com/dropbox-api/docs/technical-reference/content-hash),
  so none are. A place without a history (it can be switched off for a work account) falls back to: a sent text is the base when merging
  it into theirs changes nothing. T33 tries both.
- **Undo in a shared plan** (T35's first review, 2026-12-23). Undo and Redo take back and bring back one's own edits only, as in other
  shared editors: a colleague's change is no undo step, or Ctrl+Z would take it back for everyone. One's own steps are moved to where
  their text is now; a step whose text the colleague changed since is dropped. To get a colleague's version back, use the service's own
  version history (`src/lib/workspace/history-remote.ts`). GitHub and a folder keep "Took changes" as a step.
- **Reading.** List, download, list again; if a version changed in between, read again, up to three times. So half of someone's save is rarely taken in; if it is, the next check brings the rest.
- **Writing.** List; if anything differs from the base, merge first. Then one conditional write per file: new files, changed includes, the main file last. The first refusal stops it, and the app reads, merges and goes on (up to four rounds, as for a folder). The new revision is that first list with the versions just written, so another person's change in between still shows at the next check.
- **When it checks:** on opening, on coming back to the page, when online again, before each save, and every 30 seconds while the page is visible and in use (every 2 minutes after 5 minutes without input), a little spread so that devices do not move in step. Never when hidden.
- **When it saves by itself:** 5 seconds after the last change, at least once a minute while typing, and at once when the page is hidden. The browser's store always comes first; if it refuses, nothing is sent and the app says so.
- **Errors.** A version with new engine errors is not sent by itself, so half-typed text does not break a colleague's plan. Save still sends it after a question. A merge that does not schedule is held until it does (build plan, "Merging plans safely"), with Export offered.
- **Names.** The folder is followed by its id, so it may be moved or renamed; files go by path. Two names that differ only in case are refused (`caseClash`), as are names OneDrive [does not allow](https://support.microsoft.com/en-us/office/restrictions-and-limitations-in-onedrive-and-sharepoint-64883a5d-228e-48f5-b3d2-eb39e07630fa), before anything is written.
- **Copies.** The desktop clients can leave a ["conflicted copy"](https://help.dropbox.com/organize/conflicted-copy). A new `.tjp` or `.tji` that no file includes is reported once ("Another copy is in this folder"), with Open for a `.tjp`. It is never merged by itself.
- **Large folders.** The walk stops at the limits of `PLAN_LIMITS`, and at 50 folders, and asks for a narrower folder. Later checks list only the folders that hold the plan's files.

#### Interfaces (T33, merged on 2026-12-23; the comments in the code are the contract)

```ts
// src/lib/storage/types.ts: two more kinds of Location and ProviderLocation
| { kind: 'onedrive'; account: string; drive: string; folder: string; name: string; autoSave?: boolean }  // ids, and the name to show
| { kind: 'dropbox'; account: string; folder: string; name: string; autoSave?: boolean }
// WriteResult 'moved': for these two some files may already be written (the comment says none)

// src/lib/storage/store-types.ts
interface SyncBase { /* as now */ readonly sending?: ReadonlyMap<WorkspacePath, readonly string[]> | null }  // texts
interface CloudCredential {              // in the `credentials` store beside GitHub's; no database upgrade
  readonly account: string;              // 'ms:…' or 'dbx:…'
  readonly kind: 'microsoft' | 'dropbox';
  readonly access: string; readonly expiresAt: number;
  readonly refresh: string | null; readonly scopes: readonly string[]; readonly name: string;
}

// src/lib/sync/traits.ts: what core, save, push and merge flows ask instead of `github`
interface PlaceTraits {
  readonly commits: boolean;             // github
  readonly network: boolean;             // github, onedrive, dropbox
  readonly checksMerge: boolean;         // github, onedrive, dropbox
  readonly autoSave: 'never' | 'opt-in' | 'on';  // github, folder, cloud
  readonly checkEveryMs: number | null;  // cloud only
}

// src/lib/storage/cloud/net.ts: one rule per host; anything else is refused
interface HostRule { readonly host: string; readonly token: boolean; readonly log: 'route' | 'host' }
```

- `storage/net.ts` stays GitHub's. It sends and reads JSON only and has no PUT. Its waiting and retry rules move to a shared file.
- A sharing link gives access, and Graph takes it inside the address. So the log has the route's name, never the path.
- `isCredential` in `storage/github/credentials.ts` skips other kinds, so cloud accounts do not appear among GitHub's.
- The refresh follows `storage/github/auth.ts`: one Web Lock per account, sent once, nothing stored after a sign-out.
- `state/sign-in-return.ts` gets the service's name. Microsoft's code lasts about a minute, so the exchange starts at once and does not wait for the plan or the engine.
- `AppState.githubAsk` also carries the cloud sheet's question, which saves a second mount in the first load.

#### What the person sees

The control, the panel and the conflict view stay as they are. Only the location line and a few sentences are new.

| State | Label | In the panel | Action |
| --- | --- | --- | --- |
| Synced | Saved | "Everything is saved." | None |
| Saving, reading | Saving…, Syncing… | The same | None |
| Not sent yet | 3 changes | "Saves by itself." | Save |
| Offline | Offline · 3 waiting | "You are offline. 3 changes are waiting to be sent." | None; sent when online |
| Service busy | Retrying · 3 waiting | "OneDrive asks us to wait." | None |
| Conflict | 2 conflicts | "OneDrive has changes to the same tasks." | Resolve conflicts… |
| Errors | Fix errors | "Not sent, because the plan has errors." | Show in text; Save anyway (not for a merge) |
| Signed out | Sign in | "Sign in to keep syncing." | Reconnect |
| No permission | No access | "This account cannot change this folder." or "Your organization has to approve Mainspring." | Use another account; Copy the request |
| Account full | Sync failed | "There is no room left there. Your text is safe in this browser." | Try again. Dropbox says `insufficient_space` (409, seen 2026-12-30); OneDrive 507 or `quotaLimitReached`: both are `quota`, and nothing is sent again by itself |
| Folder or main file gone | Sync failed | "The plan is no longer in this folder. Your text is safe in this browser." | Save again; Choose a folder |

- A main file that is missing is looked for once more after 10 seconds, because some editors delete and rename when they save.
- GitHub keeps Commit and a folder keeps Save with its opt-in; neither changes. Cloud plans have Save too, which sends at once.
- With an empty queue, offline now counts as synced (`push-flow.ts`). For the cloud it must show the waiting changes.
- "Open from OneDrive…", "Open from Dropbox…" and "Save to…" stand beside GitHub's entries. Settings lists the accounts, with Sign out.

#### What T33 tries first, with real accounts

The trial is a page of its own on the published site, `/mainspring/cloud-check/`, so it needs no computer and runs on an iPhone too. No page
links to it, and the app does not contain it. The person signs in there; it makes one folder, "Mainspring check", tries each write in it, and shows a
report to copy, without names, addresses or tokens. It is `scripts/cloud-check/`, and `pages.yml` adds it to the site.

| Question | If not |
| --- | --- |
| Does the simple upload refuse an old eTag, on a personal and a work account? | Upload session, and its hosts in the CSP |
| Does the history show a text that a save replaced, and may a page read it? Neither service says so for pages | The fallback above for that service; a lost answer can then look like a conflict with oneself |
| Which hosts serve downloads and uploads? The examples show `*.1drv.com`; for work accounts we expect `*.sharepoint.com` | The CSP lists what was seen |
| Does Dropbox accept the token and arguments as headers from a page, in Chrome and Safari? Chromium: yes for all six addresses the trial calls, asked from the published page with a token that is none (2026-12-29, `invalid_access_token`, readable). Safari on an iPhone: yes, with a real token; sign-in and its renewal work there too (2026-12-30) | 8b stops; the user decides |
| Does `Files.ReadWrite` open a shared folder? Microsoft's pages disagree for personal accounts | `Files.ReadWrite.All` is asked for |
| Do a colleague's shared folder and a team folder open with full Dropbox? | A path-root header, or named as a limit |
| Does the home-screen app on an iPhone come back from the sign-in page? | Dropbox can show a code to copy; for Microsoft the sheet says to use Safari |

#### What the user registers

Button names may differ a little. The redirect addresses are the same for both, with the last slash:
`https://jackhale98.github.io/mainspring/app/` and, for the trial, `https://jackhale98.github.io/mainspring/cloud-check/`. **Neither service's secret is needed; do not create or send one.**

**Microsoft** ([guide](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app); it asks for an Azure account with an active subscription):

- [ ] Sign in at `https://entra.microsoft.com` with a work account if you have one: an app registered with a personal account can never be verified.
- [ ] Entra ID, App registrations, New registration. Name: Mainspring.
- [ ] Supported account types: **Any Entra ID Tenant + Personal Microsoft accounts**. Register.
- [ ] Authentication: add both redirect addresses with the type **Single-page application** (not Web). Leave the token checkboxes off.
- [ ] API permissions, Microsoft Graph, Delegated: `Files.ReadWrite`, `Files.ReadWrite.All`, `offline_access`, `openid`, `profile`. The app asks for the second only when it is needed.
- [ ] Copy the **Application (client) ID** into the repository variable `PUBLIC_MICROSOFT_CLIENT_ID`.

**Dropbox** ([guide](https://docs.dropboxapi.com/dropbox-api/docs/get-started/tutorial/app-console)):

- [x] `https://www.dropbox.com/developers/console/apps`, Create app ("Mainspring Planner", 2026-12-29). Access: **Full Dropbox**. It cannot be changed later: the [developer guide](https://docs.dropboxapi.com/dropbox-api/docs/developer-resources/developer-guide) says to delete the app and create a new one.
- [x] Settings: add both redirect addresses. Leave **Allow public clients** on.
- [ ] Permissions: `account_info.read`, `files.metadata.read`, `files.content.read`, `files.content.write`. Save changes.
- [x] Copy the **App key**: it is the default of `PUBLIC_DROPBOX_APP_KEY` in `pages.yml`; a repository variable of that name goes before it.
- [ ] Before it goes live, not for the trial: Settings, Development users, **Enable additional users**. Until then only the owner's own account can connect. It allows 500 people, and within two weeks of the 50th the app must be sent in for approval.

Then run the "Pages preview" workflow again. Both ids are public. If the app moves to its own domain, the new address is added at both.

#### Tasks

| # | Task | Owner | Size | Files | Depends on |
| --- | --- | --- | --- | --- | --- |
| T33 | The trial above, kept as a check to run by hand before a release; then the interface PR | `engine-specialist`; main session with the user's accounts | M | `scripts/cloud-check/`, `storage/types.ts`, `storage/store-types.ts`, `sync/traits.ts` | The trial: the registrations. The interface: nothing |
| T34 | Calls, sign-in, refresh, credentials, CSP | `engine-specialist`; `reviewer` | M | `src/lib/storage/cloud/`, `state/sign-in-return.ts`, `scripts/astro-csp.mjs`, `scripts/ci/csp-check.mjs`, `pages.yml`, `ci.yml` | T33 |
| T35 | Traits in the sync core, `sending`, timer, saving by itself, offline without a queue | `grammar-specialist`; `reviewer` | L | `src/lib/sync/{core,controller.svelte,save-flow,push-flow,merge-flow,attach}.ts` | T33 |
| T36 | OneDrive provider and its fake | `engine-specialist`; `test-writer`; `reviewer` | M | `src/lib/storage/onedrive/`, `tests/fakes/onedrive/` | T34 |
| T37 | Dropbox provider and its fake | `engine-specialist`; `test-writer`; `reviewer` | M | `src/lib/storage/dropbox/`, `tests/fakes/dropbox/` | T34, T36 |
| T38 | The sheet (sign in, folders, link), chooser, states, accounts | `ui-builder` | L | `src/components/storage/CloudSheet.svelte`, `state/{plan-files-cloud,plan-chooser}.ts`, `sync/{panel,conflict-view}.ts`, `strings-cloud.ts`, `SettingsAccounts.svelte` | T35, T36 |
| T39 | Two devices, cut-off saves, every state, CSP, sizes | `test-writer`; `perf-a11y-auditor` | M | `tests/`, `scripts/js-sizes.mjs` | T38; again after T37 |
| T40 | Help ("one of three places" is no longer true), changelog, landing copy | `docs-writer` | S | `docs/help/`, `src/lib/landing-copy*.ts` | T38, T37 |

Order, at most two tracks: T33's interface and page; then T35, which needs no service; T34 once the trial has shown the hosts; then T36; then T38 and T39 (**8a live**); then T37 with its tests (**8b live**).
With Dropbox first (2026-12-25), T37 and T36 change places: T37 needs only T34, T38 and T39 follow it (**8b live**), then T36 with its tests (**8a live**).

#### Tests, sizes and risks

- **Tests.** The fakes can cut a write off after any file, lose an answer, change a file between two calls, and send 401, 403, 404, 409, 412, 429 and 503. A property test runs two devices with random edits, cuts and offline spells: every edit ends up in the text or in a conflict. Files saved by other editors (other line ends, a byte-order mark, delete and rename) are cases of their own. CI never reaches the real services. The WebKit skip list is full, so no new skips.
- **Sizes.** Visual has 608 bytes left and Text 2,255. Only the service's name in `sign-in-return.ts` and the choice of sheet may join the first load; new copy goes to `strings-cloud.ts`. The provider, sheet and sign-in chunks get caps from their first measurement. `attach` has under 1,000 bytes left, so the timer and traits need a higher cap or a chunk of their own. The whole-app guard rises by the measured size (decision 10).

| Risk | What we do |
| --- | --- |
| A write replaces someone's work | Only conditional writes; proved with real accounts before 8a and 8b |
| Work users cannot approve the app | Named in the sheet and the help; verification later, with an own domain |
| The page is closed in the middle of a save | `sending`, the main file last, and the rest at the next opening |
| Every project on `jackhale98.github.io` shares one browser store, so another page there could read the tokens | True for GitHub today; publish nothing untrusted there. An own domain ends it |

#### Differences from the build plan and earlier decisions

1. D2 and the storage table reuse Mycelium's modules. They are not in this repository, so this is our own code.
2. The storage table says "Graph delta listing". We list the plan's folders, because delta covers the whole drive.
3. ADR-0019 (amended) calls this "a short phase of its own"; here it is release 8 of Phase 5, and the gate waits for it.
4. ADR-0020 lets the page reach GitHub and the relay only. This adds hosts, some with a wildcard.

#### Decisions (user, 2026-12-23)

The user agreed with every recommendation.

1. **Microsoft:** the person's own files at sign-in; shared files (SharePoint, Teams) are asked for when someone opens one. Work accounts
   also need a wildcard such as `*.sharepoint.com` in the page's security policy, which makes that policy weaker than before.
2. **Dropbox:** the whole Dropbox. With an app folder a plan would have to live under `Apps/Mainspring`, away from the project's other
   files. The price: the sign-in page asks for more, and a stolen token would reach every file.
3. **It saves by itself** from the start, with a switch in the panel. A folder on the computer stays opt-in.
4. **People stay signed in to Dropbox,** as with GitHub, with "Only this session" as the other choice, although Dropbox advises page apps
   against it.
5. **OneDrive goes live first, then Dropbox, and the Phase 5 gate comes after both.** If Dropbox fails its trial, the gate does not wait
   for it.

### Release 9: Status notes (ADR-0029)

A person sets a task's status where the task is: On track, At risk or Need help, with a short note. Everyone sees which tasks need attention.

Done when:

1. "Status" in a task's details adds a note, and the newest shows first with older ones below it. Each can be edited and removed.
2. A task or group above the lowest level has a mark on the Gantt, the Plan tab, the board and My work. The level is the one native `tj3` reports.
3. An accepted update writes its status note without another step. The same reply taken in again writes nothing.
4. Two people's notes on one task are both there after a merge.
5. No date changes when a note is added. A plan without notes looks as it does today, with "Status" among the optional settings.

```
task walls "Walls" {
  effort 10d
  allocate bob
  journalentry 2026-12-24-14:00 "Waiting for parts" {
    author bob
    alert red
    details -8<-
      <nowiki>The supplier says two weeks.</nowiki>
    ->8-
  }
}
```

The first line of the note is the headline; the rest goes to `details`. A new note starts from the task's level now, because TaskJuggler takes a note without a level as the lowest, so a plain remark would clear a red. The newest note counts for a task; a group's own note counts when it is newest, of the same date, or worse than all its subtasks. A status without words uses its name as the headline. An author declared later in the text than the task cannot be named there: the entry is written without `author` and the name starts the headline.

**Waits:** notes on people and on the project, flags, trends, editing `alertlevels`, notes in exports.

### Release 10: Freeze (ADR-0029)

Past work stays where it is while the rest of the plan changes.

Done when:

1. "Freeze" beside the status date asks for a date, today unless changed and never later. It keeps all work before that day.
2. After a freeze, a leave in the past, a smaller effort and a new urgent task change nothing before the date, and new work starts on or after it.
3. The bookings written equal those of native `tj3 --freeze` for the same plan and date, apart from work recorded by hand
   and lengths TaskJuggler could not read back (ADR-0029 #6).
4. Tasks that are behind are listed with "Work left". Ticked ones change in the same edit.
5. The freeze is tried first. If it brings a new error, nothing is written; otherwise the sheet names the tasks that would move before
   the person confirms. One Undo gives the text back byte for byte.
6. The hard errors of a frozen plan have a way out from their message, and it leaves a plan that schedules.
7. Record work and accepted updates on a frozen day replace what was frozen for that person on that day.
8. Moving, renaming and deleting a frozen task keeps the bookings file right.
9. A person who wrote status notes can be deleted: their name goes in front of the headline, as for an author declared later. A task is
   not moved above the person a note of it names, as "Move to file…" already checks. (Added 2026-12-24 from the review of T43; the same
   places in the edit API change for T46.)

`plan.tjp`:

```
project p "Plan" 2026-01-05 +6m {
  now 2026-01-21
  trackingscenario plan
}
...
include "plan-bookings.tji"
```

`plan-bookings.tji`:

```
supplement resource team {
}
supplement resource ann {
  booking p.a 2026-01-05-09:00-+0000 + 8.0h,
          2026-01-06-09:00-+0000 + 8.0h { overtime 2 }
  booking p.b 2026-01-20-09:00-+0000 + 8.0h { overtime 2 }
}
```

This is native's text (T41, `tests/fixtures/freeze/`): a block for every person and group, even an empty one, in reading order; a person's work in time order, with a new `booking` at each change of task; the shortest decimal; the plan's offset (`-+0100`). It differs only where the order of people has to change for the hours to add up (ADR-0029).

**`length` and `duration` tasks with people** can shift when frozen, because a start without a date jumps to the first booking. T46 finds the text that holds them, with native as proof; what is left is caught by trying first. The `include` stays last in the main file: a freeze moves it down when something was added after it. A `now` in an included header file is changed there. The scenario is the one Record work writes to.

**Work left** is offered only for a task with no begun successor; otherwise the row says why not. Its value starts from the recorded progress. The new effort is what is booked plus what is left.

**Waits:** freezing one task or person, editing frozen days on the timeline, showing frozen work differently on bars.

### Release 11: Costs (ADR-0030)

Done when:

1. A plan without costs shows no cost field anywhere except "Costs" in Settings.
2. Turning costs on is one step and one Undo, and gives a plan native `tj3` accepts.
3. Cost and revenue of every task, and of every account and month, equal native reports to the cent, in each scenario.
   Two exceptions, where a native monthly report does not add up to its own total and ours does: the last month of a
   project that ends inside a month (native leaves out the project's last time slot), and the months after a clock change
   at midnight on a 1st (native's begin at 1:00).
4. A person's rate, a task's fixed cost and account, and a milestone's payment are set in their details.
5. Costs shows Actual, Remaining, At completion, Revenue and Balance, and Budget and Variance against a baseline that has costs.
6. No task costs 0 without a word: tasks with work and no account are listed.
7. A Microsoft Project file with rates or fixed costs opens with costs on, and its report says what was left out.

Turning costs on writes this directly after the project header, before people and tasks:

```
rate 400
account cost "Cost" {
  account labor "Labor"
  account other "Other"
}
account revenue "Revenue"
balance cost revenue
```

and in the tasks:

```
task build "Build" {
  chargeset labor
  task crane "Crane" {
    length 5d
    purge chargeset
    chargeset other
    charge 1200 onstart
  }
  task handover "Handover" {
    milestone
    purge chargeset
    chargeset revenue
    charge 9000 onstart
  }
}
```

- `chargeset` and `charge` go before a task's first subtask. `purge` is written only when something is inherited.
- An id already taken gets a number, as elsewhere.
- A top-level task with a `chargeset` anywhere inside it is left alone and listed if it has no cost account.
- The currency goes to `currency` in the project header.
- A fixed cost is an amount at the start, at the end, or per calendar day (not on a milestone). Payment is for milestones only.

**Layout.** On a desktop, Costs is an entry in the left bar, only while costs are on. On a phone it opens from the plan's menu; there is no sixth tab. It starts with the totals and the table by task; Accounts, People and Months are the other choices.

**Waits:** a cost column on the Gantt and the Plan tab, earned value, split chargesets, `credits` as a form, amounts per scenario, cost in exports, overtime rates, cost per use and materials from Microsoft Project.

### Releases 9 to 11: how they are built

#### Decisions (user, 2026-12-24)

1. The golden files are recorded once more, for schema v5, for all three together.
2. A freeze may write `trackingscenario` into the plan; nothing else does.
3. A freeze records past work as planned. Tasks that are behind are listed with "Work left", not ticked.
4. Rates are in the plan's text. The app says once, when costs are turned on, that everyone who can read the plan can read them.
5. Costs is in the left bar on a desktop, only while costs are on, and in the plan's menu on a phone.

#### What each part of the app gets

| Part | Status notes | Freeze | Costs |
| --- | --- | --- | --- |
| Details | Status row | Recorded work, as today | Rate, Cost, Fixed cost, Account, Payment |
| Gantt | Mark at the name | Status date line, as today | Waits |
| Plan tab | Mark | Freeze beside the status date | Waits |
| Board, My work | Mark, and Status in the opened card | Nothing | Nothing |
| Ask for updates | Reply becomes a note | Replaces frozen days | Nothing |
| Compare with a baseline | Nothing | Works as today | Budget and Variance, in Costs only |
| Microsoft Project import | Nothing | Nothing | Rate and fixed cost |

#### Engine result, schema v5 (`src/engine/protocol.ts`, `engine/bridge/serialize.rb`)

One change for all three. Both keys are absent when the plan has none, so other plans pay nothing and their goldens change in the version only. Freeze needs no new field: `bookings`, `recorded` and `trackingScenario` are there.

```ts
// ScheduleResult gains:
/** v5. Absent when the plan has no `journalentry`. */
journal?: JournalResult;
/** v5. Absent when the plan has no `balance` at its top level. */
costs?: CostsResult;

export interface JournalResult {
	/** `alertlevels`, least severe first. */
	levels: Array<{ id: string; name: string; color: string }>;
	/** In reading order. */
	entries: JournalEntryResult[];
	/** Task id to level id: Journal#alertLevel at the project's end. Only tasks above the first level. */
	alerts: Record<string, string>;
}
export interface JournalEntryResult {
	of: { kind: 'project' | 'task' | 'resource'; id: string };
	date: Minutes;
	headline: string;
	alert: string;
	author: string | null;
	/** As written in the plan (rich text source). */
	summary: string | null;
	details: string | null;
	flags: string[];
	source: { file: string; line: number } | null;
}

/** Amounts in `currency`, not rounded. `toDate`: up to `now`. */
export interface Amount {
	total: number;
	toDate: number;
}
export interface CostsResult {
	currency: string;
	costAccount: string;
	revenueAccount: string;
	/** The two accounts and all below them, in declaration pre-order. */
	accounts: Array<{ id: string; name: string; parent: string | null }>;
	/** Start of each calendar month in the plan's zone; the first is the project's start. */
	months: Minutes[];
	/** Active scenarios. */
	scenarios: Record<string, ScenarioCosts>;
}
export interface ScenarioCosts {
	/** Every task with an amount; a group has the sum of its subtasks and its own charges. */
	tasks: Record<string, { cost: Amount; revenue: Amount }>;
	/** Booked time times rate on tasks charged to the cost account. Leaf people only. */
	people: Record<string, Amount>;
	/** `byMonth` runs parallel to `CostsResult.months`; `credits` are included. */
	accounts: Record<string, Amount & { byMonth: number[] }>;
	/** Leaf tasks with booked work or a charge, and no cost or revenue account. */
	withoutAccount: string[];
}
```

- Tasks: `TaskScenario#turnover`'s formula, each group once: its own turnover and its subtasks' results. Months: the same, only for tasks active in the month (one that ends exactly at its start included) and for accounts they are charged to.
- People: `ResourceScenario#cost`'s formula (daily load of the booked slots times rate) for each task, times the task's share for the cost account.
- An account with `aggregate resources` is summed by TaskJuggler's own method.
- Native's own `cost` column for a person reads the person's `chargeset`, so it shows 0 here. The native proof is a test copy of the plan with `chargeset` on each person.

#### Edit intents (`src/lib/tjp/edit/types.ts`)

Handlers load with their view (`addHandlers`), as for bookings and baselines.

```ts
export interface StatusNote {
	/** On the timing resolution: '2026-12-24-14:00'. */
	readonly date: string;
	readonly headline: string;
	/** A level's id; null writes none. */
	readonly alert: string | null;
	readonly author: ResourceId | null;
	readonly details: string | null;
}
/** One booked stretch of one day, in epoch seconds. */
export interface FrozenItem {
	readonly task: TaskId;
	readonly start: number;
	readonly end: number;
}
export interface FrozenWork {
	readonly resource: ResourceId;
	readonly items: readonly FrozenItem[];
}
export interface FrozenStart {
	readonly task: TaskId;
	readonly start: number;
	readonly end?: number;
}
export interface FixedCost {
	readonly amount: string;
	readonly when: 'onstart' | 'onend' | 'perday';
}

// EditIntent gains:
| { type: 'addStatusNote'; task: TaskId; note: StatusNote }
/** `at`: the entry's statement, read in workspace version `basedOn` (ADR-0018). Its flags and summary stay. */
| { type: 'setStatusNote'; task: TaskId; at: SourceRange; basedOn: number; note: StatusNote }
| { type: 'removeStatusNote'; task: TaskId; at: SourceRange; basedOn: number }
/**
 * ADR-0029: keeps `work`, all of it before `until` without what is recorded by hand, in the plan's
 * bookings file (freeze.ts), and sets `now`, `trackingscenario` and the `include`. The file must be there
 * (`Workspace.addFile`). `work` is in the order it is written, everybody of the plan in it, and a person
 * twice where the hours of a task only add up in another order. `starts`: a task sized by length
 * or duration whose people began later than the task, with its start (epoch seconds); with its `end` too
 * where it is over and would run again from the date. Made by `planFreeze` from the text of version
 * `basedOn`: with any change of the text since, it is `target-changed`.
 */
| {
		type: 'freeze';
		/** The new status date, `2026-01-21`. */
		until: string;
		/** The tracked scenario. */
		scenario: string;
		work: readonly FrozenWork[];
		starts: readonly FrozenStart[];
		basedOn: number;
  }
/** Empties the bookings file and removes its `include` and a `trackingscenario` of the top scenario; `now` stays. */
| { type: 'unfreeze' }
/**
 * Removes recorded work, frozen or by hand; an interval over an edge is trimmed, one around both is split.
 * Null: any. `start` and `end` are dates; `end` is exclusive.
 */
| {
		type: 'clearBookings';
		of: { readonly task: TaskId | null; readonly resource: ResourceId | null };
		scenario: string | null;
		start: string | null;
		end: string | null;
  }
| { type: 'setUpCosts'; rate: string | null; currency: string }
/** Removes the `balance` line. */
| { type: 'turnOffCosts' }
| { type: 'setDefaultRate'; rate: string | null }
| { type: 'setFixedCost'; task: TaskId; cost: FixedCost | null }
| { type: 'setPayment'; task: TaskId; amount: string | null }
/** Null: back to the inherited account. */
| { type: 'setTaskAccount'; task: TaskId; account: string | null }
| { type: 'addAccount'; id?: string; name: string; parent: string }

export type BatchIntent = Extract<
	EditIntent,
	{
		type:
			| 'setAttr' | 'removeAttr' | 'addBooking'
			| 'addStatusNote' | 'freeze' | 'clearBookings';
	}
>;

// RefusalReason gains:
/** Freeze: the tasks are in `Refused.affects`; for `freeze-scenarios` the scenarios. */
| 'freeze-early'
| 'freeze-alap'
| 'freeze-effort-set'
| 'freeze-unreadable'
| 'freeze-scenarios'
/** Costs: the text has a form only the text can edit (split, several charges, one scenario). */
| 'cost-form'
| 'not-a-milestone'
```

- A person's rate is `setResourceAttr` with `rate`, which exists.
- The bookings file is made empty with `Workspace.addFile` before the edit, as the baselines file is.
- **Mentions.** Moving or deleting a task is refused today when a statement the index cannot read mentions its id. A note "Paint the walls" would block task `walls`, and `chargeset labor` a task `labor`. The index must not count `journalentry`, `account`, `charge`, `chargeset`, `credits` and `balance` as mentions of tasks. For bookings in the app's own file, the ids are changed in the same edit.

#### Tasks

| # | Task | Owner | Size | Depends on |
| --- | --- | --- | --- | --- |
| T41 | **Trial:** the limits below; native's exact freeze text; every text form above through native `tj3` | `engine-specialist` | S | Approval |
| T42 | **Interface, then v5:** types of result and intents merged first; serializer for journal and costs; golden plans `syn-29` notes, `syn-30` frozen, `syn-31` costs; goldens recorded once | `engine-specialist`, `fixture-maker`; `reviewer` | M | T41, question 1 |
| T43 | Status note edits, and the mentions rule | `grammar-specialist`; `reviewer` | M | T42's types |
| T44 | Status in details, marks | `ui-builder` | M | T42, T43 |
| T45 | Accepted updates become status notes | main session | S | T43 |
| T46 | `freeze`, `unfreeze`, `clearBookings`; ids that follow | `grammar-specialist`; `reviewer` with native | L | T42's types |
| T47 | Freeze sheet, status date, way out, Record work on a frozen day | `ui-builder` | M | T46 |
| T48 | Accepted updates on a frozen plan | main session | S | T45, T46 |
| T49 | Cost edits; `chargeset` for new top-level tasks | `grammar-specialist`; `reviewer` with native | L | T42's types |
| T50 | Settings, fields in details, Costs view | `ui-builder` | L | T42, T49 |
| T51 | Cost in baselines; Budget and Variance | main session | S | T50 |
| T52 | Rates and fixed costs from Microsoft Project | main session | S | T49 |
| T53 | End-to-end and property tests, with each release | `test-writer` | M | T44, T47, T50 |
| T54 | Sizes, speed and accessibility, with each release | `perf-a11y-auditor` | S | T44, T47, T50 |
| T55 | Help, changelog, landing copy, with each release | `docs-writer` | S | T44, T47, T50 |

Order, at most two tracks here beside release 8: T41, T42; then T43 to T45 (**release 9 live**); T46 starts once T43 is merged, then T47 and T48 (**release 10 live**); T49 starts once T46 is merged, then T50 to T52 (**release 11 live**). Costs do not need freeze: if T46 gets stuck, T49 goes first.

#### Limits of the trial (T41)

| Question | Limit | If it fails |
| --- | --- | --- |
| Costs on the two large goldens, with rates and accounts added | At most 10 % more engine time. **Measured: 3.8 % and 3.6 %** with the bridge's own sums (ADR-0030 #4) | Months are asked for when the Costs view opens. Then, only with native parity as proof, months are added up from booked time and rate |
| A frozen large plan against the same plan not frozen | At most 1.25 times the run. **Measured: 1.0 with 118 KB of bookings, 1.13 with 224 KB** | The user is told the size from which it slows down, before release 10 |
| Typing with a large bookings file open in the plan | No worse than the same plan not frozen (it said: no task over 50 ms at 4x CPU, which the largest golden misses without a freeze too). **Measured: the same** | The bookings file is indexed after the rest |
| The fast path (ADR-0010) on a frozen plan | Same result as a full run. **10 of 10 edits** | Frozen plans run in full |

#### Tests

- **Golden:** `syn-29`: notes on tasks, groups and people, two with one date, own `alertlevels`. `syn-30`: frozen with a leave, a smaller effort and a new task afterwards. `syn-31`: inherited, purged and split chargesets, every kind of charge, `credits`, two scenarios.
- **Property:** for each intent only the target changes, the file parses, no new engine errors, and Undo gives the bytes back. A note, turning costs on and a payment move no dates.
- **Native:** the freeze file against `tj3 --freeze`; amounts against `taskreport` and monthly `accountreport`.
- **Merge:** two notes on one task; two freezes; costs turned on twice.
- **End to end** on desktop, Pixel 7 and iPhone 14, one spec per release, with screenshots, axe and keyboard. No new WebKit skips.

#### Sizes

- **First load:** 367 bytes are left for Visual and about 2,000 for Text. Only two things may join it: the mentions rule, and one line that loads the marks and cost edits when a result has `journal` or `costs`. If they do not fit, something moves out. The caps stay.
- **Lazy chunks:** status, freeze and costs get one each, with copy in `strings-status.ts`, `strings-freeze.ts` and `strings-costs.ts`. Each cap comes from the first measurement. The caps of the details, work and record chunks have a few hundred bytes left, so new fields load from the new chunks.
- **Whole app:** 987,082 of 990,000 is used, so the guard rises with each release (decision 10).

#### Risks

| Risk | What we do |
| --- | --- |
| Freeze records work nobody did | The sheet says "as planned" and lists tasks that are behind |
| A frozen plan stops scheduling | The way out is a "Done when" line, tested with the error itself |
| The freeze file differs from native's | Compared byte for byte in T46 |
| Amounts differ from native's | TaskJuggler's formula, compared to the cent with native reports |
| Rates reach people who should not see them | Said when costs are turned on |
| Notes make long tasks hard to read in the text | One line for a short note; `details` only when there is more |

### Release 12: Reports, calendar and print (ADR-0031)

Agreed on 2026-12-26. It does not depend on release 8 and is built beside it, before the gate.

Done when:

1. "Reports" lists the plan's own reports under their names and the ready-made ones. A plan without reports shows the ready-made ones only.
2. A press shows the report; the plan's text and schedule do not change.
3. Every report of the golden plans and of TaskJuggler's examples equals native `tj3`'s, apart from internal numbers and times.
4. "Print or save as PDF" gives pages where no row is cut in two, wide ones on landscape, with the table's heading on each page.
5. "Download" gives one HTML file that opens without the app and without a connection, or the CSV.
6. "Add to plan" is one edit and one Undo, and native `tj3` makes the same report from it.
7. "Calendar" gives a file that Outlook, Google Calendar and Apple Calendar import, with each milestone on the day the app shows.
8. A report from a plan with scripts in it runs none of them, on screen and downloaded.
9. A report that takes long shows its progress and can be cancelled; the schedule and the views keep working after it.

**Where:** on a desktop in the left bar, on a phone in the plan's menu, like Costs. The Gantt's picture and CSV stay where they are.

**Waits:** export to Microsoft Project, a column picker for reports, sending a report by mail, reports in a language other than TaskJuggler's English, tooltips
in reports, time sheets and status sheets as forms.

| Task | What | Who | Size | Needs |
| --- | --- | --- | --- | --- |
| T56 | **Trial:** the two slow lookups; memory of a kept plan; print on a real iPhone, from the installed app too; the calendar file in the three calendars | `engine-specialist`; main session with the user | S | Approval |
| T57 | **Interface:** the request for a report, its answer, limits; the list of reports from the text | `engine-specialist` | S | T56 |
| T58 | Reports in the bridge, stylesheet in the bundle, the patch; compared with native | `engine-specialist`; `reviewer` with native | M | T57 |
| T59 | The ready-made definitions, and "Add to plan" | `grammar-specialist`; `reviewer` | S | T57 |
| T60 | The view, the closed frame, print rules, download | `ui-builder`; one review | M | T58, T59 |
| T61 | The calendar file and its choice | main session | S | T57 |
| T62 | End-to-end tests, sizes, speed, accessibility, security of the frame | `test-writer`; `perf-a11y-auditor` | S | T60, T61 |
| T63 | Help, changelog, landing copy | `docs-writer` | S | T60, T61 |

Limits: the first load does not change. 1,000 tasks at most 10 s for each ready-made report after the run; missing that goes to the user before T60.

**As built (2026-12-26):** T56 to T63 but for what needs real devices: print from an iPhone and from the installed app, and the calendar file in the three calendars. Reports
load with their view; the first load has only the way there (297 bytes, both caps hold, 311 left for Visual). On a desktop `G` then `R` opens them. ADR-0031 lists where
the result differs from its plan. Checked in `tests/engine/reports.native.test.ts` (187 reports against native), `tests/engine/reports-add.engine.test.ts`
and `tests/e2e/reports.spec.ts`.

**Decisions (user, 2026-12-26: every recommendation agreed):**

1. **Release 12 of this phase, before the gate, or Phase 6?** Recommended: here, beside release 8. It fills the time until the services are registered.
2. **PDF through the print dialog, without a library?** Recommended: yes. If printing from the installed app on an iPhone fails in T56, the app says to open the
   downloaded file and print that.
3. **Our own calendar file with events, milestones first?** Recommended: yes.
4. **Export to Microsoft Project now?** TaskJuggler can write its XML. Read back by our own import, one plan of 11 tasks kept every date; one of 13 kept 6, and
   the others moved by less than a day. Nobody has opened such a file in Project. Recommended: later, once somebody with Project has tried one.

## 3. Scope

### 3.1 In

Releases 1 to 12, and ADR-0022 (board and My work), ADR-0023 (tracking, scenarios, schema v4) and ADR-0024 (ask for updates) and ADR-0025 (the desktop layout) and ADR-0027 (import from Microsoft Project). ADR-0021 is accepted
with the details of 5.2. Release 8 (ADR-0028) is accepted. So are ADR-0029 (status notes and freeze) and ADR-0030 (costs). Release 12 (ADR-0031, reports, calendar and print) is accepted. The next free ADR number is 0032.

### 3.2 Already there, so not built again

- The status date line, and `now` in the project sheet (`ProjectSheet.svelte`, intent `setProjectAttr`).
- The progress handle, its keys and the progress fill on bars (Phase 2, action `progress`, R9).
- Dates, size and progress on the Plan tab's rows (T32). The filter shared by the Gantt and the Plan tab (T31).

### 3.3 Out

- What releases 9 to 11 list under **Waits**. Time sheets and earned value.
- Two-way sync between an issue and a task. Issue comments, milestones and projects, and labels other than "in progress"
  (ADR-0021 #7).
- GitLab, Forgejo and Bitbucket adapters. The interface allows them; GitLab storage does not exist yet, and Atlassian
  removed Bitbucket's issues (ADR-0021).
- Issues for a plan that is not on GitHub. Notifications of our own.
- Schedule difference between branches, or against a past version (Later in the plan).
- Custom columns, and work-in-progress limits on the board.
- Allocations, dependencies and tree changes per scenario. They stay text only (5.4).
- The grid view and other backlog items.

### 3.4 In v1 in the feature matrix, but in no phase's bullets

Renaming an id across files, iCalendar and PDF export, the shortcuts sheet, recent workspaces and the full plan picker.
They are **not** in this spec. They need a home in Phase 6 or their own decision; this spec does not move them.

## 4. TaskJuggler facts the design rests on

### 4.1 Progress

- `complete` is a number from 0 to 100 and "has no impact on the scheduler" (`TjpSyntaxRules.rb:6323-6341`). It is not
  inherited from a parent task (`Project.rb:257`). A derived scenario takes the value of its parent scenario unless it
  sets its own (`PropertyTreeNode.rb:455-477`).
- With no `complete`, TaskJuggler works one out **from the dates** (`TaskScenario.rb:2439-2474`): 100 when the task ended
  before `now`, 0 when it has not started, else the share done by then. So its reports call an unrecorded past task done.
- `gauge` compares the recorded value with that calculated one by exact equality (`TaskScenario.rb:2500-2531`). Nearly
  every running task is therefore "ahead" or "behind", even by a fraction of a percent.
- `now` is the plan's `now`, else the clock, on the hour (`Project.rb:90`). The engine returns it as `project.now`.

### 4.2 Bookings and projection

- A task with at least one booking gets no other work before `now`: its rest is planned from `now` on
  (`TaskScenario.rb:2137-2141`). This holds without a tracking scenario.
- `trackingscenario` puts that scenario **and all below it** in projection mode (`TjpSyntaxRules.rb:3364-3371`). Then no
  person is booked before `now` on any task, except through bookings (`TaskScenario.rb:1824-1827`, `944-950`). Writing it
  into a running plan without bookings moves all unrecorded past work to after today. `complete 100` does not prevent it.
- Scenarios below the tracking scenario may not have bookings of their own (`TjpSyntaxRules.rb:3423-3434`, `5989-5999`).
- A booking needs a leaf task that is no milestone and a person, not a group (`ProjectFileParser.rb:153-166`), and a
  forward-scheduled task (`TaskScenario.rb:2055-2058`). Two bookings of one person in one slot are an error.
- `sloppy` lets a booking span nights, weekends and leave without booking them (`TjpSyntaxRules.rb:530-555`).

### 4.3 Scenarios

- There is one top scenario, `plan` by default (`Project.rb:475`). The first `scenario` statement replaces it
  (`TjpSyntaxRules.rb:5173-5196`). Scenarios must be declared before `trackingscenario`.
- A value set in a scenario is copied to all below it **at that moment** (`PropertyTreeNode.rb:459-477`). A plain
  `effort` read after `actual:effort` overwrites it. So a prefixed statement must come after the last plain one. The
  edit API already keeps the mirror of this rule for plain values (`task-attrs.ts`).
- List attributes add up: `actual:depends` adds to the plan's dependencies and cannot remove one.
- All scenarios share the same tasks and people. A task added later is also in the baseline.

### 4.4 Custom attributes

- `extend task { reference Issue "Issue" }` in the project header declares an attribute. Its id must start with a capital
  letter, and declaring one twice is an error (`TjpSyntaxRules.rb:1297-1381`, `ProjectFileParser.rb:175-179`).
- A value is a string with an optional label: `Issue "https://…/issues/12" { label "#12" }`.
- **Each `extend` statement makes TaskJuggler rebuild its parser tables** (`TjpSyntaxRules.rb:3243-3245`). Before T9 our
  parser cache returned to the plain tables after each run (`engine/bridge/wasm/tj_parser_cache.rb`), so a plan with
  `extend` paid on every run. The Tutorial, a small plan with one `extend`, spent 550 to 800 ms of a 650 to 950 ms run on
  parsing (ADR-0010), and one build took 2.4 to 3.2 s on a cold WebKit worker (`tj_progress.rb`). That is too much for
  a link. T9 (2026-12-22) therefore adds to the kept tables only what the new attributes change, and takes it out again after
  the run. It replaces the first idea here, to keep the tables of the last `extend` set, which would still have cost a
  rebuild on the first run after a start and after the first link.

## 5. Interfaces

Each block is merged as types with a short contract before anything uses it.

### 5.1 Progress, columns and My work (`src/lib/work/`, ADR-0022)

```ts
export type BoardColumn = 'todo' | 'doing' | 'done';
export type LateMark = 'should-have-started' | 'overdue' | 'behind';

export interface WorkItem {
	readonly task: TaskId;
	readonly name: string;
	/** Names of the groups it is in, outermost first. */
	readonly path: readonly string[];
	readonly milestone: boolean;
	readonly start: Minutes | null;
	readonly end: Minutes | null;
	/** `complete` as recorded; null when the plan says nothing. */
	readonly recorded: number | null;
	readonly column: BoardColumn;
	readonly late: LateMark | null;
	/** People the engine booked, in resource order. */
	readonly people: readonly ResourceId[];
}
export type MineGroup = 'late' | 'now' | 'next' | 'later' | 'done';

/** Pure, over one result; leaf tasks only, in plan order. */
export function workItems(r: ScheduleResult, scenario: string): readonly WorkItem[];
export function columnOf(recorded: number | null): BoardColumn;
export function mine(
	items: readonly WorkItem[], person: ResourceId, now: Minutes, wt: WorkingTime,
): ReadonlyMap<MineGroup, readonly WorkItem[]>;
/** What a move writes; null when the card is already there. */
export function percentFor(to: BoardColumn, item: WorkItem): number | null;
```

**Columns.** Recorded progress picks the column; the status date marks what is late.

| Recorded `complete` | Column |
| --- | --- |
| none, or 0 | Not started |
| above 0 and below 100 | In progress |
| 100 | Done |

- **Why not use TaskJuggler's calculated value for tasks without `complete`:** time passing would move cards to Done with
  nobody having said so. Such a card stays in Not started and says "No progress recorded" (decision 2).
- **Late marks:** Not started and `start < now`: should have started. Not done and `end <= now`: overdue, which wins.
  `behind` arrives with release 4 (5.3).
- **`now` is the result's `project.now`,** never the browser's clock, so the board and the schedule agree. The heading
  says "As of 22 Dec", with "set in the plan" when it is. A plan without `now` is scheduled again when the app is
  looked at on a later day.

**What a move writes** (action `progress`, intent `setAttr complete`):

| To | Writes | Why |
| --- | --- | --- |
| Done | 100 | |
| In progress, from Not started | 5 | The smallest step the app has; the card opens on its progress so the real number is one tap away (decision 3) |
| In progress, from Done | 95 | The nearest value of that column, as the Gantt's keys do |
| Not started | 0 | Not a removal: without `complete`, TaskJuggler's reports would guess from the dates |

A milestone has only Not started and Done. R9 refuses milestones today, so `planProgress` gets 0 and 100 for them; In
progress is refused with a sentence. A task that is text only is refused as everywhere, with "Show in text".

**My work groups,** first match wins: done; late (any mark); now (`start <= now < end`, or In progress); next (starts
within ten working days); later. A task counts as a person's when the engine booked them on it. A task they are only
`responsible` for is not listed in this phase, and the empty state says what is counted.

**View state.** `View` gains `'work'`, `PhoneTab` gains `'work'`, and `WorkSegment = 'mine' | 'board' | 'issues'`. The
person of My work and the segment are remembered per plan in this browser (`lib/work/prefs.ts`, ADR-0008 #3). The filter
is the shared `app.ganttFilter`.

### 5.2 Issues (`src/lib/issues/`, ADR-0021)

The types and their contract are `src/lib/issues/types.ts` (T5, 2026-12-22). Against the first draft here: an issue has a
`status` (the board's column) in place of `open`, `about()` says whether the repository is public and has issues turned
on, and `closedLink()` leads to the closed issues past the ones the list reads.

- Failures are the storage layer's `StorageFailure` kinds (`offline`, `auth`, `permission`, `rate-limited`, …), so the
  existing words and Reconnect are used.
- It is **not** part of `StorageProvider` (ADR-0021 #5). The repository is the one the plan is in.
- **GitHub adapter** (`src/lib/issues/github.ts`): over `createGitHubApi`, `net.ts`, `auth.ts` and the credential store,
  as they are. New rows in `GITHUB_ENDPOINTS`: `GET` and `POST /repos/{owner}/{repo}/issues`,
  `GET` and `PATCH /repos/{owner}/{repo}/issues/{issue_number}`, `GET /repos/{owner}/{repo}/assignees`, the repository
  itself, two that put people on an issue and take them off, and four for the label (list, make, put on, take off), each with its shape in
  `schemas.ts` and `fits`, in the fake and in the drift test. `list` drops items with a `pull_request` key.
- A create is sent once and never retried: GitHub may have made the issue before the answer was lost.
- People and the label are put on and taken off one at a time, never sent as a whole list: someone else may have changed it.
- After a create or an assign, the answer's assignees are compared with what was asked (release 2, criterion 5).

**The link in the text.** Recommended: TaskJuggler's own custom attribute.

```text
project acme "Acme" 2026-01-05 +6m {
  extend task { reference Issue "Issue" }
}
task login "Fix the login page" {
  Issue "https://github.com/acme/app/issues/12" { label "#12" }
  effort 2d
  allocate ana
}
```

| Way | For | Against |
| --- | --- | --- |
| **`reference` attribute (recommended)** | Typed, one per task, moves with the task, merges as one statement, usable as a column in `tj3` reports | One line in the project header, and the parser cost of 4.4 |
| Inside `note` | No declaration | A person's own words; editing one would mean editing prose, and finding it a guess |
| A comment | No cost at all | TaskJuggler and its reports never see it, and nothing ties it to the task |
| `ticket` | | TaskJuggler 3.8.4 has no such keyword (none in `TjpSyntaxRules.rb`) |

**Reading:** any `reference` attribute on a task whose URL `parse` accepts for the plan's repository is a link, whatever
the attribute's id. **Writing:** uses a declared `reference Issue`; declares it when there is none; when `Issue` is
declared as another type, Add to plan is refused with a sentence.

**Issue to task:** title becomes the name, and the id follows as for any new task. The person is asked for a size, a
place and people. Without a size TaskJuggler would make it a milestone or refuse it, so the size is required. The body,
labels and dates are not copied. In a project under way the form also has "Not before", set to the status date, since
TaskJuggler would otherwise book the task in the first free time since the project started; it is left out where the group
already says when its tasks can start. With nobody chosen the size is a `length`, because an effort without people is an error;
where the group already has people, who work on every task in it, it is an effort and the form names them. Afterwards the plan owns dates and progress, and the issue owns discussion and
assignment. When they disagree ("Issue #12 is closed; the task is at 60 %") the app says so and changes neither.

**People.** A resource gets a login only when someone picks one:
`extend resource { text GitHub "GitHub" }`, then `GitHub "ana-dev"` on the person (decision 6). An assignee with a match is
proposed as the task's person. The signed-in login preselects "My work". The form offers to remember the match with a box
that is off; the person's details have the login as a field, and a task's details have its issue.

### 5.3 Engine result, schema v4 (ADR-0023)

One schema change for releases 4 to 6, so that the goldens are recorded once. Fields are only added.

```ts
interface TaskScenarioResult {
	/** TaskJuggler's calcTaskCompletion at `now`, in percent; null when it cannot say. */
	expectedComplete: number | null;
	gauge: 'ahead' | 'on' | 'behind' | 'unknown';
	/** Work the plan records (`booking`), apart from what the scheduler booked. */
	recorded: Array<{ resource: string; intervals: Array<[Minutes, Minutes]> }>;
	limits: LimitResult[];
}
interface AllocateItem {
	select: 'maxloaded' | 'minloaded' | 'minallocated' | 'order' | 'random';
	persistent: boolean;
	mandatory: boolean;
}
interface ResourceScenarioResult { limits: LimitResult[] }
interface LimitResult {
	kind: string; // 'dailymax', 'weeklymax', …
	minutes: number;
	interval: [Minutes, Minutes];
	resource: string | null;
}
interface ProjectInfo { trackingScenario: string | null }
```

- **Two passes in `serialize.rb`.** `calcCompletion` stores its result in `complete`, also on a group's children. Every
  `complete` is read before the first call, or tasks without one would gain one.
- **The badge** appears only on a task with a recorded value, and only when it is 5 points or more from the expected one
  (the step of the handle), because of the exact comparison in 4.1. It shows both numbers: "40 %, expected 55 %".
- The same change keeps golden parity: native and browser runs use the same serializer.

### 5.4 Edit intents (`src/lib/tjp/edit/types.ts`)

```ts
export type CustomValue =
	| { type: 'text' | 'richtext'; text: string }
	| { type: 'number' | 'date'; text: string }
	| { type: 'reference'; url: string; label?: string };
export interface CustomDecl { id: string; name: string; type: CustomValue['type'] }

// Release 3. `declare` writes the `extend` line in the same edit when it is missing.
| { type: 'setCustomAttr'; kind: PropertyKind; id: string; attr: string; value: CustomValue | null; declare?: CustomDecl }
// Release 3: `addTask` gains `people?: readonly ResourceId[]` and `custom?: readonly { decl: CustomDecl; value: CustomValue }[]`.

// Release 4
| { type: 'addBooking'; task: TaskId; resource: ResourceId; start: string; end: string; scenario: string | null }
| { type: 'removeBooking'; task: TaskId; booking: SourceRange; basedOn: number }

// Release 5: `setAttr` and `removeAttr` gain `scenario?: string` for effort, length, duration, start, end, complete, priority.
| { type: 'addScenario'; id: string; name: string; parent: string }

// Release 6
| { type: 'setAllocation'; task: TaskId; resource: ResourceId; alternatives: readonly ResourceId[]; select: string | null; persistent: boolean; mandatory: boolean }
| { type: 'setLimit'; of: PropertyKind; id: string; limit: string; value: string | null }
| { type: 'addShift'; id: string; name: string; hours: ReadonlyArray<readonly [Weekday, ReadonlyArray<readonly [string, string]>]> }
| { type: 'assignShift' | 'removeShift'; resource: ResourceId; shift: string; start: string; end: string }
| { type: 'setLinkEnds'; task: TaskId; target: TaskId; from: 'start' | 'end'; to?: 'start' | 'end' }
```

- **Refusals** reuse today's reasons, plus `inherits-bookings` (a scenario below the tracking scenario) and
  `not-in-scenario` (an edit this phase does not write per scenario).
- **Bookings** are written in the task, as the manual advises, one line for a run of days:
  `booking ana 2026-02-02 - 2026-02-04 { sloppy 2 }`. A booking after `now` is refused, as is an overlap with another one.
- **Prefixed values** go after the last plain statement of the same family, supplements included (4.3).
- **`addScenario`** on a plan without scenarios writes both, keeping the id `plan`:
  `scenario plan "Plan" { scenario actual "Actual" }`, before any `trackingscenario`.
- The app writes `trackingscenario` only with a freeze (ADR-0029 #7). A plan that has one is respected: bookings go to it.

### 5.5 Scenario data for the views (`src/lib/schedule/scenarios.ts`)

```ts
/** finish.ts. The scenario on screen: the person's choice when it is active in this result, else `finishScenario`. */
export interface ShownResult extends ScheduleResult { readonly shown?: string }
export function shownScenario(r: ShownResult): string | null;
/** ScheduleRunner: shows another scenario of the results on screen and of those to come. */
show(scenario: string | null): void;

export interface TaskDiff {
	readonly task: TaskId;
	readonly a: { readonly start: Minutes | null; readonly end: Minutes | null };
	readonly b: { readonly start: Minutes | null; readonly end: Minutes | null };
}
/** Every task, groups included, whose start or end is not the same minute; plan order. */
export function compareScenarios(r: ScheduleResult, a: string, b: string): readonly TaskDiff[];
```

- About a dozen modules call `finishScenario` today (the Gantt's model, inspector, people, health, calendar and
  others). The views move to `shownScenario` in one PR with no visible change, before the switcher.
- As built (T14, 2026-12-23): the choice goes **with the result**, not beside it as a second argument. The runner gives every
  view the result as a new object with `shown`, so nothing can be drawn from two scenarios at once, and what is kept per
  result is made again after a switch. `shown.test.ts` compares every view with the same schedule that has only that
  scenario.
- The commit message keeps `finishScenario`: a choice in one browser must not change what others read.
- `ActionContext` gains `scenario`. While a derived scenario is shown, size, dates and progress are written with its
  prefix. Moves write `start`, not a gap. Links, people and tree changes say "(also in baseline)" and go to the
  plain text; the ones TaskJuggler cannot undo per scenario are refused.
- The baseline is the **parent** of the shown scenario. Ghost bars and the compare list use it by default.

## 6. Layouts

| Piece | Phone | Desktop |
| --- | --- | --- |
| Entry | A fifth tab, "Work", with the segments My work, Board, Issues (decision 4) | "Work" in the view switcher, same segments; the Text and Split modes stay |
| Row or card | One line: name, then date or late mark. A tap opens it in place, with its group, people, progress and actions right under the finger | A card with name, group, people's initials and date |
| Board | Three columns of cards, one at a time with the edge of the next, swiped (user, 2026-12-22: it must look like a kanban board). Buttons: Start, Done, Not started, and a progress stepper | Three columns side by side; drag a card, or use its keys and menu |
| Task details | "Open details" in the opened row opens the existing sheet | The existing side panel beside the board: fields open, label beside value |
| New issue | The title in the list, in place, as adding a task on the Plan tab; assign and text after it | The same, with the fields in the side panel |
| Add to plan | A form in place under the issue (user: things open where the finger is): Size, Person, Where, Not before | The same, under the row or in the card |
| Compare | A list: name and the shift in days; a tap opens both dates | The list in the side panel, ghosts in the chart |

- Space between outlined things, no groups of pills, 44 px targets, fields at 16 px or more (polish 18).
- On the phone's board a finger scrolls the column and swipes to the next; held for a moment on a card, it drags the card (user, 2026-12-22). The buttons do the same.
- People are shown by initials (`gantt/avatar.ts`), not host pictures: those would need another host in the page's policy.
- Progress controls say once: "Progress is recorded. It does not move dates; recording work does."
- No existing control is removed.

## 7. Storage and permissions

- **GitHub App:** no change. Issues read and write is asked for since 2026-12-22. An installation without it (an earlier
  approval) shows in `permissions` of `/user/installations`; the list links to GitHub's page to approve.
- **A pasted token** needs Issues read and write as well. The sign-in copy says so, as optional.
- **The relay and the page's policy** do not change: issue calls go from the page to `api.github.com`.
- **Cache:** a separate IndexedDB database, `mainspring-issues`, per account and repository: at most 500 issues, bodies
  cut at 2,000 characters. It is deleted at sign-out, and never committed. The plan database keeps its version.
- **Preferences** in this browser, per plan: segment, person of My work, shown scenario.
- **The last-schedule cache** (ADR-0015) is keyed by engine build, so schema v4 needs no migration there.
- **Public repositories:** issues are public. The first create on one says so.
- **Text from issues is untrusted.** It is shown as plain text. A title goes into the plan only through the edit API,
  which refuses `${`, `$(` and line breaks (`unsafe-text`); the form then asks for another name.

## 8. Tasks

Owners as in ADR-0019 #17: issue host and engine to `engine-specialist`, edit API and sync to `grammar-specialist`.
Every UI task ships unit tests, an e2e spec and phone screenshots with it.

| # | Task | Owner | Files | Depends on |
| --- | --- | --- | --- | --- |
| T1 | ADR-0022, ADR-0021 accepted, ADR-0019 amended if decision 1 says so | `docs-writer` from the answers | `docs/decisions/` | Decisions 1 to 6 |
| T2 | Interface PR: 5.1 types and contract, `View`, `PhoneTab`, prefs | `ui-builder` | `src/lib/work/types.ts`, `src/lib/work/prefs.ts`, `state/selection.svelte.ts`, `state/app.svelte.ts` | T1 |
| T3 | Columns, late marks, My work groups; milestones in `planProgress` | `ui-builder` | `src/lib/work/{columns,items,mine}.ts`, `lib/gantt/intents-time.ts` | T2 |
| T4 | The Work view: shell, My work, Board, entry on every layout | `ui-builder` | `src/components/work/{WorkView,MyWork,Board,WorkRow}.svelte`, `strings-work.ts`, `TabBar.svelte`, `ViewSwitcher.svelte`, `App.svelte` | T3 |
| T5 | Interface PR: 5.2 types, endpoints and shapes | `engine-specialist` | `src/lib/issues/types.ts`, `storage/github/{endpoints,schemas,api}.ts` | T1 |
| T6 | GitHub adapter, cache; the fake and drift test alongside | `engine-specialist`; `test-writer` | `src/lib/issues/{github,cache}.ts`, `tests/fakes/github/` | T5 |
| T7 | Issues: list, new, assign, close, and the states without permission or connection | `ui-builder` | `src/components/work/Issue*.svelte`, `strings-issues.ts`, `strings-github.ts` | T4, T6 |
| T8 | `setCustomAttr`, `addTask` with people and custom values | `grammar-specialist`; `reviewer` with native `tj3` | `src/lib/tjp/edit/custom-attr*.ts`, `task-tree.ts`, `types.ts` | T1 |
| T9 | Add an `extend` set to the kept parser tables instead of rebuilding them; timings before and after | `engine-specialist`; `reviewer` | `engine/bridge/wasm/tj_parser_cache.rb` | None |
| T10 | Links: reading, "In plan", Add to plan, a person's login, the link in task details, "Closes #12" | `ui-builder`; `grammar-specialist` for the message | `src/lib/issues/links.ts`, `components/work/AddToPlan.svelte`, `lib/inspector/rows.ts`, `lib/sync/commit-message.ts`, `CommitSheet.svelte` | T7, T8, T9 |
| T11 | ADR-0023; schema v4 contract, serializer, new golden plans, one recording | `engine-specialist`; `fixture-maker`; **user** approves the recording | `src/engine/protocol.ts`, `engine/bridge/serialize.rb`, `engine/golden/` | Decisions 7 to 9 |
| T12 | `addBooking`, `removeBooking` | `grammar-specialist`; `reviewer` | `src/lib/tjp/edit/bookings*.ts`, `index/types.ts` | T11 contract |
| T13 | Badges, status date control, Record work on the lanes | `ui-builder` | `src/lib/work/items.ts`, `lib/gantt/paint/bars.ts`, `components/resources/Lanes.svelte` | T11, T12 |
| T26 | Desktop step 1: the left bar, the top bar, the panel with a selection, the Gantt's table | Main session; one review | `src/components/App.svelte`, `app/`, `people/`, `gantt/` | T13 |
| T27 | Desktop step 2: Settings, details, People as one table, one row of tools | Main session; one review | `src/components/inspector/`, `resources/`, `calendar/`, `workload/` | T26 |
| T23 | Interface PR: the link's format, `ask`, `reply` and the round's store; limits and a fuzz test; several intents as one edit | Main session; `reviewer` | `src/lib/updates/{types,codec,round}.ts`, `src/lib/state/edits*.ts` | T12, T13 |
| T24 | The page `/update/`: the tasks, the answers kept, Send back | `ui-builder` | `src/pages/update/`, `src/components/updates/` | T23 |
| T25 | Ask for updates, the review of a reply, one edit | `ui-builder`; `reviewer` | `src/components/updates/`, `src/lib/updates/apply.ts` | T23 |
| T14 | `shownScenario` in every view, no visible change | `ui-builder` | the callers of `finishScenario` | T11 |
| T15 | `addScenario`, `scenario` on `setAttr` and `removeAttr` | `grammar-specialist`; `reviewer` | `src/lib/tjp/edit/{scenarios,task-attrs,task-attrs-timing}.ts` | T11 contract |
| T16 | Switcher, Start tracking, ghosts, compare list | `ui-builder` | `src/lib/schedule/scenarios.ts`, `components/scenarios/`, `lib/gantt/{model,preview}.ts` | T14, T15 |
| T28 | `deleteScenario`, `renameScenario` | `grammar-specialist`; `reviewer` | `src/lib/tjp/edit/scenarios-manage.ts` | T15 |
| T29 | Baselines: the file's format, snapshot, compare, intents, ids that follow a move | Main session; `reviewer` | `src/lib/baselines/`, `src/lib/tjp/edit/baselines.ts` | T16 |
| T30 | Compare with, set and manage baselines and scenarios, days on the bars | Main session; `reviewer` | `src/components/scenarios/`, `src/lib/state/`, `src/lib/gantt/` | T28, T29 |
| T17 | Allocation, limit, shift and link-end intents | `grammar-specialist`; `reviewer` | `src/lib/tjp/edit/{allocation-options,limits,shifts,deps-links}.ts` | T11 contract |
| T18 | Their controls, caps in the workload, custom fields, placeholders | `ui-builder` | `components/inspector/`, `components/workload/`, `lib/inspector/rows.ts` | T17, T8 |
| T31 | Read Project's XML, turn it into a plan and a report; fixtures, a fuzz test, native `tj3` | `grammar-specialist`; `reviewer` | `src/lib/import/msproject/` | T17 |
| T32 | The import: where it is found, the report, the message for an `.mpp` | `ui-builder`; `reviewer` | `src/components/import/`, `src/lib/strings-import.ts` | T31 |
| T19 | E2E, fidelity families, two-device case with links | `test-writer` | `tests/` | With each release |
| T20 | Performance and accessibility pass | `perf-a11y-auditor` | specs and fixes | Each release's UI |
| T21 | Help pages, changelog, landing copy ("Progress board" leaves "coming") | `docs-writer` | `docs/help/`, `src/lib/landing-copy*.ts` | Each release |
| T22 | Gate evidence | Main session, `test-runner` | `docs/phases/phase-5-gate.md` | All |

## 9. Order of work

At most three tracks. An interface is merged before its consumers start.

| Step | Track A (UI) | Track B (engine and hosts) | Track C (edit API) | Goes live |
| --- | --- | --- | --- | --- |
| 1 | T2, T3, T4 | T5, T6 | T8 | **Release 1** after T4 |
| 2 | T7 | T9 | T8 finished | **Release 2** after T7 |
| 3 | T10 | T11 contract, then serializer | T12 once the contract is merged | **Release 3** after T10 |
| 4 | T13 | T11 recorded | T15 | **Release 4** after T13 |
| 4d | T26, then T27 | | T13 finished | **Release 4d**, after each step |
| 4a | T23, then T24 and T25 | | T27 finished | **Release 4a** after T25 |
| 5 | T14, T16 | | T17 | **Release 5** after T16 |
| 5b | T29, then T30 | | T28 (T17 goes on beside it) | **Release 5b** after T30 |
| 6 | T18 | | fixes | **Release 6** after T18 |
| 7 | T32 | | T31 | **Release 7** after T32 |
| 8 | T38 | T33, T34, T36, T37 | T35 | **Release 8a** (OneDrive) after T39, **8b** (Dropbox) after T37 |
| 9 | T44, T45 | T41, T42 | T43 | **Release 9** (status notes) after T45 |
| 10 | T47, T48 | | T46 | **Release 10** (freeze) after T48 |
| 11 | T50, T51, T52 | | T49 | **Release 11** (costs) after T52; then the gate |

- The board and issues come first because they need no engine change: `complete`, dates and `now` are in schema v3.
- After release 1 the user tries the board on a phone before T7's layout is fixed.
- Each release records its evidence in the gate file. There is one gate, at the end.
- Release 8 waits for the user's registration at Microsoft and runs beside 9 to 11. The gate comes after all of them.

## 10. Tests

- **Unit:** the column rule at 0, 0.5, 99.9, 100 and none; late marks one minute either side of `now`; each My work group;
  every issue call against the fake with 401, 403, 404, 410, 422, 429 and no network; `parse` against look-alike URLs.
- **Property (fidelity families):** `setCustomAttr`, `addTask` with a link, bookings, prefixed attributes, `addScenario`,
  allocation options, limits, shifts, link ends. For each: only the target changes, the file still parses, and no new
  engine errors. For a prefixed edit also: **the baseline's dates are identical before and after.**
- **Engine:** a moved card leaves all dates as they were; a booking gives exactly its days; the parser-table cache runs
  all goldens shuffled with plans that have different `extend` sets in between, since it must never leak one into another.
- **Golden plans, new:** `reference` and other custom attributes on tasks; progress with and without `complete`, on
  groups and milestones; prefixed values before and after plain ones; persistent and mandatory with alternatives;
  limits with a period. Shifts, limits, scenarios, tracking and select modes have plans already (01 to 06, 15).
- **Merge:** two devices each add a first link: one `extend` line remains. Two different links on one task: a conflict.
- **End to end** on desktop, Pixel 7 and iPhone 14: one spec per release, axe in light and dark, keyboard only. The
  WebKit allowlist is full (6 of 6), so no new skips. CI never reaches the real GitHub.

## 11. Budgets

- **First load:** the caps, Visual-first 365,000 and Text-first 480,000 bytes gzip (360,000 and 470,000 until release 5;
  user, 2026-12-23) (345,768 and 459,003 on
  2026-12-22). Only the new tab, the view's entry and `shownScenario` may join it.
- **Lazy chunks,** each with a cap in `scripts/js-sizes.mjs`, to be set from the first measurement: `work`, `issues`,
  `add-to-plan`, `scenarios`, and the depth controls apart from `task-details` (cap 12,500, 11,483 used).
- **Schema v5** adds at most 10 % engine time on the two large goldens with costs on, and nothing measurable without.
- **Whole app:** 801,097 of 810,000 is used, so the guard must rise (decision 10).
- **Board and My work:** no task over 50 ms at 4x CPU on `gantt-500`; long lists draw only what is on screen.
- **Engine:** v4 adds at most 10 % to the engine's time on the two large goldens (the target ADR-0014 used). A second
  scenario is a second schedule; its cost is measured and told to the user before release 5 goes live.
- **No new runtime dependency** is planned.

## 12. Risks

| Risk | Effect | What we do |
| --- | --- | --- |
| People expect "Done" to move dates | They lose trust in the plan | The sentence in section 6; recording work is offered beside it |
| `extend` slows every run | A link makes the plan feel slow | T9 comes before T10, with a measured criterion. If T9 fails, the user decides between the cost and a comment |
| The table cache leaks one plan's attributes into another | Wrong parse | The original tables come back before each parse; compared state by state with TaskJuggler's own rebuild, shuffled goldens, `reviewer` with reproduction |
| A plain edit after a prefixed one overwrites it | The Actual scenario changes silently | One placement rule in the edit API, both ways, with property tests |
| People edit the baseline by mistake | The comparison means nothing | The shown scenario is named beside the Gantt and in each undo label |
| New tasks appear in the baseline too | The comparison is incomplete | Said in Start tracking; TaskJuggler shares tasks among scenarios |
| Assignees dropped, or issues on a public repository | A person is not told, or text is public | Compare the answer; warn on the first create |
| A fifth phone tab is tight at 320 px | Cut labels | Tested at 320 px in T4 before anything builds on it |
| The phase is large | Late value | Six releases; the first three do not wait for the schema |

## 13. Gate acceptance criteria

Copied word for word from the build plan:

> Gate: golden plans for each feature schedule identically to native; scenario compare lists every task whose dates differ.

| Criterion | How it is shown |
| --- | --- |
| "golden plans for each feature schedule identically to native" | `npm run test:golden` in CI on the gate commit, with a table in the gate file naming the golden plan of each feature: status date, `complete`, bookings, scenarios, alternatives, select modes, mandatory, limits, shifts, custom attributes |
| "scenario compare lists every task whose dates differ" | A test over every golden plan with two or more scenarios: the list equals an independent comparison of the committed **native** outputs. An e2e run shows the same list on desktop and both phones |

The plan's bullets, word for word:

| Bullet | Release |
| --- | --- |
| "Status date, `complete` handles, bookings on the resource timeline, ahead/behind badges." | 4 (handles since Phase 2) |
| "Scenario switcher and compare overlay; baseline ghost bars." | 5 |
| "Allocation alternatives, select modes, mandatory, limits, shifts, custom attributes from `extend`." | 6 |

Releases 7 to 11 have no bullet in the build plan; their evidence is the "Done when" lines.

The gate file also has the criteria of section 2, screenshots on desktop and phones, sizes and timings.

## 14. Conflicts, and what is not verified

**Conflicts with the plan, flagged and not settled here**

1. **Issues, My work and the board are not in the build plan.** They come from the user (2026-12-17 and 2026-12-22). The
   release table is "the contract", so ADR-0021 and ADR-0022 must be accepted first.
2. **OneDrive and Dropbox** were to land before Phase 5 (ADR-0019 #1). They are release 8 (decision 1).
3. **`docs/backlog.md`** lists the board after v1 and lets each plan choose its columns. The user's later decision
   (Phase 5, columns from progress) replaces it; that row should be removed.
4. **"TaskJuggler scenarios as baselines"** works only if later edits go to a child scenario. A copy of all dates as a
   scenario would need `start` and `end` beside `effort`, which TaskJuggler refuses (`task_overspecified`,
   `TaskScenario.rb:373-380`). Decision 7 follows the plan in the form TaskJuggler supports.
5. **Placeholders, limits as caps and link ends** are in the v1 matrix, and Phase 3 left the first two to this phase, but
   none is in its bullets. They are in release 6.
6. **Status notes, freeze and costs** are v1.x in the build plan, and freeze is "after v1" in its open questions. The user moved them
   forward on 2026-12-24. The plan's cost column waits, and its `startcredit` is `credits` in TaskJuggler 3.8.4.

**Not verified**

- **Checked on 2026-12-22 with native TaskJuggler 3.8.4** (main session): one plan with the `reference` link, the login on
  a person, a nested "Actual" scenario with a prefixed effort, `complete 0` and a `booking` with `sloppy 2` schedules
  without a message, and the two scenarios end on different days. Nothing else was run for this draft. T8, T11, T12, T15 and T17 each check their text form with native `tj3`
  first. ADR-0021 records that the `reference` form was checked on 2026-12-22.
- How much T9 saves, and what the second scenario and v4 cost.
- The permission for listing assignees: GitHub's pages name Issues or Pull requests, read. Tried on the real site in T6.
- What ADR-0021 says about GitLab, Forgejo and Bitbucket was not checked again.
- Which token permissions GitHub reports for an app installed before a permission was added.

Sources for GitHub: [issues](https://docs.github.com/en/rest/issues/issues),
[assignees](https://docs.github.com/en/rest/issues/assignees),
[app permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps).

## 15. Decisions (user, 2026-12-22)

The user agreed with every recommendation below.

1. **OneDrive and Dropbox: before this phase, as ADR-0019 says, or later?** Recommended: after release 3, as their own
   short phase. You asked for task management first, and it does not depend on them.
2. **A task with no recorded progress whose dates have passed: which column?** Recommended: Not started, marked overdue
   and "No progress recorded". TaskJuggler's own reports would call it done, but nobody has said so.
3. **What does moving a card to In progress write?** Recommended: 5 %, the smallest step, with the progress control open
   for the real number. Any higher figure would claim something nobody entered.
4. **Where do My work, Board and Issues live?** Recommended: a fifth phone tab, "Work", and "Work" in the desktop's view
   switcher. Inside the Plan tab they would be a second tap away each time.
5. **May "Add to plan" add one line to the project header** (`extend task { reference Issue "Issue" }`) so that the link is
   real TaskJuggler data? Recommended: yes, once T9 has removed most of its cost to each run.
6. **May a person's GitHub login be written in the plan's text** when someone matches them? Recommended: yes, only when
   asked. Everyone who can read the repository can read it, but the match then works for the whole team.
7. **Is the baseline the plan as it stands, with later changes going to a scenario "Actual"?** Recommended: yes. It is
   how TaskJuggler does it and adds one statement, but tasks added later appear in both.
8. **Should the app ever write `trackingscenario`?** Recommended: no. It would move all past work without bookings to
   after today; recording work does not need it, and plans that have it keep it.
   Changed by ADR-0029: a freeze writes it.
9. **May the golden files be recorded again, once, for schema v4?** Recommended: yes, on Ruby 3.4.1 as on 2026-12-22,
   after a check that every existing field is unchanged.
10. **May the whole-app size guard rise from 810,000 bytes with each release's measured size?** Recommended: yes, with the
    reason written beside it as before. The two first-load caps stay as they are.
