# Changelog

All notable changes to Mainspring are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Unreleased

### Added

- Plans are kept in this browser. Each change is saved a moment after you make it, and the plan
  is still there after a reload.
- A plan can live in a folder on your computer (Chrome and Edge on a computer). Save writes the changed files,
  and a setting saves them automatically.
- Open files and import a folder as a copy, in any browser. Export a plan as `.tjp`, or as a
  `.zip` when it has more than one file. On iPhone and iPad, Export uses the share sheet.
- GitHub: sign in with a token, or with the GitHub app where the build has a sign-in relay, choose a repository, branch and folder,
  and open a plan from it.
- Commit a plan to GitHub as one commit. The commit message is written from the change to the
  schedule, and you can edit it. A commit is checked by the scheduler first.
- A commit made offline waits in a queue and is sent when you are back online.
- Save to GitHub saves a plan that is only in this browser into a folder of a repository that has no plan in it yet.
- Pulling changes from GitHub merges them with your text, file by file and task by task.
- Fixed: when two people had added the same task, dependency or value, the merge could lose a comment that one of them wrote above it.
- A conflict view shows the changes side by side, and offers Keep mine, Take theirs, Edit, and
  Keep both where both can stay. It can also download both versions as a `.zip`.
- A merge that makes the schedule show new errors or warnings waits for your review. A new error
  must be fixed before the commit.
- New file in the file switcher adds a `.tji` file to the plan and includes it in the plan.
- Files that no `include` line reads are marked "Not included". Nothing is deleted.
- Import from Microsoft Project: choose a plan that Project saved as XML. Before it opens as a copy, a report lists the
  tasks whose dates differ, and what was left out or changed.
- Copy the Gantt as an image, and export the tasks as CSV.
- Work: a tab on a phone, and a view beside the Gantt on a desktop. My work lists one person's tasks as late, now, next,
  later and done. The Board shows every task by its recorded progress: not started, in progress and done. Move a card with
  its buttons, by dragging it (on a phone,
  hold it first), or with Shift and an arrow key. A phone shows one column at a time; swipe for the next. A move records progress and changes no date.
- Issues: for a plan in a GitHub repository, Work also shows the repository's issues, as a list or as a board. Add,
  assign, start and close an issue there. "In progress" is a label in the repository. The last list is kept for when you
  are offline.
- Add to plan: an issue becomes a task with a size, a person and a place, linked to the issue. The issue then says
  "In plan" and leads to its task, and a commit that finishes the task can close the issue. A person's GitHub name can be
  kept in the plan, so that their issues go to them.
- Status: say in a task's details, or on its card, whether it is on track, at risk or needs help, with a short note. The older notes
  stay below the newest. A task that is at risk or needs help has a mark on the Gantt, the Plan tab, the board and My work, and so has its
  group. Notes are TaskJuggler journal entries in the plan, and a plan that names levels of its own keeps them.
- Freeze: keep the work before a date as it was planned, so that later changes move only what comes after it. It is beside the status
  date. Before anything is written, the plan is tried and the tasks that would move are listed, and a task that is behind can
  get the work it has left. The kept work is TaskJuggler's own bookings, in a file beside the plan. Unfreeze takes it out again,
  and when a change makes a frozen plan impossible, the message offers a way out.
- A reply to "Ask for updates" that you accept also becomes a status note on its task.
- Costs: turn them on in the plan's settings with a rate per day and a currency. A person can have a rate of their own, a task a fixed
  cost at its start, at its end or spread over it, and a milestone a payment. The Costs view shows the actual, remaining and
  final cost by task, account, person and month, and revenue and balance when there is income. Rates are in the plan's text, so
  everyone who can read the plan can read them.
- A baseline set while costs are on is a budget: Costs shows how far each task is over or under it.
- Import from Microsoft Project brings rates and fixed costs along.
- Reports: the plan's own TaskJuggler reports, and ready-made ones for status, tasks, Gantt, milestones, who does what and costs.
  Print one or save it as a PDF, download it as a web page or a CSV table, or add a ready-made one to the plan. Reports are in the left
  bar on a desktop and in the plan's menu on a phone. Nothing in a report can run scripts.
- Calendar file: milestones, all tasks or one person's tasks as all-day events for Outlook, Google Calendar and Apple Calendar. It is
  a copy that does not follow the plan.
- Baselines: "Set baseline" in the plan's settings keeps the schedule's dates under a name, as often as you like. A baseline
  does not change with the plan, and it is saved to Git with it.
- Scenarios for what-if: "Add scenario" makes a copy of the schedule to try other sizes, dates and priorities in. A button in
  the top bar switches between them.
- "Compare with" in the top bar's card: pick a baseline or a scenario. The Gantt draws its dates under each bar and says how
  far the task moved, and Variance lists every task that moved, was added or was removed.
- Fixed: on an iPhone, cards of the board could stay empty and not take a press. A big plan's board also opens faster.
- People: on a phone each name has a strip of the next weeks' load, and one tap opens this week's hours, the next
  leave and what can be done. A person's details begin with their hours, tasks and next leave; a booked task opens it.
