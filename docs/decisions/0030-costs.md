# ADR-0030: Costs

Status: **Accepted**, 2026-12-24. The user asked for costs sooner than the build plan has them (v1.x), and agreed to the design.

## Context

- TaskJuggler computes cost from booked time and a person's `rate`, plus `charge` on tasks. Amounts go to accounts through `chargeset`.
- Without `balance` there is no cost at all. A task without a `chargeset` costs 0, with no message.
- A task that inherits a `chargeset` may not have a second one under the same top account, unless `purge chargeset` comes first. A
  payment on a task that inherits a cost account would count as cost and revenue.
- TaskJuggler's monthly account totals visit every task, and its own source calls that inefficient.

## Decision

1. **Costs are off until someone turns them on.** A plan without `balance` shows no cost fields and pays nothing in its runs.
2. **One step turns them on:** Settings, This plan, Costs. It asks for a default rate per day and a currency. One edit writes the rate, the
   accounts, `balance`, and a `chargeset` at the start of each top-level task, which its subtasks inherit.
3. **Turning them off** removes the `balance` line only. Rates and amounts stay, and turning costs on again puts the line back.
4. **All amounts are TaskJuggler's.** The bridge takes booked time, rates and charges from TaskJuggler and adds them up by its formula, a
   group once from its subtasks. TaskJuggler's own method sums every group's whole tree again at each level, which took 40 % more engine
   time on a large plan; this takes 4 %. Native reports are the proof: 14,220 amounts were equal in the trial (T41), and the golden
   plans keep it so. The app's own code adds up nothing.
5. **Fields sit where the thing is:** Rate and Cost on a person; Cost, Fixed cost and Account on a task; Payment on a milestone.
6. **A Costs view** shows Actual, Remaining, At completion, Revenue and Balance, by task, person, account and month.
7. **Actual is the cost up to the status date.** Until the plan is frozen it is the cost as planned so far.
8. **Budget is the baseline's cost.** A baseline set while costs are on keeps each task's cost at completion as one more value on its
   line (ADR-0026 #3 allows this). Older baselines have no budget. A group's line has only its own charges and the app adds up those of
   the tasks in it, so the budget stays the same when a task moves to another group (2026-12-24, from the review).
9. **Tasks without an account are listed** in the Costs view, with one press to add them. New top-level tasks get theirs by themselves.

10. **An amount keeps its account** (2026-12-24, after the review of the edits). When a task moves, or a merge brings two people's changes
    together, every fixed cost and payment stays below the top-level account it had. Where the two sides put it on different accounts, it
    is one conflict, and every choice gives a plan that schedules. A move past an account that a macro or a scenario writes is refused.

## Consequences

- Rates are in the plan's text. Everyone who can read the plan can read them. The app says so once, when costs are turned on.
- A person's cost is booked time times rate, whatever their efficiency.
- A fixed cost "per day" counts calendar days, nights and weekends included, as TaskJuggler does. The app says "per calendar day".
- A fixed cost needs an account, or TaskJuggler reports an error. On a task without one, the app gives it the cost account's first.
- A `chargeset` split between accounts, `credits`, and amounts for one scenario are counted and shown, but edited in the text only.

## Rejected

- **Costs without accounts:** TaskJuggler gives 0.
- **Amounts computed in the app:** they could differ from TaskJuggler's.
- **Rates outside the plan:** native `tj3` would give other amounts.
- **An account for each phase from the start:** more to set up, and the view by task already shows it.
