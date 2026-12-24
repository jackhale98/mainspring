<!-- SPDX-License-Identifier: GPL-2.0-or-later -->

# Costs as native TaskJuggler reports them

What native TaskJuggler 3.8.4 (`engine/tj`, commit `3b36c79`) writes for the cost reports of two plans, as
CSV, with five decimals. `tests/engine/costs.native.test.ts` compares the engine's `costs` with them. The
files are native output: never edit or reformat them. How to record them again is in
`engine/golden/README.md`, "Costs against native reports".

- `syn-31-costs-accounts`: the golden plan of that name.
- `syn-20-scale-1000`: the golden plan of that name, with the rates, accounts and charges that `withCosts`
  in `engine/golden/costs-plan.mjs` adds.
- `plans.json`: the SHA-256 of each plan's text, without the reports. The test fails when a plan has changed
  since.

| File                           | Report                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------- |
| `tasks`, `tasks-to-date`       | cost and revenue of each task, for the whole project and up to `now`         |
| `accounts`, `accounts-to-date` | turnover of each account                                                     |
| `months`                       | turnover of each account in each calendar month                              |
| `people`, `people-to-date`     | cost of each person, from a copy of the plan that gives people a `chargeset` |

A second scenario is the row below, with an empty id.
