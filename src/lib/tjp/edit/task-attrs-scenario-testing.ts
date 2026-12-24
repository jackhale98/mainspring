// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Edits of one task per scenario, for task-attrs-scenario.test.ts (the text, or the refusal) and
 * scenarios.engine.test.ts (what TaskJuggler makes of the text, and of what is refused written by hand).
 * A body is written as its statements with ` | ` between them; `late` is below `actual`.
 */
import fc from 'fast-check';
import type { IntentOf, RefusalReason, TaskAttr } from './types';

export const HEAD = [
	'project p "P" 2026-01-05 +3m {',
	'  timezone "UTC"',
	'  scenario plan "Plan" { scenario actual "Actual" { scenario late "Late" } }',
	'  now 2026-01-14',
	'}',
	'resource r "R"',
	'task z "Z" { duration 2d }',
	'',
].join('\n');

export const lines = (body: string): string =>
	body
		.split(' | ')
		.map((s) => `  ${s}\n`)
		.join('');
export const planOf = (body: string, rest = ''): string =>
	`${HEAD}task a "A" {\n${lines(body)}}\n${rest}`;

type Intent = IntentOf<'setAttr'> | IntentOf<'removeAttr'>;

/** `actual:effort 5d` or `effort 5d` set on task `a`; without a value, removed. */
export function change(text: string): Intent {
	const m = /^(?:(\w+):)?(\w+)(?: (.*))?$/.exec(text);
	if (!m) throw new Error(text);
	const [, scenario, attr, value] = m;
	const at = { task: 'a', attr: attr as TaskAttr, ...(scenario ? { scenario } : {}) };
	return value === undefined ? { type: 'removeAttr', ...at } : { type: 'setAttr', ...at, value };
}

export interface Edited {
	readonly body: string;
	readonly change: string;
	readonly after: string;
	/** What `actual` has then: first day, last day, hours booked. */
	readonly actual: string;
}
const e = (body: string, change: string, after: string, actual: string): Edited => ({
	body,
	change,
	after,
	actual,
});

const START = 'start 2026-01-06';
const END = 'end 2026-01-30';