- Link types: finish to start, start to start or finish to finish, in the options of a link.
- A person's options on a task open from their name: alternatives and how to choose among them, the same person
  throughout, and required.
- Limits: the most hours per day, week or month for a task or a person, and in total for a task. The Workload marks the
  weeks where a person has reached theirs, and counts what is free up to it.
- Shifts: put a person on a shift for some days, and make a new shift with its own hours.
- The plan's own custom fields can be edited in the details of a task or a person.
- Placeholders: mark a person as not staffed yet; their initials have a dashed outline. "Replace with" puts somebody else
  on all of their tasks at once.
- Workload: a cell's details are in the side panel on a desktop, and open under the row on a phone with one tap.
  A task there has its person and week as fields. The thresholds are in the legend.
- On a desktop, what opened as a sheet at the foot of the window is a compact dialog in the middle, and messages are one low
  line. "Ask for updates" has one line per person.
- Fixed: on a smaller desktop window the Workload view's Day, Week, Month and % buttons lost their words.
- Project settings are a dropdown on a desktop, with everything in view, and short rows on a phone. Its dates use the date
  picker, and the end can be a date or a length.
- Task details are short on a phone: one row for each setting, opened by a tap, and "Add a setting" for the rest. On a
  desktop every field is open, with its name beside it. A person's details work the same way.
- On a phone, the Plan tab adds tasks in the list: type a name, then the next one. The first person of a plan is also
  named before they are added.
- On a phone, a task can be dragged to a new place on the Plan tab: tap it, then hold its grip.
- On a phone, another tap on a task of the Plan tab closes what the first one opened under it.
- A part of the app that does not load says so and is tried again by itself: Project settings, Docs, New plan, New file,
  History, the plan chooser and the sync panel did nothing until the page was loaded again.
- On a phone, the Plan tab can be filtered to one person's tasks or one flag, together with the Gantt.
- Plan health is one tap away on a phone, marks the tasks it is about in the task tree, and shows a task's own
  findings in its details. Each finding is one line that opens to its fixes.
- A task that has an effort and nobody on it yet says that it needs a person, instead of reporting an error.
- A task's dates open the device's own date picker, with an optional time of day.
- The Commit sheet can show the text changes of each file, line by line.
- Branches: the Sync panel lists the repository's branches, opens the plan on another one, and makes a new one. Each branch
  keeps its own changes on the device. A branch with uncommitted changes is marked in the list, and before
  you switch away from one the app says that they stay there.
- Past versions: the Sync panel lists the commits that changed the plan. One opens read only, with its own schedule and
  its text changes, and can be brought back as one undo step.
- Sign in to GitHub on GitHub's own page and come back to where you were, where the site is set up for it. A code still works.
- A task's dependencies and successors are plain lists that say when each task runs. The options of a link open under it, from either end.
- The app says "Dependencies" where it said "Waits for" or "Predecessors", and "Successors" where it said "Followed by".
- The list of GitHub repositories links to the page where Mainspring is installed on more of them.
- The commit message also names progress, sizes, renames, notes and other settings, and changes to people.
- Move to file, in the details of a task or a person, moves them to another file of the plan or to a new one.
- On a phone, the plan's name reads across the top of the screen, with a button beside it to switch plans. The finish date is under it.
- On a phone, the Plan tab shows each task's dates, effort and progress. Tap a task to move it, indent it, delete it
  or open its details.
- The text editor's text size can be changed in Settings.
- Go to where a task or a person is declared from any use of its id: F12, Ctrl or Cmd and click, or the Docs button.
- Works offline after one visit. Settings shows "Ready to work offline" when the app and the
  scheduler are stored on the device.
- Install the app from Chrome or Edge, or add it to the Home Screen on iPhone and iPad. A hint
  appears after you have kept plans, and it can be dismissed.
- A Settings sheet with Offline, Storage, Install, Updates, folder plans, GitHub accounts, and
  the setting for saving a folder plan automatically.
- The app asks the browser to keep its stored plans, and Settings shows the answer.
- "New version" with Reload appears when a newer build is ready.
- The app says so when the browser has cleared its stored plans.

### Changed

- The status control in the top bar shows whether the plan is saved, and its panel says where the plan lives.
- The scheduler now runs on an OpenSSL-free build of ruby.wasm.
- The scheduler's compiled code is cached on Chromium browsers, so a repeat visit starts faster.
- The landing page shows the app at work, with real pictures of the board, status, costs and updates from the team. It
  says near the top that a Microsoft Project plan can be brought in, and it is about a third shorter on a phone.
- Fixed: with the app set to dark on a light system (or the other way round), the landing page mixed the two themes and
  could not be read.
- Fixed: a dependency type could be changed between two milestones although TaskJuggler reads the result as a loop and
  stops the plan. The change is now refused with the reason. Dependencies written with a macro count too.

### Security

- A GitHub token is kept in this browser's storage on this device. Sign out removes it.
- The app runs under a Content Security Policy. Scripts are allowed by hash, and only the GitHub
  API and the sign-in relay are contacted from the page.
