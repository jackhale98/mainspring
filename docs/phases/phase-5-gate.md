# Phase 5 gate evidence

One gate at the end of the phase; each release goes live by itself. Each release adds its evidence here.

| Release | Now |
| --- | --- |
| 1. Board and My work | Live since 2026-12-22 (`5379d35`, CI green: 42 passed, 1 skipped); evidence below. Next: the user tries it on their phone before release 2's layout is fixed |
| 2 to 6 | Not started |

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