export const EDITED: readonly Edited[] = [
	// Another size, after the plain one, whatever kind it is.
	e(
		'effort 2d | allocate r',
		'actual:effort 5d',
		'effort 2d | actual:effort 5d | allocate r',
		'01-05 01-09 40',
	),
	e(
		'effort 2d | allocate r',
		'actual:length 5d',
		'effort 2d | actual:length 5d | allocate r',
		'01-05 01-09 40',
	),
	e(
		'length 3d | allocate r',
		'actual:effort 5d',
		'length 3d | actual:effort 5d | allocate r',
		'01-05 01-09 40',
	),
	// Written also when it is what the plan says: from now on it is the scenario's own.
	e(
		'effort 2d | allocate r',
		'actual:effort 2d',
		'effort 2d | actual:effort 2d | allocate r',
		'01-05 01-06 16',
	),
	// The scenario's own is rewritten where it is, its kind too.
	e(
		'effort 2d | allocate r | actual:effort 4d',
		'actual:effort 5d',
		'effort 2d | allocate r | actual:effort 5d',
		'01-05 01-09 40',
	),
	e(
		'effort 2d | allocate r | actual:effort 4d',
		'actual:duration 5d',
		'effort 2d | allocate r | actual:duration 5d',
		'01-05 01-10 40',
	),
	// A scenario below keeps its own.
	e(
		'effort 2d | allocate r | late:effort 1d',
		'actual:effort 5d',
		'effort 2d | actual:effort 5d | allocate r | late:effort 1d',
		'01-05 01-09 40',
	),
	e(
		'allocate r | effort 2d | actual:complete 10 | late:complete 20',
		'actual:complete 50',
		'allocate r | effort 2d | actual:complete 50 | late:complete 20',
		'01-05 01-06 16',
	),
	// A milestone in the plan, work in the scenario.
	e(
		`milestone | ${START} | allocate r`,
		'actual:effort 2d',
		`milestone | actual:effort 2d | ${START} | allocate r`,
		'01-06 01-07 16',
	),
	// Dates.
	e(
		`${START} | effort 2d | allocate r`,
		'actual:start 2026-01-13',
		`${START} | actual:start 2026-01-13 | effort 2d | allocate r`,
		'01-13 01-14 16',
	),
	e(
		`${END} | effort 2d | allocate r`,
		'actual:end 2026-01-23',
		`${END} | actual:end 2026-01-23 | effort 2d | allocate r`,
		'01-21 01-22 16',
	),
	e(
		`${START} | ${END} | allocate r`,
		'actual:end 2026-01-23',
		`${START} | ${END} | actual:end 2026-01-23 | allocate r`,
		'01-06 01-23 104',
	),
	e(
		'effort 2d | allocate r | late:start 2026-01-12',
		'actual:start 2026-01-13',
		'effort 2d | allocate r | actual:start 2026-01-13 | late:start 2026-01-12',
		'01-13 01-14 16',
	),
	// The date must set the direction, so it goes after what sets it now.
	e(
		'depends !z | effort 2d | allocate r',
		'actual:end 2026-01-23',
		'depends !z | actual:end 2026-01-23 | effort 2d | allocate r',
		'01-21 01-22 16',
	),
	e(
		'scheduling alap | effort 2d | allocate r',
		'actual:start 2026-01-13',
		'scheduling alap | actual:start 2026-01-13 | effort 2d | allocate r',
		'01-13 01-14 16',
	),
	// The end it has from the plan is no error before a dependency. Its own would be one there.
	e(
		`${END} | allocate r | actual:effort 1d | depends !z`,
		'actual:end 2026-01-28',
		`${END} | allocate r | actual:effort 1d | depends !z | actual:end 2026-01-28`,
		'01-27 01-27 8',
	),
	// Read before the plain one, a value is lost: it is written again after it.
	e(
		'effort 2d | actual:complete 50 | complete 10 | allocate r',
		'actual:complete 50',
		'effort 2d | complete 10 | actual:complete 50 | allocate r',
		'01-05 01-06 16',
	),
	e(
		'priority 300 | effort 2d | allocate r',
		'actual:priority 700',
		'priority 300 | actual:priority 700 | effort 2d | allocate r',
		'01-05 01-06 16',
	),
	// What is removed is the scenario's own; the plan's counts again.
	e(
		'effort 2d | allocate r | actual:effort 4d | late:effort 1d',
		'actual:effort',
		'effort 2d | allocate r | late:effort 1d',
		'01-05 01-06 16',
	),
	e(
		`${START} | actual:start 2026-01-13 | effort 2d | allocate r`,
		'actual:start',
		`${START} | effort 2d | allocate r`,
		'01-06 01-07 16',
	),
	// A plain value goes before what a scenario has of its own.
	e(
		'allocate r | effort 2d | actual:start 2026-01-13',
		'start 2026-01-06',
		'allocate r | effort 2d | start 2026-01-06 | actual:start 2026-01-13',
		'01-13 01-14 16',
	),
	e(
		'allocate r | effort 2d | actual:end 2026-01-23',
		'scheduling asap',
		'allocate r | effort 2d | scheduling asap | actual:end 2026-01-23',
		'01-21 01-22 16',
	),
];

export interface Refusal {
	readonly body: string;
	readonly change: string;
	readonly reason: RefusalReason;
	/** The body with the change written anyway. */
	readonly written: string;
	/**
	 * What TaskJuggler says to that; null where it says nothing and plans no work in `actual`, whatever
	 * the size says.
	 */
	readonly says: string | null;
}
const no = (body: string, change: string, written: string, says: string | null): Refusal => ({
	body,
	change,
	reason: 'conflicting-attribute',
	written,
	says,
});

