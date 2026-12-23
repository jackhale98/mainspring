# ADR-0026: Baselines are snapshots, scenarios are what-if

Status: **Accepted**, 2026-12-23. The user asked for several named baselines, their difference in the Gantt and what-if analysis,
and agreed to this design ("Do it"). Replaces ADR-0023 #6 (the baseline is the plan, later changes go to a scenario "Actual").

## Context

- Release 5 made the baseline a TaskJuggler scenario. All scenarios share one set of tasks, links and people, so a new task or
  link moves the baseline too. A baseline that moves is not one.
- Each scenario adds to every run: about half as much again for the first (phase-5-gate.md, release 5). Several baselines as
  scenarios would make a large plan slow.
- A plan can have only one baseline today, and it cannot be named.
- TaskJuggler's manual names what-if analysis as what scenarios are for. They serve that well: a value can differ, the rest is shared.
- Every place a plan is kept (the browser, a folder, GitHub, a `.zip`), the merge and Undo handle `.tjp` and `.tji` files only.

## Decision

1. **A baseline is a snapshot with a name.** It holds the start and end of every task and group, as scheduled in the scenario on screen
   when it is set, with the day it was set. Not the effort: the engine's result does not have it. Nothing done to the plan later changes it. A plan can have any number.
2. **They are kept in a file beside the plan,** `plan.baselines.tji` for `plan.tjp`. It has comment lines only, and the plan does not
   include it, so TaskJuggler never reads it. It is a `.tji` so that it is saved, committed, merged, exported and undone as the
   rest of the plan is. The app does not call it "Not included", and does not send it to the scheduler.
3. **One line for each task,** so that a difference or a merge reads line by line. Times are absolute (UTC), so a new project start or time
   zone does not move them:

   ```
   # Baselines of plan.tjp, kept by Mainspring. TaskJuggler does not read this file.
   #
   # baseline bhl606c1 "Approved in March" 2026-03-02T14:30Z
   # task design 2026-03-02T09:00Z 2026-03-20T17:00Z "Design"
   # task design.research 2026-03-02T09:00Z 2026-03-06T17:00Z "Research"
   # end
   ```

   The id is made from the time and the name, so that two people's baselines stay two after a merge. The name says what a
   task was once it is deleted. A task without dates has `-` for each. A line the app cannot read is left as it is and ignored; what follows the known
   values on a line is ignored, so later versions can add some.
4. **A task is known by its full id.** When the app moves a task or changes its id, the same edit changes the id in the baselines. After a
   change by hand in the text, the task is "not in the baseline". A task added later is too; one deleted since is listed as removed.
5. **Setting, renaming and deleting a baseline** go through the edit API as one edit with one Undo. They start no schedule run.
6. **A scenario is a what-if.** "New scenario" asks for a name and adds one below the scenario on screen, starting with its dates.
   Effort, dates, priority and progress then change in it alone. New tasks, links and assignments change every scenario: that is
   TaskJuggler's rule, and the app says so. A scenario can be renamed and deleted; deleting removes the values written for it.
7. **One "Compare with"** for the Gantt and the Variance: nothing, a baseline, or another scenario. It is remembered per plan in this browser.
   Until someone chooses, it is the scenario above the one on screen, else the newest baseline.
8. **Plans that have "Baseline" and "Actual" from release 5 stay as they are.** They are two scenarios, compared as before.

## Consequences

- A baseline costs a few dozen bytes a task and no scheduling time. A plan of 1,000 tasks adds about 80 KB for each one.
- Another tool that edits the plan does not keep the ids in the baselines up to date. Nor does a merge: a baseline set on one branch
  while a task was moved on the other has the task's old id.
- Bringing back an earlier version of the plan leaves the baselines as they are now, so that none set since is lost.
- Two people who each set a baseline before they merge get a conflict at the end of the file; Keep both is the answer.
- The variance can also say which tasks were added and removed since, which scenarios cannot.

## Rejected

- **A scenario for each baseline:** it moves with the plan and slows every run.
- **Dates as custom attributes on each task** (`extend task { date … }`): two lines a task in the plan's own text for each baseline.
- **A JSON file:** every way a plan is kept, and the merge, would have to learn another kind of file.
- **In this browser only:** the team would not have it, and clearing the browser would lose it.
- **A past commit as the baseline:** only for plans on GitHub, and it needs a run of the old text. It stays on the list for later.
