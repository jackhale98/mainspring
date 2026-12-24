# ADR-0029: Status notes and freeze

Status: **Accepted**, 2026-12-24. The user asked for status notes, freeze and costs now, and agreed to the design ("I agree with all five, start building"). Amends ADR-0023 #7 (the app never writes
`trackingscenario`) and ADR-0024 (a reply's note is not kept as a status). Costs are ADR-0030.

## Context

- "Ask for updates" collects On track, At risk or Need help with a note for each task. The plan does not keep the status.
- TaskJuggler has a place for it: `journalentry`, with an alert level. A task shows the level of its newest entry; a group shows the
  worst of its children, unless its own entry is newer.
- Changing the plan today can move work that is already done. TaskJuggler's answer is `tj3 --freeze`, which writes past work as
  bookings.
- With such bookings, a late leave, a smaller effort or a new task leaves the past alone. Without `trackingscenario`, new work for an
  idle person still lands in the past and counts as done. With it, new work starts at the status date.

## Decision

**Status notes**

1. **A status note is a `journalentry` in the task's own body.** It moves with the task and survives a change of id.
2. **Words on screen:** On track, At risk, Need help for `green`, `yellow`, `red`. A plan with its own `alertlevels` shows those names.
3. **The level is TaskJuggler's own,** read at the project's end, as a report without a period does.
4. **The date is the time now** in the plan's time zone, on the timing resolution and inside the project's dates. If the task's newest
   note is not earlier, the new one goes one step after it, because TaskJuggler takes the worst of two notes with one date.
5. **An accepted update becomes a status note,** by the person who replied and with the time of the reply. It is ticked from the start,
   as it moves no dates. "On track" without a note writes nothing, unless it clears a worse level.

**Freeze**

6. **Freeze keeps past work.** It writes the work up to a date into `<plan>-bookings.tji`, in the name and form `tj3 --freeze` uses, and
   sets the status date, `trackingscenario` and the `include`. One edit, one Undo.
   One difference: TaskJuggler reads some lengths it writes (4:20 is `4.333333333333333h`) a second short and then stops. The app
   writes the next number up for those.
7. **`trackingscenario` is written by a freeze only,** because only then does the past have its bookings.
8. **The work comes from the schedule on screen,** made with the old status date. It must be up to date and free of errors. Work recorded by
   hand stays where it is and is not written twice.
   The day begins at midnight in the plan's time zone.
   **The app tries it first:** the frozen text is scheduled before it is written. If that brings a new error, nothing is written and the
   message names the task. Before the person confirms, the sheet says which tasks would move.
9. **In a frozen plan, a new status date is a new freeze.** "Follow today" is not offered.
10. **Freeze records work as planned.** TaskJuggler does not read `complete` for it. The freeze sheet lists tasks that are behind, each
    with "Work left", not ticked, because it moves dates.
11. **There is always a way out.** When a frozen task can no longer fit before the work that followed it, the message offers Undo and
    "Clear recorded work" for all the later work that has begun; clearing one of two is not enough. The same goes for a frozen task that
    gets a subtask, becomes a milestone or is planned backwards. "Unfreeze" removes the file's contents, the `include` and `trackingscenario`.
    A `trackingscenario` that names a scenario below the top one stays: only a person writes that, and without it the next freeze would
    go to another scenario. A clearing is tried before it is offered; when it is not enough, "Unfreeze" is offered in its place.

## Consequences

- Native `tj3` runs a frozen plan unchanged. `tj3 --freeze` can refresh the same file, unless work is recorded by hand elsewhere: it
  would write that work a second time.
- About 40 bytes for each person, task and day: 20 people for a year is about 200 KB. T41 measures what that costs.
- The remaining work can still shift a little after a freeze: natively, 145 of 162 frozen plans moved no task, the others a few tasks
  by up to five days. The app says which, before and after.
- People with efficiencies other than 1 need care. TaskJuggler adds up booked hours person by person, and 0.8 and 1.2 can give
  23.999999999999993 of 24 hours, which reopens a finished task. The app then writes that task's people in the order that adds up.
  TaskJuggler also warns for every such task that it is booked a little over its effort; the app shows these warnings as one line.
- What a freeze cannot hold, in native TaskJuggler either (T46); the trial names these tasks:
  - A `duration` with people still running at the date counts on from there, so it ends later by the hours since its last booked one.
  - A `length` or `duration` with people that is running at the date, but that nobody has worked on yet, starts to count there.
- Such a task that is over by the date is held by its dates in the bookings file, with `scheduled` where it needs its end. A change of its
  length then shows only once its recorded work is cleared.
- Two people who freeze on two branches get a conflict in the bookings file. Either side is a valid answer; the next freeze rewrites it.
- Work recorded by hand is written with `sloppy 2`, so a leave entered later can still take hours from it.
- Freeze is refused, with the tasks named, for: a task planned backwards with work before the date; `effortdone` or `effortleft` on a
  task with work between the old status date and the new one; a scenario below the tracked one that is more than one level down, or that
  differs before the date; and a date before the status date or before work recorded by hand. A `persistent` choice of people gets a
  warning only: dates hold, but another person of the choice may do the rest.

## Amended after the trial (T41, 2026-12-24)

195 native freezes of the golden plans showed what is written above on trying first, midnight, the order of people, the way out and the
refusals. Bookings made by a macro are no longer refused: the engine's result has them as recorded work.

## Rejected

- **A separate journal file:** notes would lose their task when it moves.
- **TaskJuggler's `timesheet`:** a second language for the same thing.
- **One `sloppy` booking for a run of days:** shorter, but a later leave would move the past.
- **Bookings in each task:** they would bury the plan's text.
- **TaskJuggler's `-header.tji`:** it holds only `now`, which the project header already has.
