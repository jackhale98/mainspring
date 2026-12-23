// SPDX-License-Identifier: GPL-2.0-or-later
// The cases of addShift, assignShift and removeShift (depth-testing.ts).
import { by, edit, HEADER, no, SCENARIOS, type Edited, type Refusal } from './depth-testing';
import type { EditIntent, IntentOf } from './types';

const EARLY = 'shift early "Early" {\n  workinghours mon - fri 6:00 - 14:00\n}\n';
const LATE = 'shift late "Late" {\n  workinghours mon - fri 14:00 - 22:00\n}\n';
const WORK = 'task a "A" {\n  effort 4d\n  allocate ana\n}\n';
const ANA = 'resource ana "Ana"\n';
const on = (list: string, more = ''): string =>
	`${HEADER}${EARLY}${LATE}resource ana "Ana" {\n  shifts ${list}\n${more}}\n${WORK}`;

const shift = (more: Partial<IntentOf<'addShift'>> = {}): IntentOf<'addShift'> => ({
	type: 'addShift',
	id: 'late',
	name: 'Late',
	hours: (['mon', 'tue', 'wed', 'thu', 'fri'] as const).map((d) => [d, [['14:00', '22:00']]]),
	...more,
});
const assign = (
	name: string,
	start: string,
	end: string,
	resource = 'ana',
): IntentOf<'assignShift'> => ({ type: 'assignShift', resource, shift: name, start, end });
const off = (name: string, start: string, end: string): EditIntent => ({
	...assign(name, start, end),
	type: 'removeShift',
});

