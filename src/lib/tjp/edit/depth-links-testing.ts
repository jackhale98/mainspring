// SPDX-License-Identifier: GPL-2.0-or-later
// The cases of setLinkEnds (depth-testing.ts).
import { by, edit, HEADER, no, SCENARIOS, type Edited, type Refusal } from './depth-testing';
import type { IntentOf } from './types';

const RES = 'resource ana "Ana"\nresource bo "Bo"\n';
/** `a` with `x`, then `b` with `y`. */
const pair = (x: string, y: string, head = HEADER): string =>
	`${head}${RES}task a "A" {\n  effort 3d\n  allocate ana${x}\n}\ntask b "B" {\n  effort 2d\n  allocate bo${y}\n}\n`;
const ends = (
	from: 'start' | 'end',
	to?: 'start' | 'end',
	task = 'b',
	target = 'a',
): IntentOf<'setLinkEnds'> => ({ type: 'setLinkEnds', task, target, from, ...(to ? { to } : {}) });
const D = '\n  depends !a';
const LATER = '\n  start 2026-01-19';
const FF = '\n  precedes !b { onend gapduration 1d }';

export const LINKS: readonly Edited[] = [
	edit('start to start', pair('', D), ends('start'), [['!a', '!a { onstart }']], {
		a: '01-05 09:00 > 01-07 17:00 | ana 01-05 8h, ana 01-06 8h, ana 01-07 8h',
		b: '01-05 09:00 > 01-06 17:00 | bo 01-05 8h, bo 01-06 8h',
	}),
	edit(
		'start to start, with its gap',
		pair('', `${D} { gaplength 1d }`),
		ends('start', 'start'),
		[['gaplength 1d }', 'gaplength 1d onstart }']],
		{
			a: '01-05 09:00 > 01-07 17:00 | ana 01-05 8h, ana 01-06 8h, ana 01-07 8h',
			b: '01-06 09:00 > 01-07 17:00 | bo 01-06 8h, bo 01-07 8h',
		},
	),
	edit(
		'back to finish to start',
		pair('', `${D} {\n    # lag\n    gaplength 1d\n    onstart\n  }`),
		ends('end'),
		[['    onstart\n', '']],
		{
			a: '01-05 09:00 > 01-07 17:00 | ana 01-05 8h, ana 01-06 8h, ana 01-07 8h',
			b: '01-09 09:00 > 01-12 17:00 | bo 01-09 8h, bo 01-12 8h',
		},
	),
	edit('without a word left, without a body', pair('', `${D} { onstart }`), ends('end'), [
		['!a { onstart }', '!a'],
	]),
	edit(
		'finish to finish, where the successor has a date',
		pair('', `${LATER}${D} { gapduration 1d }`),
		ends('end', 'end'),
		[
			['allocate ana', 'precedes !b { onend gapduration 1d }\n  allocate ana'],
			[`${D} { gapduration 1d }`, ''],
		],
		{
			a: '01-15 09:00 > 01-19 17:00 | ana 01-15 8h, ana 01-16 8h, ana 01-19 8h',
			b: '01-19 09:00 > 01-20 17:00 | bo 01-19 8h, bo 01-20 8h',
		},
	),
	edit(
		'finish to finish back to finish to start',
		pair(FF, LATER),
		ends('end', 'start'),
		[
			[FF, ''],
			['2026-01-19\n', '2026-01-19\n  depends !a { gapduration 1d }\n'],
		],
		{
			a: '01-05 09:00 > 01-07 17:00 | ana 01-05 8h, ana 01-06 8h, ana 01-07 8h',
			b: '01-19 09:00 > 01-20 17:00 | bo 01-19 8h, bo 01-20 8h',
		},
	),
	edit('finish to finish to start to start', pair(FF, ''), ends('start'), [
		[FF, ''],
		['allocate bo', 'depends !a { onstart gapduration 1d }\n  allocate bo'],
	]),
	edit(
		'a `precedes` that is finish to start, in place',
		pair('\n  precedes !b { gapduration 1d }', LATER),
		ends('end', 'end'),
		[['gapduration 1d', 'gapduration 1d onend']],
		{
			a: '01-15 09:00 > 01-19 17:00 | ana 01-15 8h, ana 01-16 8h, ana 01-19 8h',
			b: '01-19 09:00 > 01-20 17:00 | bo 01-19 8h, bo 01-20 8h',
		},
	),
];

export const LINKS_REFUSED: readonly Refusal[] = [
	no('start to finish', 'unsupported-form', pair('', D), ends('start', 'end')),
	no('no link', 'unknown-target', pair('', ''), ends('start')),
	no(
		'a start to start on a task planned backwards',
		'conflicting-attribute',
		pair('', `${D}\n  end 2026-02-02`),
		ends('start'),
		by('onstart_wrong_direction', '!a', '!a { onstart }'),
	),
	no(
		'a finish to finish on one planned forwards',
		'conflicting-attribute',
		pair('\n  scheduling asap', LATER + D),
		ends('end', 'end'),
		by(
			'onend_wrong_direction',
			'\n  scheduling asap',
			'\n  precedes !b { onend }\n  scheduling asap',
		),
	),
	no(
		'a finish to finish on one with an end: it would win',
		'conflicting-attribute',
		pair('\n  end 2026-01-30', LATER + D),
		ends('end', 'end'),
	),
	no(
		'a finish to finish on one with a start and a size',
		'conflicting-attribute',
		pair('\n  start 2026-01-07', LATER + D),
		ends('end', 'end'),
		by(
			'task_overspecified',
			'\n  start 2026-01-07',
			'\n  start 2026-01-07\n  precedes !b { onend }',
		),
	),
	no(
		'a finish to finish on one the successor waits for, by another task',
		'cycle',
		`${pair('', D)}task c "C" { duration 1d depends a }\nsupplement task b { depends c }\n`,
		ends('end', 'end'),
		by('deadlock', '  allocate ana\n}', '  allocate ana\n  precedes !b { onend }\n}', [D, '']),
	),
	no(
		'a finish to finish between groups, one of which waits for the other',
		'cycle',
		`${HEADER}${RES}task g "G" { task a "A" { effort 1d allocate ana } }\ntask h "H" {\n  depends !g\n  task b "B" { effort 2d allocate bo depends !!g.a { gapduration 1d } }\n}\n`,
		ends('end', 'end', 'h.b', 'g.a'),
		by('deadlock', 'allocate ana', 'allocate ana precedes !!h.b { onend }', [
			' depends !!g.a { gapduration 1d }',
			'',
		]),
	),
	no(
		'the link of the group',
		'inherited',
		`${HEADER}${RES}task a "A" { effort 1d allocate ana }\ntask g "G" {\n  depends !a\n  task b "B" { effort 1d allocate bo }\n}\n`,
		ends('start', undefined, 'g.b'),
	),
	no(
		'the link of one scenario',
		'conflicting-attribute',
		pair('', '\n  act:depends !a', SCENARIOS),
		ends('start'),
	),
	no(
		'a comment in one that would move',
		'unsupported-form',
		pair('', `${LATER}${D} {\n    gaplength 1d # lag\n  }`),
		ends('end', 'end'),
	),
	no(
		'a macro in the link',
		'text-only',
		pair('', `${D} { \${lag} }`, `${HEADER}macro lag [gaplength 1d]\n`),
		ends('start'),
	),
];
