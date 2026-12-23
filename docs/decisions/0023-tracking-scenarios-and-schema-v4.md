# ADR-0023: Tracking, scenarios and result schema v4

Status: **Accepted**, 2026-12-22 (user: "I agree with your recommendations", phase-5.md section 15, decisions 7 to 9).
Extends ADR-0002, ADR-0007 and ADR-0014. Related: ADR-0022.

## Context

- Releases 4 to 6 of Phase 5 need things the engine knows and schema v3 does not send: how far a task should be at the
  status date, what work was recorded, limits, how people are picked, and which scenario tracks the actual work.
- TaskJuggler works these out or holds them already. A second calculation in the app could disagree with its reports.
- Every schema change means recording all goldens again.

## Decision

1. **One schema change for all three releases,** phase-5.md 5.3. Fields are only added:
   - per task scenario `expectedComplete`, `gauge`, `recorded` and `limits`;
   - per `allocate` item `select`, `persistent` and `mandatory`;
   - per resource scenario `limits`, and `ProjectInfo.trackingScenario`.
2. **`expectedComplete` and `gauge` are TaskJuggler's own calculation,** not rounded and not ours. They are null and
   `unknown` where a date is missing. TaskJuggler writes its result into `complete`, so the serializer reads every
   `complete` first and calculates in a second pass.
3. **A group's two numbers follow TaskJuggler, not intuition.** Its `expectedComplete` averages its children, each with its
   recorded value if it has one. Its `gauge` is the worst of its children's and ignores the group's own `complete`. So a
   badge compares the numbers and does not read a group's `gauge`.
4. **`recorded` is what the `booking` lines say,** per person, merged. With `sloppy` a line spans nights and leave. The hours
   worked are these intervals cut with `bookings`; the lines cannot be found again from the hours, so the lines are sent.
   Of the scenarios below the tracking scenario, only those with none below them inherit bookings, each from the one above it.
5. **A limit has the interval TaskJuggler counts in,** moved to midnight, the week's start or the first of the month. It may
   start before the plan. A cap drawn from it then starts over when the scheduler's does.
6. (Replaced by ADR-0026: baselines are snapshots.) **The baseline is the plan as it stands** (decision 7). Later changes go to a scenario "Actual" below it.
7. **The app never writes `trackingscenario`** (decision 8). It would move all past work without bookings to after today.
   A plan that has one is respected.
8. **The goldens are recorded once for v4** (decision 9), on Ruby 3.4.1, after a script has shown that every v3 field,
   message and date is unchanged. The recorder now also compares `gauge` with tj3's own report, and
   the whole percents of `expectedComplete` for tasks without a recorded value (engine/golden/README.md).

## Consequences

- The edit API, the views and the depth controls of releases 4 to 6 build on one contract, `src/engine/protocol.ts`.
- The target is at most 10 % more engine time on the two large goldens, as in ADR-0014.
- Exact comparison makes nearly every running task ahead or behind. The badge has a threshold of its own (5 points).
- In a tracking scenario, work without a booking is planned after the status date, so its expected progress is 0 and a
  recorded value reads as ahead. That is TaskJuggler's answer.
- `limits` and `recorded` have no column in a TaskJuggler report. Parity, hand-worked values and the golden plans
  `syn-24` to `syn-27` cover them.

## Rejected

- **Calculating the expected progress in the app:** it needs efficiency and the scheduler's own bookings, and would drift
  from what `tj3` reports.
- **Sending the booked slots of each `booking` line** in place of the line: the app could then not say what was written.
