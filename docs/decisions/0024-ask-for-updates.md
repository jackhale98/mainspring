# ADR-0024: Ask for updates by link

Status: **Accepted**, 2026-12-22. The user agreed to the idea and its place ("Yes, add it right after Tracking"), to updates of
the tasks sent and no others, to a weekly round to everyone that the manager mails by hand, and to the four answers at the end
("Yes that works"). The user then asked for TaskJuggler's own time sheets to be read; what came of it is its own section.
Related: ADR-0019, ADR-0020, ADR-0022, ADR-0023.

## Context

- A manager wants progress from people who have no GitHub account and do not use the app, about once a week.
- TaskJuggler has the same idea: a time sheet a week for each person, mailed out filled in with the plan's values, sent back,
  checked, and reviewed by the manager. Its tools need a mail server. Mainspring has no server and should not get one for this.
- What stands after the `#` of an address is not sent to a web server, so a link can carry the data without the site seeing it.

## Decision

1. **A link for each person and round.** It holds the plan's name, the person's name, the status date, and for each task its
   name, group, dates, recorded progress, size or duration, and a short reference. It holds nothing about other people or tasks.
2. **What is asked:** tasks the engine booked the person on that are late, running, or start within ten working days; the My
   work groups (ADR-0022 #5). The manager can take a task out before sending.
3. **A page of its own,** `/update/`, without the engine or the app. It shows the tasks, and takes only answers about them.
   Answers are kept in that browser until they are sent back.
4. **The reply is a link too,** to the app, with a mail draft or as text to copy. It has the references, the values that were
   sent and the answers, not the names. The app reads it from the link or from pasted text, since a link from a mail app may
   open in another browser than the one that has the plan.
5. **Nothing is applied without a look.** The app shows each answer beside the value sent and the value now. Accepting writes one
   edit with one Undo, through the edit API. A reference that is no task of the plan is named and skipped.
   A plan of several files works the same: a task is known by its full id, whichever file it is in, and one accepted reply may
   change several files. A task moved to another file is still found; one whose id changed is named as not found. A task from a
   file that is included more than once shares its text with its copies, so it is marked and starts unticked. The edit API takes one
   intent at a time today; taking several as one edit is part of this work.
6. **Older and repeated replies** are found by the round and the values sent: a reply already taken in, an older round, or a task
   whose progress changed since is marked and starts unticked. So is a reply to a round this browser does not know.
   A sample and the copy its first change makes both know the round; the open plan is meant, else the copy.
7. **The round is kept in the manager's browser,** per plan: who was asked, when, and who answered. The plan's text gets only
   the accepted answers.
8. **Mail goes through the person's own mail app** (`mailto:`), with the address from `email` in the plan. The app sends nothing.

## The format

Version byte, checksum, then numbers as bytes and the names compressed with the browser's own `CompressionStream`, in base64url.
Measured on the goldens with this packing:

| Plan | Longest link, all the person's tasks | At most ten tasks |
| --- | --- | --- |
| `gantt-200` | 412 | 230 |
| `gantt-500` | 502 | 260 |
| `syn-20-scale-1000` (1,225 tasks, 54 people) | 610 | 288 |
| `fedora-res` (414 tasks, long names) | 526 | 526 |

A reply for ten tasks takes about 100 characters, and about 630 with a note of 40 characters on each. A link is kept under 2,000
characters: more tasks than fit are left out, latest start first, and the manager is told which.

- A link is untrusted input. Lengths are bounded before anything is unpacked, numbers are checked, and text is only shown as text.
- The checksum finds a link that was cut or changed by accident. It proves nothing about who wrote it.

## Consequences

- Anyone who has the link can read those tasks and can write a reply. The review is the protection, and the app says so where the
  link is made.
- A link stays in the person's mail and browser history. It cannot be taken back.
- Safari deletes what a page kept after seven days of browser use without a visit, so a half-filled form may be lost.
- Another device of the manager does not know who has answered.

## What TaskJuggler's time sheets do, and what we take

Read in the manual (`Day_To_Day_Juggling`), `TjpSyntaxRules.rb:6998-7500`, `TimeSheets.rb` and `TimeSheetReport.rb` (3.8.4).

| TaskJuggler | Here |
| --- | --- |
| The template lists the week's tasks with the planned values; the person corrects them | Taken: the form is filled in, and a task that went to plan needs one tap |
| `remaining` for a task with an effort, but `end` (the expected end) for one with a duration | Taken: "Work left" or "When will it be finished?", by the kind of task |
| `status green`, `yellow` or `red`, with a headline | Taken, in words: On track, At risk, Need help. Asked for once per task, On track until changed |
| A status of the person's own, about no task | Taken: one note for everything else, such as days away |
| The tasks of the next period, "please check them carefully" | Taken: a short list under the form, not to be filled in |
| A sheet sent again replaces the first; sheets for closed periods are refused; missing ones are listed | Taken (decision 6 and 7) |
| `work`: the time spent, required for every task, and the total must be the person's working hours | Not taken: too strict for people outside the tool. Days worked are optional |
| A headline is required after a day of work, details for yellow and red | Not taken; a note is asked for at At risk and Need help, and can be left out |
| `newtask`, `priority`, `shift` | Not taken: only tasks that were sent (user) |

**We do not write `timesheet` records into the plan.** They need `trackingscenario`, which the app never writes (phase-5.md
decision 8). And they would change nothing: the manual says they become bookings, but in 3.8.4 the code only checks them,
prints them in journals, and warns where they differ from the plan. An accepted reply writes `complete`, `booking` and the size
or end instead, which is also what the manual tells the manager to do by hand.

## What the form asks (user, 2026-12-22)

1. **For each task:** progress, work left (or the expected end), and a note. "Days I worked on it" is folded away; the days
   become recorded work (release 4), which moves the remaining work.
2. **Work left or an expected end that does not fit the plan:** the review offers a new size or duration for the task as a line of
   its own, unticked, because it moves dates.
3. **A note** is shown in the review, and can be added to the task's note with a tick. At risk and Need help stand first there; they
   are not written into the plan, since the journal is not in this version. (Replaced by ADR-0029 #5, 2026-12-24: the status and the
   note become a status note of the task, ticked from the start.)
4. **Dates:** people see the start and end of their own tasks, and no other date of the plan.