export const SHIFTS: readonly Edited[] = [
	edit('a new one, after the last', HEADER + EARLY + ANA + WORK, shift(), [[EARLY, EARLY + LATE]]),
	edit(
		'a new one, below the project header',
		HEADER + ANA + WORK,
		shift({
			id: 'odd',
			name: 'Odd "days"',
			hours: [
				[
					'mon',
					[
						['08:00', '12:00'],
						['13:00', '15:00'],
					],
				],
				['tue', []],
				[
					'wed',
					[
						['08:00', '12:00'],
						['13:00', '15:00'],
					],
				],
			],
		}),
		[
			[
				'}\n',
				'}\nshift odd "Odd \\"days\\"" {\n  workinghours mon, wed 8:00 - 12:00, 13:00 - 15:00\n  workinghours tue off\n}\n',
			],
		],
	),
	edit(
		'a person for a while',
		HEADER + EARLY + LATE + ANA + WORK,
		assign('late', '2026-01-06', '2026-01-08'),
		[['"Ana"\n', '"Ana" {\n  shifts late 2026-01-06 - 2026-01-08\n}\n']],
		{ a: '01-05 09:00 > 01-08 17:00 | ana 01-05 8h, ana 01-06 8h, ana 01-07 8h, ana 01-08 8h' },
	),
	edit(
		'the next one, right after the one there is',
		on('early 2026-01-05 - 2026-01-07'),
		assign('late', '2026-01-07', '2026-01-09'),
		[['01-07\n', '01-07, late 2026-01-07 - 2026-01-09\n']],
		{ a: '01-05 06:00 > 01-08 22:00 | ana 01-05 8h, ana 01-06 8h, ana 01-07 8h, ana 01-08 8h' },
	),
	edit(
		'a team, above its members',
		`${HEADER}${EARLY}resource team "Team" {\n  ${ANA}}\n${WORK}`,
		assign('early', '2026-01-05', '2026-01-10', 'team'),
		[['"Team" {\n', '"Team" {\n  shifts early 2026-01-05 - 2026-01-10\n']],
		{ a: '01-05 06:00 > 01-08 14:00 | ana 01-05 8h, ana 01-06 8h, ana 01-07 8h, ana 01-08 8h' },
	),
	edit(
		'with other hours below, after them',
		`${HEADER}${EARLY}resource ana "Ana" {\n  workinghours fri off\n}\n${WORK}`,
		assign('early', '2026-01-05', '+2d'),
		[['fri off\n', 'fri off\n  shifts early 2026-01-05 - 2026-01-07\n']],
		{ a: '01-05 06:00 > 01-08 17:00 | ana 01-05 8h, ana 01-06 8h, ana 01-07 8h, ana 01-08 8h' },
	),
	edit(
		'off it for good',
		on('early 2026-01-05 - 2026-01-10'),
		off('early', '2026-01-05', '2026-01-10'),
		[['  shifts early 2026-01-05 - 2026-01-10\n', '']],
		{ a: '01-05 09:00 > 01-08 17:00 | ana 01-05 8h, ana 01-06 8h, ana 01-07 8h, ana 01-08 8h' },
	),
	edit(
		'off it for some days in the middle',
		on('early 2026-01-05 - 2026-01-10'),
		off('early', '2026-01-06', '2026-01-08'),
		[['2026-01-05 - 2026-01-10', '2026-01-05 - 2026-01-06, early 2026-01-08 - 2026-01-10']],
		{ a: '01-05 06:00 > 01-08 14:00 | ana 01-05 8h, ana 01-06 8h, ana 01-07 8h, ana 01-08 8h' },
	),
	edit(
		'off it over an edge, and the other one stays',
		on('early 2026-01-05 +1w, late 2026-01-12 +1w'),
		off('early', '2026-01-07', '2026-01-20'),
		[['early 2026-01-05 +1w', 'early 2026-01-05 - 2026-01-07']],
		{ a: '01-05 06:00 > 01-08 17:00 | ana 01-05 8h, ana 01-06 8h, ana 01-07 8h, ana 01-08 8h' },
	),
	edit(
		'one of several',
		on('early 2026-01-05 +1w, late 2026-01-12 +1w'),
		off('late', '2026-01-12', '2026-01-19'),
		[[', late 2026-01-12 +1w', '']],
	),
	edit(
		'before the one there is',
		on('late 2026-01-07 - 2026-01-09'),
		assign('early', '2026-01-05', '2026-01-07'),
		[['late 2026-01-07', 'early 2026-01-05 - 2026-01-07, late 2026-01-07']],
		{ a: '01-05 06:00 > 01-08 22:00 | ana 01-05 8h, ana 01-06 8h, ana 01-07 8h, ana 01-08 8h' },
	),
	edit(
		"in a statement of its own, where the team's comes later",
		`${HEADER}${EARLY}${LATE}resource team "Team" {\n  shifts late 2026-02-02 +1w\n  resource ana "Ana" {\n    shifts early 2026-01-05 - 2026-01-06 # try\n  }\n}\n${WORK}`,
		assign('early', '2026-01-07', '2026-01-08'),
		[['# try\n', '# try\n    shifts early 2026-01-07 - 2026-01-08\n']],
		{ a: '01-05 06:00 > 01-08 17:00 | ana 01-05 8h, ana 01-06 8h, ana 01-07 8h, ana 01-08 8h' },
	),
	edit(
		"off it in the middle, where the team's comes later",
		`${HEADER}${EARLY}${LATE}resource team "Team" {\n  shifts late 2026-02-02 +1w\n  resource ana "Ana" { shifts early 2026-01-05 - 2026-01-10 }\n}\n${WORK}`,
		off('early', '2026-01-06', '2026-01-08'),
		[['2026-01-05 - 2026-01-10', '2026-01-05 - 2026-01-06 shifts early 2026-01-08 - 2026-01-10']],
		{ a: '01-05 06:00 > 01-08 14:00 | ana 01-05 8h, ana 01-06 8h, ana 01-07 8h, ana 01-08 8h' },
	),
	edit(
		'beside a comment',
		on('early 2026-01-05 +1w # for the launch'),
		assign('late', '2026-01-12', '2026-01-17'),
		[['+1w #', '+1w, late 2026-01-12 - 2026-01-17 #']],
	),
];

const PLAIN = HEADER + EARLY + LATE + ANA + WORK;
const TEAMS = `${HEADER}${EARLY}${LATE}resource team "Team" {\n  shifts early 2026-01-05 - 2026-01-10\n  ${ANA}}\n${WORK}`;
const taken = 'shift_assignment_overlap';

