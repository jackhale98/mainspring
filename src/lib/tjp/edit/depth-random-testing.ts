// SPDX-License-Identifier: GPL-2.0-or-later
// Random plans and edits of release 6, for depth.property.test.ts (the text) and depth.engine.test.ts
// (the schedule): people in a team, two shifts and an odd week, a group of tasks and links both ways.
import fc from 'fast-check';
import { LIMITS } from './limits';
import { SELECT_MODES } from './allocation-options';
import type { EditIntent } from './types';

const maybe = (...texts: readonly string[]): fc.Arbitrary<string> =>
	fc.oneof(fc.constant(''), { weight: 3, arbitrary: fc.constantFrom(...texts) });
const LIMIT = [
	' limits { dailymax 6h }',
	' limits { dailymax 4h { period 2026-01-05 +2w } weeklymax 30h # why\n }',
	' limits { }',
	' act:limits { weeklymax 20h }',
];
const SHIFTS = [
	' shifts early 2026-01-05 +1w',
	' shifts late 2026-01-07 - 2026-01-09, early 2026-01-12 +3d',
	' act:shifts late 2026-01-14 +1w',
];
const OWN = [
	'allocate cy',
	'allocate ana { alternative cy select order }, bo',
	'allocate ana {\n  # first\n  persistent\n  mandatory\n }\n allocate team',
	'allocate ana act:allocate cy { alternative bo }',
];

export const anyPlan: fc.Arbitrary<string> = fc
	.record({
		all: maybe('limits { monthlymax 120h }\n'),
		team: maybe(...LIMIT, ...SHIFTS),
		ana: maybe(...LIMIT, ...SHIFTS),
		cy: maybe(...LIMIT, ...SHIFTS),
		g: maybe(' limits { weeklymax 60h }', ' allocate cy', ' depends !z'),
		a: fc.constantFrom(...OWN),
		aMore: maybe(' limits { dailymax 5h }', ' depends !!z', ' start 2026-01-07', ' precedes !!d'),
		b: fc.constantFrom(...OWN),
		bMore: maybe(
			' depends !a',
			' depends !a { onstart gaplength 1d }',
			' depends !a, !!z { onstart }',
			' depends !a, !!c',
		),
		c: maybe(' depends !g.a { gapduration 1d }', ' depends !g.a', ' depends !z', ' act:depends !z'),
		supplement: maybe(
			'supplement resource cy { limits { dailymax 7h } }\n',
			'supplement task g.a { precedes !b { onend } }\n',
		),
	})
	.map(
		(p) =>
			'project p "P" 2026-01-05 +20w {\n timezone "UTC" now 2026-01-05\n scenario plan "P" { scenario act "A" }\n}\n' +
			'shift early "Early" { workinghours mon - fri 6:00 - 14:00 }\nshift late "Late" { workinghours mon - fri 14:00 - 22:00 }\n' +
			`${p.all}resource team "Team" {${p.team}\n resource ana "Ana" {${p.ana} }\n resource bo "Bo"\n}\nresource cy "Cy" {${p.cy} }\n` +
			`task z "Z" { effort 3d allocate cy }\ntask g "G" {${p.g}\n task a "A" { effort 5d ${p.a}${p.aMore} }\n task b "B" { effort 4d ${p.b}${p.bMore} }\n}\n` +
			`task c "C" { effort 2d allocate bo${p.c} }\ntask d "D" { start 2026-03-02 duration 1w }\n${p.supplement}`,
	);

const person = fc.constantFrom('ana', 'bo', 'cy', 'team');
const task = fc.constantFrom('z', 'g', 'g.a', 'g.b', 'c', 'd');
const day = fc.constantFrom('2026-01-05', '2026-01-08', '2026-01-12', '2026-01-14', '2026-01-19');
const days = {
	shift: fc.constantFrom('early', 'late'),
	resource: person,
	start: day,
	end: fc.constantFrom('+1d', '+3d', '+1w'),
};
const end = fc.constantFrom('start' as const, 'end' as const);

