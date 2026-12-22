# ADR-0022: The board and My work

Status: **Accepted**, 2026-12-22 (user: "I agree with your recommendations", phase-5.md section 15, decisions 2 to 4;
"start on the board and My work"). Built as Phase 5 release 1. Related: ADR-0007, ADR-0008 #3, ADR-0014, ADR-0021.

## Context

- The user asked for "kanban views of the tasks" and for ways to use the app for doing work, not only for planning it.
- TaskJuggler has no status field. `complete` is the only record of progress on a task, and it has no effect on the
  scheduler. Without it, TaskJuggler's reports work out a percentage from the dates.

## Decision

1. **The column is the recorded `complete`:** none or 0 is Not started, 100 is Done, and anything between is In progress. A
   task without subtasks is a card. Time passing never moves a card: a past task that says nothing stays in Not
   started, marked overdue, with "No progress recorded".
2. **A move is one `complete` statement** through the `progress` action of the edit API: 100 for Done, 5 for In progress (95
   from Done), 0 for Not started. It writes 0 instead of removing the statement, or the reports would guess again.
   A number typed or stepped to is written as it is; only the Gantt's drag snaps to 5.
   An engine test makes every move of two plans and finds the same schedule but for that value.
3. **A milestone is reached or not.** The action takes 0 and 100 for one, and refuses anything between with a sentence.
4. **Late is measured against the plan's status date** (`project.now` of the result), never the device's clock, so the
   board and the schedule agree. The view says which day it is, and whether the plan sets it.
5. **My work is what the engine booked a person on,** not what they are `responsible` for. The first match of done, late,
   now, next (starts within ten working days) and later is a task's group. Groups with nothing in them are left out.
6. **One view, "Work",** with My work and Board: a fifth tab on a phone, and an entry of the view switcher elsewhere.
   The part shown and the person are remembered per plan in the browser. The board's filter is the Gantt's.
7. **The board has columns of cards on every screen.** On a phone one column takes most of the width, the edge of the next
   shows, and a swipe goes between them. A tap opens a card in place with its actions under the finger. Start takes the view
   along, with the progress open; after Done or Not started the column stays, with the next task under the finger. A card is dragged with a mouse, or
   held for a moment with a finger and then dragged, and the board scrolls on at its edges (user, 2026-12-22); every move
   can also be made with a button or a key. My work is a list on every screen.
   (Amended 2026-12-22. The first version had one list on a phone, and the user said it did not look like a kanban board.)
8. **Between the edit and the engine's answer** the moved card already stands where it goes. The next result replaces it.

## Consequences

- The board shows the scenario the Gantt shows. Release 5 adds a choice of scenario.
- A task whose text comes from a macro cannot be moved; it is refused as everywhere, with "Show in text".
- "Behind" (progress below what the dates say) comes with release 4, which adds the numbers to the engine's result.

## Rejected

- **A status of our own** (a flag, or an attribute from `extend`): a second fact that can disagree with `complete`.
- **Columns by date** (what should be under way): that is what the Gantt shows, and it would call unreported work done.
- **Choosing the columns per plan:** no one has asked for it, and three columns need no setting.
