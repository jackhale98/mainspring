// SPDX-License-Identifier: GPL-2.0-or-later
// The cases of setLimit (depth-testing.ts).
import {
	by,
	edit,
	HEADER,
	no,
	PEOPLE,
	SCENARIOS,
	TASK,
	type Edited,
	type Refusal,
	type Swap,
} from './depth-testing';
import type { IntentOf } from './types';

const limit = (
	id: string,
	name: string,
	value: string | null,
	of: 'task' | 'resource' = 'resource',
): IntentOf<'setLimit'> => ({ type: 'setLimit', of, id, limit: name, value });
const person = (body: string, more = ''): string =>
	`${HEADER}resource ana "Ana" {\n${body}}\n${more}${TASK}`;
const TEAM = (member = '', team = '  limits { dailymax 4h }\n', above = ''): string =>
	`${HEADER}${above}resource team "Team" {\n${team}  resource ana "Ana"${member}\n}\n${TASK}`;
const limited = (
	name: string,
	plan: string,
	intent: Edited['intent'],
	swap: Swap,
	plans?: Edited['plans'],
): Edited => edit(name, plan, intent, [swap], plans);

export const LIMITED: readonly Edited[] = [
	limited(
		'the first of a person',
		person('  email "ana@example.org"\n'),
		limit('ana', 'dailymax', '4h'),
		['org"\n', 'org"\n  limits { dailymax 4h }\n'],
		{
			a: '01-05 09:00 > 01-12 13:00 | ana 01-05 4h, ana 01-06 4h, ana 01-07 4h, ana 01-08 4h, ana 01-09 4h, ana 01-12 4h',
		},
	),
	limited(
		'the first of a person without a body',
		HEADER + PEOPLE + TASK,
		limit('ana', 'weeklymax', '2d'),
		['"Ana"\n', '"Ana" {\n  limits { weeklymax 2d }\n}\n'],
		{ a: '01-05 09:00 > 01-12 17:00 | ana 01-05 8h, ana 01-06 8h, ana 01-12 8h' },
	),
	limited(
		'one more',
		person('  limits { dailymax 4h }\n'),
		limit('ana', 'weeklymax', '10h'),
		['4h }', '4h weeklymax 10h }'],
		{
			a: '01-05 09:00 > 01-19 13:00 | ana 01-05 4h, ana 01-06 4h, ana 01-07 2h, ana 01-12 4h, ana 01-13 4h, ana 01-14 2h, ana 01-19 4h',
		},
	),
	limited(
		'one more on a line of its own',
		person('  limits {\n    dailymax 4h # mornings\n  }\n'),
		limit('ana', 'maximum', '5w'),
		['mornings\n', 'mornings\n    maximum 5w\n'],
	),
	limited(
		'another value; the one with a period stays',
		person('  limits {\n    dailymax 2h { period 2026-01-05 +1w }\n    dailymax 4h\n  }\n'),
		limit('ana', 'dailymax', '6h'),
		['dailymax 4h', 'dailymax 6h'],
		{
			a: '01-05 09:00 > 01-14 11:00 | ana 01-05 2h, ana 01-06 2h, ana 01-07 2h, ana 01-08 2h, ana 01-09 2h, ana 01-12 6h, ana 01-13 6h, ana 01-14 2h',
		},
	),
	limited(
		'with what the team has, as its own set replaces it',
		TEAM(),
		limit('ana', 'weeklymax', '10h'),
		['"Ana"\n', '"Ana" {\n    limits {\n      dailymax 4h\n      weeklymax 10h\n    }\n  }\n'],
		{
			a: '01-05 09:00 > 01-19 13:00 | ana 01-05 4h, ana 01-06 4h, ana 01-07 2h, ana 01-12 4h, ana 01-13 4h, ana 01-14 2h, ana 01-19 4h',
		},
	),
	limited(
		'with what everyone has',
		TEAM(undefined, '', 'limits { dailymax 4h { start 2026-01-07 } dailymax 6h }\n'),
		limit('ana', 'dailymax', '7h'),
		[
			'"Ana"\n',
			'"Ana" {\n    limits {\n      dailymax 4h { start 2026-01-07 }\n      dailymax 7h\n    }\n  }\n',
		],
		{
			a: '01-05 09:00 > 01-09 11:00 | ana 01-05 7h, ana 01-06 7h, ana 01-07 4h, ana 01-08 4h, ana 01-09 2h',
		},
	),
	limited(
		'of a team, above its members',
		TEAM(' { }', '  email "t@example.org"\n'),
		limit('team', 'dailymax', '4h'),
		['org"\n', 'org"\n  limits { dailymax 4h }\n'],
		{
			a: '01-05 09:00 > 01-12 13:00 | ana 01-05 4h, ana 01-06 4h, ana 01-07 4h, ana 01-08 4h, ana 01-09 4h, ana 01-12 4h',
		},
	),
	limited(
		'of a task',
		HEADER + PEOPLE + TASK.replace('ana', 'ana, bo'),
		limit('a', 'dailymax', '8h', 'task'),
		['ana, bo\n', 'ana, bo\n  limits { dailymax 8h }\n'],
		{
			a: '01-05 09:00 > 01-07 13:00 | ana 01-05 4h, ana 01-06 4h, ana 01-07 4h, bo 01-05 4h, bo 01-06 4h, bo 01-07 4h',
		},
	),
	limited(
		'of a group of tasks, above them',
		`${HEADER}${PEOPLE}task g "G" {\n  ${TASK}}\n`,
		limit('g', 'dailymax', '4h', 'task'),
		['"G" {\n', '"G" {\n  limits { dailymax 4h }\n'],
		{
			a: '01-05 09:00 > 01-12 13:00 | ana 01-05 4h, ana 01-06 4h, ana 01-07 4h, ana 01-08 4h, ana 01-09 4h, ana 01-12 4h',
		},
	),
	limited(
		'the last gone, with its statement',
		person('  limits { dailymax 4h }\n  email "ana@example.org"\n'),
		limit('ana', 'dailymax', null),
		['  limits { dailymax 4h }\n', ''],
		{ a: '01-05 09:00 > 01-07 17:00 | ana 01-05 8h, ana 01-06 8h, ana 01-07 8h' },
	),
	limited(
		"the last gone: the team's hold again",
		TEAM(' {\n    limits { weeklymax 10h }\n  }'),
		limit('ana', 'weeklymax', null),
		['    limits { weeklymax 10h }\n', ''],
		{
			a: '01-05 09:00 > 01-12 13:00 | ana 01-05 4h, ana 01-06 4h, ana 01-07 4h, ana 01-08 4h, ana 01-09 4h, ana 01-12 4h',
		},
	),
	limited(
		"the last gone above a scenario's, which held already",
		`${SCENARIOS}resource ana "Ana" {\n  limits { dailymax 4h }\n  act:limits { dailymax 2h }\n}\n${TASK}`,
		limit('ana', 'dailymax', null),
		['  limits { dailymax 4h }\n', ''],
	),
	limited(
		'one of two gone',
		person('  limits { dailymax 4h weeklymax 10h }\n'),
		limit('ana', 'dailymax', null),
		['{ dailymax 4h weeklymax', '{ weeklymax'],
		{
			a: '01-05 09:00 > 01-19 13:00 | ana 01-05 8h, ana 01-06 2h, ana 01-12 8h, ana 01-13 2h, ana 01-19 4h',
		},
	),
	limited(
		'in the supplement that has it',
		`${HEADER}${PEOPLE}supplement resource ana {\n  limits { dailymax 4h }\n}\n${TASK}`,
		limit('ana', 'dailymax', '2h'),
		['4h', '2h'],
		{
			a: '01-05 09:00 > 01-20 11:00 | ana 01-05 2h, ana 01-06 2h, ana 01-07 2h, ana 01-08 2h, ana 01-09 2h, ana 01-12 2h, ana 01-13 2h, ana 01-14 2h, ana 01-15 2h, ana 01-16 2h, ana 01-19 2h, ana 01-20 2h',
		},
	),
	limited(
		'the plain one above that of a scenario',
		`${SCENARIOS}resource ana "Ana" {\n  act:limits { dailymax 2h }\n}\n${TASK}`,
		limit('ana', 'dailymax', '4h'),
		['  act:limits', '  limits { dailymax 4h }\n  act:limits'],
		{
			a: '01-05 09:00 > 01-12 13:00 | ana 01-05 4h, ana 01-06 4h, ana 01-07 4h, ana 01-08 4h, ana 01-09 4h, ana 01-12 4h',
			'act:a':
				'01-05 09:00 > 01-20 11:00 | ana 01-05 2h, ana 01-06 2h, ana 01-07 2h, ana 01-08 2h, ana 01-09 2h, ana 01-12 2h, ana 01-13 2h, ana 01-14 2h, ana 01-15 2h, ana 01-16 2h, ana 01-19 2h, ana 01-20 2h',
		},
	),
];

