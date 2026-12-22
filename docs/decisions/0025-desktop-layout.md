# ADR-0025: The desktop layout

Status: **Accepted**, 2026-12-22 (user: "Yes do it", on the audit and the four mock-ups in
`docs/phases/screenshots/phase-5/desktop-mock-*.png`). Changes the desktop part of ADR-0009 and ADR-0016. The phone's layout stays.

## Context

The user asked for the desktop to get what the phone got: space used well, settings and advanced features easy to find, and a
layout that is attractive. An audit at 1440 x 900 on 2026-12-22 found:

- The Gantt chart has 448 px of 1440. The empty details panel has 320, and the table's columns repeat the year.
- Four of the five views are icons without a name. Settings are behind unlabelled icons, in the "…" menu and in a pop-up that
  covers the plan.
- The engine's status stands in three places. Resources lists every name twice. The Calendar has two rows of tools.

## Decision

1. **A labelled bar on the left** has the views, Gantt, Work, Workload, People and Calendar, and at its foot Health with its
   count, and Settings. It replaces the view switcher in each view's row of tools. "People" is the view that was called Resources.
2. **One top bar:** the plan's name and its menu, where it is saved and whether it is, undo and redo, the finish date with the
   schedule's status, and Text, Split and Visual. The footer goes; what it said is in the card of the finish date. Errors and a
   schedule that is out of date still show without a press.
3. **The side panel opens when something is selected** in a view, or from Health or Settings. Closing it leaves the space to the
   view, and the next selection opens it again.
4. **Task details:** the task's name is the heading, its dates come first, then size, people, progress and dependencies.
   Everything else is in named sections that open in place. The same for a person.
5. **Settings is one panel** in two parts, "This plan" and "In this browser". Each row shows its value and opens in the panel.
6. **People is one table with the timelines:** each person once, their hours beside the name, the lanes on the same row.
7. **One row of tools for each view:** what adds or changes on the left, what changes the picture on the right.
8. **The Gantt's table** writes dates without the year when it is the status date's, and has rows of 36 px with a mouse. A touch
   screen keeps its sizes.
9. **No feature and no setting is removed,** and every one keeps its key and its name for assistive technology. The pull request of
   each step has a list of where each control was and where it is.
10. **Keyboard shortcuts for the whole app** (user, 2026-12-22: "We should add keyboard shortcuts on desktop as well"). Those
    there are stay: Ctrl or Cmd with 1, 2, 3 for Text, Split, Visual, with S to save, with Z to undo, and the task list's own
    keys. New, whenever the focus is not in a field, the text or a dialog:

    | Keys | What |
    | --- | --- |
    | `G` then `G`, `W`, `L`, `P`, `C` | Go to the Gantt, Work, Workload, People, Calendar |
    | `G` then `H`, `S` | Open Health, Settings |
    | `N` | Add what the view adds: a task, a person, an issue, leave |
    | `/` | Filter the view |
    | `D` | Open or close the details |
    | `?` | The list of all shortcuts |

    The list is also in Settings, for every view and not only the task list, and a button's tooltip names its key. Letters
    without Ctrl can be turned off there (WCAG 2.1.4). A key that the focused list or chart uses itself stays that list's.
    Alt with a digit was not taken: browsers switch tabs with it on Linux, and on a Mac it types a character.

## Consequences

- A tablet in between (600 to 1023 px) keeps the bar on the left with icons and small names, and the panel as a sheet.
- Many end-to-end tests find controls by their place. They change with the layout; what they check does not.
- The first load may not grow past its caps: what the footer and the switcher used is freed, and the Settings panel loads when opened.

## Rejected

- **Only tidying the present rows:** the chart stays small and the views unnamed.
- **Views as named tabs in the top bar:** with the plan's name and the three modes there is no room for them under 1300 px.