export const anyIntent: fc.Arbitrary<EditIntent> = fc.oneof(
	fc.record({
		type: fc.constant('setAllocation' as const),
		task: fc.constantFrom('g.a', 'g.b', 'z'),
		resource: person,
		alternatives: fc.uniqueArray(person, { maxLength: 2 }),
		select: fc.constantFrom(null, ...SELECT_MODES),
		persistent: fc.boolean(),
		mandatory: fc.boolean(),
	}),
	fc.tuple(fc.boolean(), person, task).chain(([of, r, t]) =>
		fc.record({
			type: fc.constant('setLimit' as const),
			of: fc.constant(of ? ('task' as const) : ('resource' as const)),
			id: fc.constant(of ? t : r),
			limit: fc.constantFrom(...LIMITS.slice(0, 5)),
			value: fc.constantFrom(null, null, '6h', '5d', '9w'),
		}),
	),
	fc.record({
		type: fc.constant('addShift' as const),
		id: fc.constantFrom('early', 'odd'),
		name: fc.constantFrom('Odd', 'A "b"'),
		hours: fc
			.uniqueArray(fc.constantFrom('mon' as const, 'wed' as const, 'sun' as const), {
				minLength: 1,
			})
			.map((ds) => ds.map((d) => [d, d === 'sun' ? [] : [['08:00', '12:00'] as const]] as const)),
	}),
	fc.record({ type: fc.constant('assignShift' as const), ...days }),
	fc.record({ type: fc.constant('removeShift' as const), ...days }),
	// One that SHIFTS has: any days at all are seldom those of a shift.
	fc
		.tuple(
			fc.constantFrom('team', 'ana', 'cy'),
			fc.constantFrom(
				['early', '2026-01-05', '+1w'] as const,
				['late', '2026-01-07', '2026-01-09'] as const,
				['early', '2026-01-12', '+3d'] as const,
			),
		)
		.map(([resource, [shift, start, end]]) => ({
			type: 'removeShift' as const,
			...{ resource, shift, start, end },
		})),
	fc
		.record({
			link: fc.constantFrom(
				['g.b', 'g.a'],
				['c', 'g.a'],
				['g.a', 'z'],
				['g', 'z'],
				['c', 'z'],
				['d', 'g.a'],
			),
			from: end,
			to: end,
		})
		.map(({ link: [t = '', target = ''], from, to }) => ({
			type: 'setLinkEnds' as const,
			task: t,
			target,
			from,
			to,
		})),
);

/** `anyPlan` with flags, sometimes a macro that may be about people, sometimes in two files. */
export const anyTeamPlan: fc.Arbitrary<Record<string, string>> = fc
	.record({
		plan: anyPlan,
		flags: maybe('flags old\n', 'flags ph, old\n'),
		team: maybe('flags ph', 'act:flags ph', 'flags old # ours\n'),
		macro: fc.oneof(
			{ weight: 6, arbitrary: fc.constant(['', ''] as const) },
			fc.constantFrom(
				['allocate ana', 'effort 1d ${who}'] as const,
				['responsible ana', 'effort 1d allocate bo ${who}'] as const,
				['cy', 'effort 1d allocate bo { alternative ${who} }'] as const,
			),
		),
		split: fc.boolean(),
	})
	.map(({ plan, flags, team, macro: [macro, task], split }) => {
		const known = /\bflags (ph, )?old\n/.exec(flags) !== null;
		const people = plan.indexOf(
			plan.includes('limits { monthlymax 120h }') ? 'limits { mon' : 'resource team',
		);
		const tasks = plan.indexOf('task z');
		const own = known && (!team.includes('ph') || flags.includes('ph')) ? team : '';
		const head = `${plan.slice(0, people)}${macro && `macro who [${macro}]\n`}`;
		const team2 = `${flags}${plan.slice(people, tasks)}`.replace(
			' resource ana "Ana" {',
			() => ` ${own}\n resource ana "Ana" {`,
		);
		const rest = `${plan.slice(tasks)}${task && `task m "M" { ${task} }\n`}`;
		const files: Record<string, string> = split
			? { 'plan.tjp': `${head}include "people.tji"\n${rest}`, 'people.tji': team2 }
			: { 'plan.tjp': head + team2 + rest };
		return files;
	});

export const anySwap = fc
	.uniqueArray(person, { minLength: 2, maxLength: 2 })
	.map(([from = '', to = '']) => ({ type: 'replacePerson' as const, from, to }));
export const anyFlag = fc.oneof(
	{
		weight: 3,
		arbitrary: fc.record({
			type: fc.constant('setResourceFlag' as const),
			resource: person,
			flag: fc.constantFrom('ph', 'old', 'odd'),
			on: fc.boolean(),
		}),
	},
	// Only the team has flags to take off.
	fc.record({
		type: fc.constant('setResourceFlag' as const),
		resource: fc.constant('team'),
		flag: fc.constantFrom('ph', 'old'),
		on: fc.constant(false),
	}),
);