export const SHIFTS_REFUSED: readonly Refusal[] = [
	no('an id there is', 'id-collision', PLAIN, shift(), by('shift_exists', LATE, LATE + LATE)),
	no(
		'an id inside another shift',
		'id-collision',
		PLAIN.replace('14:00\n}', '14:00\n  shift inner "I" { workinghours fri off }\n}'),
		shift({ id: 'inner' }),
		by('shift_exists', LATE, `${LATE}shift inner "I2"\n`),
	),
	no('no id', 'invalid-value', PLAIN, shift({ id: 'a b' })),
	no('no hours at all', 'invalid-value', PLAIN, shift({ id: 'new', hours: [] })),
	no(
		'hours that end before they start',
		'invalid-value',
		PLAIN,
		shift({ id: 'new', hours: [['mon', [['14:00', '6:00']]]] }),
		by('time_interval', '6:00 - 14:00', '14:00 - 6:00'),
	),
	no('text that a macro would read', 'unsafe-text', PLAIN, shift({ id: 'new', name: '${x}' })),
	no(
		'shared time with another shift',
		'conflicting-attribute',
		on('early 2026-01-05 - 2026-01-10'),
		assign('late', '2026-01-09', '2026-01-12'),
		by(taken, '01-10\n', '01-10, late 2026-01-09 - 2026-01-12\n'),
	),
	no(
		'more of the same shift over the days it has',
		'conflicting-attribute',
		on('early 2026-01-05 - 2026-01-10'),
		assign('early', '2026-01-09', '2026-01-12'),
		by(taken, '01-10\n', '01-10, early 2026-01-09 - 2026-01-12\n'),
	),
	no(
		"shared time with the team's",
		'conflicting-attribute',
		TEAMS,
		assign('late', '2026-01-09', '2026-01-12'),
		by(taken, '"Ana"', '"Ana" { shifts late 2026-01-09 - 2026-01-12 }'),
	),
	no(
		"a team over a member's",
		'conflicting-attribute',
		`${HEADER}${EARLY}${LATE}resource team "Team" {\n  resource ana "Ana" { shifts late 2026-01-05 +1w }\n}\n${WORK}`,
		assign('early', '2026-01-09', '2026-01-12', 'team'),
		by(taken, '"Team" {', '"Team" { shifts early 2026-01-09 - 2026-01-12'),
	),
	no(
		"shared time with a scenario's",
		'conflicting-attribute',
		on('early 2026-01-05 - 2026-01-07', '  act:shifts late 2026-01-12 +1w\n').replace(
			HEADER,
			SCENARIOS,
		),
		assign('early', '2026-01-12', '2026-01-14'),
		by(taken, '01-07\n', '01-07, early 2026-01-12 - 2026-01-14\n'),
	),
	no(
		"a team's, after which a member's list is out of order",
		'conflicting-attribute',
		`${HEADER}${EARLY}${LATE}resource team "Team" {\n  resource ana "Ana" { shifts early 2026-01-05 +1d, late 2026-01-07 +1d }\n}\n${WORK}`,
		assign('early', '2026-02-02', '+1w', 'team'),
		by('duplicate_in_list', '"Team" {', '"Team" { shifts early 2026-02-02 +1w'),
	),
	no(
		'a shift declared below',
		'unknown-target',
		HEADER + ANA + EARLY + WORK,
		assign('early', '2026-01-05', '+1w'),
		by('shift_id_expected', '"Ana"', '"Ana" { shifts early 2026-01-05 +1w }'),
	),
	no('no such shift', 'unknown-target', PLAIN, assign('night', '2026-01-05', '+1w')),
	no(
		'an end before the start',
		'invalid-value',
		PLAIN,
		assign('late', '2026-01-09', '2026-01-06'),
		by('start_before_end', '"Ana"', '"Ana" { shifts late 2026-01-09 - 2026-01-06 }'),
	),
	no(
		'off the time steps',
		'booking-resolution',
		PLAIN,
		assign('late', '2026-01-09-10:10', '2026-01-10'),
		by('misaligned_date', '"Ana"', '"Ana" { shifts late 2026-01-09-10:10 - 2026-01-10 }'),
	),
	no("off the team's", 'inherited', TEAMS, off('early', '2026-01-05', '2026-01-07')),
	no(
		"off the team's and an own one",
		'inherited',
		TEAMS.replace('"Ana"', '"Ana" { shifts early 2026-02-02 +1w }'),
		off('early', '2026-01-05', '2026-02-09'),
	),
	no(
		"off a list that overwrote a scenario's above it",
		'conflicting-attribute',
		`${SCENARIOS}${EARLY}${LATE}resource ana "Ana" {\n  act:shifts late 2026-01-05 +1d\n  shifts early 2026-01-07 +1d\n}\n${WORK}`,
		off('early', '2026-01-07', '2026-01-08'),
	),
	no(
		"off a scenario's",
		'conflicting-attribute',
		on('late 2026-01-05 - 2026-01-07', '  act:shifts early 2026-01-12 +1w\n').replace(
			HEADER,
			SCENARIOS,
		),
		off('early', '2026-01-12', '2026-01-19'),
	),
	no(
		'a comment in what goes',
		'unsupported-form',
		on('early /* x */ 2026-01-05 +1w'),
		off('early', '2026-01-05', '2026-01-12'),
	),
	no(
		'a macro in the list',
		'text-only',
		on('early ${w}').replace(EARLY, `macro w [2026-01-05 +1w]\n${EARLY}`),
		assign('late', '2026-01-12', '+1w'),
	),
	no(
		'a macro in the person',
		'macro-in-body',
		PLAIN.replace(EARLY, `macro w [shifts early 2026-01-05 +1w]\n${EARLY}`).replace(
			'"Ana"',
			'"Ana" { ${w} }',
		),
		assign('late', '2026-01-12', '+1w'),
	),
];
