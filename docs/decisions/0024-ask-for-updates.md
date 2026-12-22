# ADR-0024: Ask for updates by link

Status: **Proposed**, 2026-12-22. The user agreed to the idea and its place ("Yes, add it right after Tracking"), to updates of
the tasks sent and no others, and to a weekly round to everyone that the manager mails by hand. The questions at the end are
open. Related: ADR-0019, ADR-0020, ADR-0022, ADR-0023.

## Context

- A manager wants progress from people who have no GitHub account and do not use the app, about once a week.
- TaskJuggler has the same idea: a time sheet, in which each person reports the work done and left on their tasks. Its tools need
  a mail server. Mainspring has no server and should not get one for this.
- What stands after the `#` of an address is not sent to a web server, so a link can carry the data without the site seeing it.

## Decision

1. **A link for each person and round.** It holds the plan's name, the person's name, the status date, and for each task its
   name, group, dates, recorded progress and a short reference. It holds nothing about other people or tasks.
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
   whose progress changed since is marked and starts unticked.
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

## Open questions, with recommendations

1. **What does the form ask for each task?** Recommended: progress, work left and a note, with "days I worked on it" folded away.
   The days become recorded work (release 4), which moves the remaining work; most people will not know that.
2. **What does "work left" do?** Recommended: when it does not fit the plan, the review offers a new size for the task as a line
   of its own, unticked, because it moves dates.
3. **Where does a note go?** Recommended: it is shown in the review, and can be added to the task's note with a tick.
4. **What does the person see about dates?** Recommended: their tasks' start and end, and no other date of the plan.
