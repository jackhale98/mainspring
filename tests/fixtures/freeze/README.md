<!-- SPDX-License-Identifier: GPL-2.0-or-later -->

# Freeze fixtures

What native TaskJuggler 3.8.4 (`engine/tj`, commit `3b36c79`) writes when its command line gets `--freeze`, and
what it says of the frozen plan. The options below are those of that command line; its name is left out, as
no file under `tests/` may name it (`scripts/ci/no-ruby.mjs`). Made on 2026-12-24 for the trial T41 (ADR-0029). The `*-bookings.tji` files
are native output, byte for byte, except the two marked "edited" below: never reformat them.

## The text of a freeze

For each plan `<name>.tjp`:

- `<name>-bookings.tji`: the first freeze, `TZ=UTC … --freeze --freezedate <date> <name>.tjp`.
- `<name>-frozen.tjp`: the plan with its `now` line replaced by the one native wrote in
  `<name>-header.tji`, and `include "<name>-bookings.tji"` as its last line. It schedules with exit 0
  and no task moves.
- `<name>-second-bookings.tji`: the second freeze,
  `TZ=UTC … --freeze --freezedate <date> <name>-frozen.tjp`.

| Plan       | First date         | Second date        | What it covers                                                               |
| ---------- | ------------------ | ------------------ | ---------------------------------------------------------------------------- |
| `day`      | `2026-01-21`       | `2026-02-02`       | a group and a person with nothing booked, a leave, two people, a milestone   |
| `lunch`    | `2026-01-16-11:00` | `2026-01-19`       | a lunch break, half days, two tasks in one day, a freeze in the morning      |
| `prefix`   | `2026-01-14`       | `2026-01-16`       | people and tasks in includes, `taskprefix`                                   |
| `zone`     | `2026-04-03`       | `2026-04-06`       | Europe/Berlin across the change to summer time, work in the night it changes |
| `quarter`  | `2026-01-08`       | `2026-01-09-05:00` | America/New_York, 15-minute resolution                                       |
| `fivemin`  | `2026-01-07`       | `2026-01-08`       | 5-minute resolution, hours with a long decimal fraction                      |
| `scenario` | `2026-01-15`       | `2026-01-19`       | the tracked scenario is the lower one, so bookings carry `actual:`           |

`--freezedate` is read in the zone of the process (UTC here), not the plan's, so the first date of
`quarter` is 19:00 of the day before in New York. Do not add `--no-reports`: native then writes the
header file only.

On the same plan without `trackingscenario`, this line at the end gives the same bytes (`day` shown):

```
export x "day-x" { formats tjp definitions - taskattributes - resourceattributes booking end 2026-01-21 hideresource 0 hidetask 0 scenarios plan }
```

## Plans where a freeze goes wrong (`cases/`)

Made the same way, one freeze each. The result is that of `--no-reports <file>`. Files without a
date are edits of the frozen plan above them.

| File                 | Date         | Native result                                                                                |
| -------------------- | ------------ | -------------------------------------------------------------------------------------------- |
| `float-frozen.tjp`   | `2026-01-08` | exit 1: the bookings of 0.8 and 1.2 people add up to 23.999999999999993 h, so `a` reopens    |
| `float-swapped.tjp`  |              | exit 0, one warning: the same bookings, edited so that `bob` comes before `ann`              |
| `len-frozen.tjp`     | `2026-01-19` | exit 1: a finished `length` task starts at its first booking, so it ends later               |
| `way-frozen.tjp`     | `2026-01-19` | exit 0                                                                                       |
| `way-grown.tjp`      |              | exit 1: `a` grows from 5 to 9 days while `b` and `c` have recorded work                      |
| `way-cleared.tjp`    |              | exit 0: the same, edited so that the bookings of both `b` and `c` are gone                   |
| `scen-frozen.tjp`    | `2026-01-10` | exit 1: scenario `alt` below the tracked one takes its bookings and starts after its end     |
| `alap-frozen.tjp`    | `2026-01-17` | exit 1: only forward scheduled tasks may have bookings                                       |
| `persist-frozen.tjp` | `2026-01-10` | exit 0, same dates, but `pick` goes on with `ann` instead of `bob`, in spite of `persistent` |