const FOUR = '  limits { dailymax 4h }\n';

export const LIMITS_REFUSED: readonly Refusal[] = [
	no(
		'no such limit',
		'invalid-value',
		person(FOUR),
		limit('ana', 'yearlymax', '4h'),
		by('no_reduce', 'dailymax', 'yearlymax'),
	),
	no(
		'no unit',
		'invalid-value',
		person(FOUR),
		limit('ana', 'dailymax', '4'),
		by('no_reduce', '4h', '4'),
	),
	no(
		'nothing',
		'invalid-value',
		person(FOUR),
		limit('ana', 'dailymax', '0h'),
		by('working_duration_too_small', '4h', '0h'),
	),
	no(
		'less than a time step',
		'invalid-value',
		person(FOUR),
		limit('ana', 'dailymax', '20min'),
		by('working_duration_too_small', '4h', '20min'),
	),
	no(
		'only one with a period to change',
		'unsupported-form',
		person('  limits { dailymax 2h { period 2026-01-05 +1w } }\n'),
		limit('ana', 'dailymax', '4h'),
	),
	no(
		'only one with a period to remove',
		'unsupported-form',
		person('  limits { dailymax 2h { period 2026-01-05 +1w } }\n'),
		limit('ana', 'dailymax', null),
	),
	no("one of the team's to remove", 'inherited', TEAM(), limit('ana', 'dailymax', null)),
	no(
		'below the members, who do not get it',
		'unsupported-form',
		`${HEADER}resource team "Team" {\n  resource ana "Ana"\n${FOUR}}\n${TASK}`,
		limit('team', 'dailymax', '2h'),
	),
	no(
		"a first one over the team's of a scenario",
		'conflicting-attribute',
		TEAM(undefined, '  act:limits { dailymax 2h }\n').replace(HEADER, SCENARIOS),
		limit('ana', 'dailymax', '4h'),
	),
	no(
		'a comment in the last one',
		'unsupported-form',
		TEAM(' {\n    limits {\n      # mornings\n      weeklymax 10h\n    }\n  }'),
		limit('ana', 'weeklymax', null),
	),
	no(
		'a comment inside the value to change',
		'unsupported-form',
		person('  limits { dailymax /* mornings */ 4h }\n'),
		limit('ana', 'dailymax', '6h'),
	),
	no(
		'a comment inside one of two to remove',
		'unsupported-form',
		person('  limits { dailymax /* mornings */ 4h weeklymax 20h }\n'),
		limit('ana', 'dailymax', null),
	),
	no(
		"the last one, which overwrote a scenario's above it",
		'conflicting-attribute',
		`${SCENARIOS}resource ana "Ana" {\n  act:limits { dailymax 2h }\n${FOUR}}\n${TASK}`,
		limit('ana', 'dailymax', null),
	),
	no(
		'a macro in the limits',
		'text-only',
		`${HEADER}macro day [dailymax 4h]\nresource ana "Ana" {\n  limits { \${day} }\n}\n${TASK}`,
		limit('ana', 'dailymax', '2h'),
	),
	no(
		"a macro in the team's",
		'text-only',
		TEAM(undefined, '  limits { ${day} }\n', 'macro day [dailymax 4h]\n'),
		limit('ana', 'weeklymax', '10h'),
	),
	no(
		'a macro that writes them for everyone',
		'macro-in-body',
		`${HEADER}macro all [limits { dailymax 4h }]\n\${all}\n${PEOPLE}${TASK}`,
		limit('ana', 'weeklymax', '10h'),
	),
];
