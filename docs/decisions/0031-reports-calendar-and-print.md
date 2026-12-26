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
| Is a report from a stranger's plan safe to show? | In a closed frame no script in it ran, in Chromium and in WebKit. In WebKit the app does not hear clicks inside the frame, so links between reports do nothing there |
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
7. **Reports are shown in a frame that runs no scripts,** and a downloaded one forbids them too. The way between reports is the app's list.
8. **The two slow lookups are answered once and kept,** by a patch in `engine/bridge/`. `engine/tj/` stays as it is. If 1,000 tasks still take over 10 s,
   the view says so before it starts, and can be cancelled.

## Consequences

- The engine's file grows by the stylesheet and the icons of the alert levels; the trial's grew by 15 KB with everything. The tooltip script (LGPL) is not shipped, so a
  report has no tooltips.
- A report is a run of the engine: the plan is scheduled once more, then each report takes its own time.
- A calendar file is a copy. It does not follow the plan; importing it again should update the events, which the trial with real calendars has to show.
- TaskJuggler's reports are made for wide screens. On a phone they scroll sideways, except the ready-made ones, which get fewer columns there.

## Rejected

- **Our own report designer:** TaskJuggler's language does this already, and "Add to plan" leads to it.
- **A PDF library:** large, and the print dialog does it.
- **TaskJuggler's calendar file for everyone:** most calendars would show nothing.
- **A calendar address to subscribe to:** it needs a server.