export const REFUSED: readonly Refusal[] = [
	no(
		`${START} | effort 2d | allocate r`,
		'actual:end 2026-01-23',
		`${START} | actual:end 2026-01-23 | effort 2d | allocate r`,
		null,
	),
	no(
		`${END} | effort 2d | allocate r`,
		'actual:start 2026-01-13',
		`${END} | actual:start 2026-01-13 | effort 2d | allocate r`,
		null,
	),
	no(
		`${START} | ${END} | allocate r`,
		'actual:effort 2d',
		`${START} | ${END} | allocate r | actual:effort 2d`,
		null,
	),
	no(
		'effort 2d | allocate r | actual:start 2026-01-13',
		'actual:end 2026-01-23',
		'effort 2d | allocate r | actual:start 2026-01-13 | actual:end 2026-01-23',
		'task_overspecified',
	),
	no(
		`milestone | ${START}`,
		'actual:end 2026-01-23',
		`milestone | ${START} | actual:end 2026-01-23`,
		'milestone_start_end',
	),
	no(
		'effort 2d | allocate r | actual:milestone',
		'actual:effort 5d',
		'effort 2d | allocate r | actual:milestone | actual:effort 5d',
		'multiple_durations',
	),
	no(
		'effort 1d | depends z { onstart } | allocate r',
		'actual:end 2026-02-20',
		'effort 1d | depends z { onstart } | allocate r | actual:end 2026-02-20',
		'onstart_wrong_direction',
	),
	no('length 2d', 'actual:effort 2d', 'length 2d | actual:effort 2d', 'effort_no_allocations'),
	no(
		'effort 2d | allocate r | actual:booking r 2026-01-06 +2d { sloppy 2 }',
		'actual:end 2026-01-23',
		'effort 2d | allocate r | actual:end 2026-01-23 | actual:booking r 2026-01-06 +2d { sloppy 2 }',
		'booking_forward_only',
	),
	no(
		'effort 2d | allocate r | actual:booking r 2026-01-06 +2d { sloppy 2 }',
		'actual:start 2026-01-13',
		'effort 2d | allocate r | actual:start 2026-01-13 | actual:booking r 2026-01-06 +2d { sloppy 2 }',
		'start_after_end',
	),
	// Plain ones, for what they would do to a scenario.
	no(
		'effort 2d | allocate r | actual:end 2026-01-23',
		'start 2026-01-06',
		`effort 2d | allocate r | ${START} | actual:end 2026-01-23`,
		null,
	),
];

const SIZE = ['effort 2d', 'length 3d', 'duration 4d', 'milestone'];
const SHAPE = [
	'start 2026-01-12',
	'end 2026-02-20',
	'depends !z',
	'scheduling alap',
	'scheduling asap',
	'priority 300',
	'complete 10',
	'period 2026-01-12 - 2026-02-20',
];
const OWN = [
	'effort 1d',
	'length 5d',
	'start 2026-01-13',
	'end 2026-02-10',
	'complete 40',
	'priority 700',
	'milestone',
];
const CHANGE = [
	...['effort 3d', 'length 2d', 'duration 6d', 'start 2026-01-15', 'end 2026-02-13'],
	...['complete 60', 'priority 800', 'effort', 'length', 'start', 'end', 'complete', 'priority'],
];
const pick = (xs: readonly string[], max: number): fc.Arbitrary<string[]> =>
	fc.subarray([...xs], { maxLength: max });
const prefixed = (xs: readonly string[], scenario: string): string[] =>
	xs.map((x) => `${scenario}:${x}`);

/** A task's statements in any order, valid or not, and changes to make to it one after another. */
export const anyEdits: fc.Arbitrary<{ body: string; changes: string[] }> = fc
	.record({
		size: fc.constantFrom(...SIZE, ''),
		shape: pick(SHAPE, 3),
		people: fc.boolean(),
		// Two sizes in one scenario are an error to begin with.
		actual: pick(OWN, 2).filter(
			(xs) => xs.filter((x) => /^(effort|length|milestone)/.test(x)).length < 2,
		),
		late: pick(OWN, 1),
		changes: fc.array(
			fc.tuple(fc.constantFrom('', 'actual:', 'actual:', 'late:'), fc.constantFrom(...CHANGE)),
			{ minLength: 1, maxLength: 3 },
		),
	})
	.chain((x) => {
		const all = [
			...(x.size ? [x.size] : []),
			...x.shape,
			...(x.people ? ['allocate r'] : []),
			...prefixed(x.actual, 'actual'),
			...prefixed(x.late, 'late'),
			'note "x"',
		];
		return fc.shuffledSubarray(all, { minLength: all.length }).map((list) => ({
			body: list.join(' | '),
			changes: x.changes.map(([scenario, text]) => scenario + text),
		}));
	});
