# ADR-0031: Reports, calendar and print

Status: **Accepted**, 2026-12-26. The user asked for a reports, calendar and PDF release and agreed to the four recommendations ("I agree"). Amends
D7 of the build plan (TaskJuggler's report generator is not used in v1).

## Context

- A plan reaches people who don't use the app as a picture of the Gantt or a CSV of the tasks, and in no other way.
- TaskJuggler makes reports from definitions in the plan. The app keeps those definitions and never runs them.
- iCalendar and PDF export are in v1 in the build plan's feature table, but in no phase.

**What the trial showed (2026-12-26).** The app's engine, with its report code switched on in a copy, made all 83 reports of five of TaskJuggler's example plans.

| Question | Answer |
| --- | --- |
| Same as native TaskJuggler? | 78 of 83 are the same to the byte, apart from internal numbers and the time of writing. Four calendar files came back empty, because TaskJuggler leaves the file open; closing it helps. One tag list differs in the folder's name only |
| Time, small plan | 0.1 to 0.6 s for a report of the tutorial plan |
| Time, 58 reports of Fedora 20 | 9.7 s together, the slowest 2.3 s |
| Time, 1,225 tasks | Milestones 0.3 s, dates 3 s, status 4 s, who does what 24 s. **The Gantt by month took 43 s, and by week or with people in the task list it had not finished after 40 s** |
| Why so slow? | It is TaskJuggler's own code: native needs 25 s for that Gantt. Two thirds go into looking up free time again for every task, or going through each person's calendar hour by hour |
| Plans without reports? | Ready-made definitions can be given to the run as a second file. The plan's text does not change |
| Is a report from a stranger's plan safe to show? | In a closed frame no script in it ran, in Chromium and in WebKit. In WebKit the app does not hear clicks inside the frame, so links between reports need another way (see *As built*) |
| PDF? | The browser's print dialog gives sharp pages with text that can be selected. Rows and legends need rules for where a page may break |
| TaskJuggler's calendar file? | It writes to-dos, and no event for a milestone. Outlook 2007 to 2019 ignores to-dos (Microsoft's documentation), and so does Google Calendar (users' reports) |

## Decision

1. **A Reports view** lists the plan's own reports and a few ready-made ones. One press shows a report.
2. **TaskJuggler writes every report.** The app adds no numbers of its own.
3. **Ready-made: Status, Task list, Gantt chart, Milestones, Who does what,** and Costs when costs are on. They show the scenario on screen. "Add to plan"
   writes the definition into the plan, where it can be changed as text.
4. **PDF is the browser's print dialog.** No PDF library.
5. **A report downloads as one HTML file** without scripts, and as CSV where the report has it.
6. **The app writes the calendar file itself,** from the schedule on screen: all-day events for milestones, all tasks or one person's tasks. A report of the
   plan's own that asks for TaskJuggler's calendar file still gets that one.
7. **Reports are shown in a frame that runs no scripts,** and a downloaded one forbids them too. The way between reports is the app's list, and a link in one report to another.
8. **The two slow lookups are answered once and kept,** by a patch in `engine/bridge/`. `engine/tj/` stays as it is. If 1,000 tasks still take over 10 s,
   the view says so before it starts, and can be cancelled.

## Consequences

- The engine's file grows by the stylesheet. The icons of the alert levels are not in it: the app draws a flag in the level's color. The tooltip script (LGPL) is not
  shipped either, so a report has no tooltips.
- A report is a run of the engine: the plan is scheduled once more, then each report takes its own time.
- A calendar file is a copy. It does not follow the plan; importing it again should update the events, which the trial with real calendars has to show.
- TaskJuggler's reports are made for wide screens. On a phone they scroll sideways, except the ready-made ones, which get fewer columns there.

## As built (2026-12-26)

- **Links between reports work, in both browsers.** The frame may not run anything and cannot tell of a press. A link changes the frame's own address, and the app looks
  at that five times a second.
- **What a page may hold is a list of what is allowed.** A list of what is forbidden was not enough: in Safari a downloaded page could still run a script, and in any
  browser lead to another site by itself (review, 2026-12-26). So the page is written anew from the elements and attributes TaskJuggler uses and other harmless ones
  (`src/lib/reports/clean.ts`). Forms, video and MathML in a plan's own HTML do not appear; their words do.
- **Paper.** The app works out no pages. For print, every table becomes a plain one that the browser breaks between rows, with a heading that repeats: a chart is
  cut at the rows, and a calendar's cells go into the rows they belong to. A table wider than an upright page turns the paper, and a wider one still is made smaller,
  down to 35 %. One that is wider even then, such as a calendar by day over a year, may lose its right end, and the app says so before the print dialog opens.
- **A report's name.** TaskJuggler refuses two reports of one name. "Add to plan" takes the names from the engine, also of reports that write no file.
- **Events in a calendar** are known by the plan's name and the task's id. A plan that gets another name is another plan to the calendar: its old events stay there.
- **Speed.** With the two lookups kept, a plan of 1,000 tasks takes 15 s until its first report, which includes scheduling it again, and then at most 5.4 s for each
  (in the app, desktop Chromium). A small plan's first report takes 1.6 s. A chart is by week, and by month from 400 tasks or 400 days on.
- **Memory.** The second engine takes about 140 MB for a small plan and up to 560 MB for 1,000 tasks. It is let go 30 s after the view is left, and all of it comes back.
  On a phone such a big plan can come near what the browser allows a page; that needs a try on a real one.
- **A phone** hides some columns of the ready-made reports on screen. Print and download have them all. Below 760 pixels, which includes a tablet held upright and Split on a
  laptop, the view shows the list or the report, not both.
- **One report does not change another.** TaskJuggler keeps a completion it has worked out as if the plan had said so, and an export made later writes it into the file.
  Here each report starts from what the plan says, so an export after a table with `complete` differs from a native run's in that.
- **`%Z` in a `timeformat` is empty,** because browsers have no names like "CET" to give. `%z` is right.
- **Warnings native `tj3` gives about reports** (one without `balance` in a plan with accounts) are not shown.

## Rejected

- **Our own report designer:** TaskJuggler's language does this already, and "Add to plan" leads to it.
- **A PDF library:** large, and the print dialog does it.
- **TaskJuggler's calendar file for everyone:** most calendars would show nothing.
- **A calendar address to subscribe to:** it needs a server.
