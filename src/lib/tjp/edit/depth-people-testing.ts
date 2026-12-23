// SPDX-License-Identifier: GPL-2.0-or-later
// The cases of replacePerson and setResourceFlag (depth-testing.ts).
import { by, edit, HEADER, no, PEOPLE, SCENARIOS, TASK } from './depth-testing';
import type { Edited, Refusal, Swap } from './depth-testing';
import type { IntentOf } from './types';

const swap = (from = 'ana', to = 'bo'): IntentOf<'replacePerson'> => ({
	type: 'replacePerson',
	from,
	to,
});
const PLAN = HEADER + PEOPLE;
const on = (list: string, id = 'a'): string =>
	`task ${id} "T" {\n  effort 3d\n  allocate ${list}\n}\n`;
const item = (name: string, was: string, want: string): Edited =>
	edit(name, PLAN + on(was), swap(), [[`allocate ${was}`, `allocate ${want}`]]);
const CAPPED =
	'task a "A" {\n  effort 12h\n  limits { dailymax 4h { resources ana } }\n  allocate ana\n}\n';
const TEAM = 'resource team "Team" {\n  resource di "Di"\n}\n';

export const SWAPS: readonly Edited[] = [
	edit(
		'every task, the other text as it is',
		`${PLAN}${TASK}# Ana\n${on('cy, ana', 'b')}`,
		swap(),
		[
			['  allocate ana', '  allocate bo'],
			['allocate cy, ana', 'allocate cy, bo'],
		],
		{ a: '01-05 09:00 > 01-07 17:00 | bo 01-05 8h, bo 01-06 8h, bo 01-07 8h' },
	),
	item('options stay', 'ana { persistent mandatory }', 'bo { persistent mandatory }'),
	item(
		'an alternative',
		'cy { alternative ana select order }',
		'cy { alternative bo select order }',
	),
	item('the person and an alternative', 'ana { alternative cy }, cy', 'bo { alternative cy }, cy'),
	item('an alternative there is already', 'cy { alternative ana, bo }', 'cy { alternative bo }'),
	item('their own alternative', 'bo { alternative ana, cy }', 'bo { alternative cy }'),
	item('the only alternative of the other', 'bo { alternative ana }', 'bo'),
	item('what else is there stays', 'bo { alternative ana persistent }', 'bo { persistent }'),
	item(
		'two statements of alternatives',
		'cy { alternative ana alternative ana }',
		'cy { alternative bo }',
	),
	item('an alternative of someone beside them', 'cy { alternative ana }, bo', 'cy, bo'),
	item('someone on the task already', 'ana, bo', 'bo'),
	edit('a statement left empty', PLAN + on('bo\n  allocate ana'), swap(), [
		['  allocate ana\n', ''],
	]),
	edit(
		'someone the group gives',
		`${PLAN}task g "G" {\n  allocate bo\n  ${TASK.replace('ana', 'ana, cy')}}\n`,
		swap(),
		[['ana, cy', 'cy']],
	),
	edit(
		'the group and its task',
		`${PLAN}task g "G" {\n  allocate ana\n  task h "H" { effort 1d }\n  ${on('cy, bo')}}\n`,
		swap(),
		[['allocate ana', 'allocate bo']],
		{ h: '01-06 13:00 > 01-07 13:00 | bo 01-06 4h, bo 01-07 4h' },
	),
	edit(
		'every scenario, each by who is on it there',
		SCENARIOS +
			PEOPLE +
			on('cy\n  act:allocate ana') +
			on('ana\n  act:allocate bo', 'b') +
			on('bo\n  act:allocate ana, cy', 'c'),
		swap(),
		[
			['act:allocate ana\n', 'act:allocate bo\n'],
			['  allocate ana\n', '  allocate bo\n'],
			['act:allocate ana, cy', 'act:allocate cy'],
		],
	),
	edit(
		'a plain list that had replaced the other scenario',
		SCENARIOS + PEOPLE + 'task a "A" {\n  effort 3d\n  act:allocate bo\n  allocate ana\n}\n',
		swap(),
		[['  allocate ana', '  allocate bo']],
		{ 'act:a': '01-05 09:00 > 01-07 17:00 | bo 01-05 8h, bo 01-06 8h, bo 01-07 8h' },
	),
	edit(
		'someone the group gave and the task purges',
		`${PLAN}task g "G" {\n  allocate bo\n  task a "A" {\n    purge allocate\n    effort 3d\n    allocate ana\n  }\n}\n`,
		swap(),
		[['allocate ana', 'allocate bo']],
	),
	edit(
		'a supplement',
		`${PLAN}${TASK.replace('ana', 'cy')}supplement task a {\n  allocate ana\n}\n`,
		swap(),
		[['  allocate ana', '  allocate bo']],
	),
	edit(
		'recorded work stays with who did it',
		`${PLAN.replace('now 2026-01-05', 'now 2026-01-07')}task a "A" {\n  effort 3d\n  allocate ana\n  booking ana 2026-01-05 +2d { sloppy 2 }\n}\n`,
		swap(),
		[['allocate ana', 'allocate bo']],
		{ a: '01-05 09:00 > 01-07 17:00 | ana 01-05 8h, ana 01-06 8h, bo 01-07 8h' },
	),
	edit(
		'what names them otherwise stays',
		`${PLAN}task a "A" {\n  responsible ana\n  effort 3d\n  allocate ana\n}\n`,
		swap(),
		[['  allocate ana', '  allocate bo']],
	),
	edit(
		'their share of the task goes with it',
		PLAN + CAPPED,
		swap(),
		[
			['resources ana', 'resources bo'],
			['allocate ana', 'allocate bo'],
		],
		{
			a: '01-05 09:00 > 01-07 13:00 | bo 01-05 4h, bo 01-06 4h, bo 01-07 4h',
		},
	),
	edit(
		'a limit of the group, for two people',
		`${PLAN}task g "G" {\n  limits { weeklymax 20h { resources ana, cy } dailymax 6h { resources cy, ana, bo } }\n  ${TASK}}\n`,
		swap(),
		[
			['20h { resources ana, cy', '20h { resources bo, cy'],
			['resources cy, ana, bo', 'resources cy, bo'],
			['allocate ana', 'allocate bo'],
		],
	),
	edit(
		'a limit of a task where the other was already',
		PLAN + CAPPED.replace('allocate ana', 'allocate ana, bo'),
		swap(),
		[['allocate ana, bo', 'allocate bo']],
	),
	edit(
		'a limit of another task',
		`${PLAN}${TASK}task b "B" { limits { dailymax 4h { resources ana } } }\n`,
		swap(),
		[['  allocate ana', '  allocate bo']],
	),
	edit('a group, which a limit cannot name', PLAN + TEAM + CAPPED, swap('ana', 'team'), [
		['allocate ana', 'allocate team'],
	]),
	edit('a group in their place', PLAN + TEAM + TASK, swap('ana', 'team'), [
		['  allocate ana', '  allocate team'],
	]),
	edit('someone in the place of a group', PLAN + TEAM + on('team'), swap('team', 'bo'), [
		['allocate team', 'allocate bo'],
	]),
	edit(
		'a macro that names them otherwise, or that nobody calls',
		`${PLAN}macro boss [responsible ana]\nmacro old [allocate ana]\n${TASK.replace('effort', '${boss}\n  effort')}`,
		swap(),
		[['  allocate ana', '  allocate bo']],
	),
];

const macro = (body: string, list = '${who}'): string =>
	`${HEADER}macro who [${body}]\n${PEOPLE}${TASK.replace('allocate ana', list)}`;

export const SWAPS_REFUSED: readonly Refusal[] = [
	no('someone who is not in the plan', 'unknown-target', PLAN + TASK, swap('ana', 'zoe')),
	no(
		'options, and the other is on the task',
		'unsupported-form',
		PLAN + on('ana { persistent }, bo'),
		swap(),
	),
	no(
		'their own alternative in their place',
		'unsupported-form',
		PLAN + on('ana { alternative bo }'),
		swap(),
	),
	no('a comment that would go', 'unsupported-form', PLAN + on('ana, # for now\n    bo'), swap()),
	no(
		'a comment among the alternatives',
		'unsupported-form',
		PLAN + on('bo { alternative ana, # for now\n    cy }'),
		swap(),
	),
	no('a macro that allocates them', 'macro-in-body', macro('allocate ana'), swap()),
	no(
		'a macro inside a macro',
		'macro-in-body',
		macro('${it}\nallocate cy]\nmacro it [allocate ana'),
		swap(),
	),
	no('a macro given their id', 'macro-in-body', macro('allocate ${1}', '${who "ana"}'), swap()),
	no('a macro for the person', 'text-only', macro('ana', 'allocate cy, ${who}'), swap()),
	no('a macro for part of the id', 'text-only', macro('na', 'allocate a${who}'), swap()),
	no(
		'a macro in the options',
		'text-only',
		macro('alternative ana', 'allocate cy { ${who} }'),
		swap(),
	),
	no('a macro beside them', 'text-only', macro('cy', 'allocate ana, ${who}'), swap()),
	no(
		'a macro that makes the task',
		'text-only',
		`${PLAN}macro t [task x "X" { effort 1d allocate ana }]\n${TASK}\${t}\n`,
		swap(),
	),
	no(
		'the other declared below',
		'unknown-target',
		`${PLAN}${TASK}resource zoe "Zoe"\n`,
		swap('ana', 'zoe'),
		by('resource_id_expected', 'allocate ana', 'allocate zoe'),
	),
	no(
		'someone there already, by a purge of another scenario',
		'text-only',
		SCENARIOS +
			PEOPLE +
			'task a "A" {\n  effort 3d\n  allocate bo\n  purge act:allocate\n  allocate ana\n}\n',
		swap(),
	),
	no(
		'someone there already, and a macro that purges',
		'conflicting-attribute',
		macro('purge allocate', 'allocate bo\n  ${who}\n  allocate ana'),
		swap(),
	),
	no(
		'a list of another scenario that would come back',
		'conflicting-attribute',
		SCENARIOS +
			PEOPLE +
			'task a "A" {\n  effort 3d\n  allocate bo\n  act:allocate cy\n  allocate ana\n}\n',
		swap(),
	),
];

const flag = (resource: string, turn = true, name = 'ph'): IntentOf<'setResourceFlag'> => ({
	type: 'setResourceFlag',
	resource,
	flag: name,
	on: turn,
});
const FLAGS = 'flags ph, old\n';
const FLAGGED = `${HEADER}${FLAGS}resource team "Team" {\n  flags ph\n  resource ana "Ana" { flags ph }\n}\nresource bo "Bo"\n`;
const person = (body: string, head = HEADER + FLAGS): string =>
	`${head}resource ana "Ana" {${body}}\n`;
const set = (name: string, plan: string, i: IntentOf<'setResourceFlag'>, ...s: Swap[]): Edited =>
	edit(name, plan + TASK, i, s);

export const FLAGGING: readonly Edited[] = [
	set(
		'the first of the plan',
		HEADER + PEOPLE,
		flag('bo'),
		['resource ana', 'flags ph\nresource ana'],
		['resource bo "Bo"', 'resource bo "Bo" {\n  flags ph\n}'],
	),
	set(
		'in the last list of flags above',
		`${HEADER}flags a\nflags b # ours\n${PEOPLE}flags c\n`,
		flag('ana'),
		['flags b', 'flags b, ph'],
		['resource ana "Ana"', 'resource ana "Ana" {\n  flags ph\n}'],
	),
	set('declared only below', `${HEADER}${PEOPLE}flags ph\n`, flag('ana'), [
		'resource ana "Ana"',
		'flags ph\nresource ana "Ana" {\n  flags ph\n}',
	]),
	set(
		'first in the body',
		person('\n  # by mail\n  email "a@b"\n  efficiency 0.5\n'),
		flag('ana'),
		['  # by mail', '  flags ph\n  # by mail'],
	),
	set('after their other flags', person('\n  flags old\n  email "a@b"\n'), flag('ana'), [
		'  flags old',
		'  flags old, ph',
	]),
	set(
		'a member of a group',
		`${HEADER}resource team "Team" {\n  resource ana "Ana"\n}\n`,
		flag('ana'),
		['resource team', 'flags ph\nresource team'],
		['  resource ana "Ana"', '  resource ana "Ana" {\n    flags ph\n  }'],
	),
	set(
		'a group, above its members',
		`${HEADER}${FLAGS}resource team "Team" {\n  resource ana "Ana"\n}\n`,
		flag('team'),
		['  resource ana', '  flags ph\n  resource ana'],
	),
	set('above another scenario', person('\n  act:flags old\n', SCENARIOS + FLAGS), flag('ana'), [
		'  act:flags',
		'  flags ph\n  act:flags',
	]),
	set('off, with its line', person('\n  flags ph\n  email "a@b"\n'), flag('ana', false), [
		'  flags ph\n',
		'',
	]),
	set('off, from every list', person('\n  flags ph, old\n  flags old, ph\n'), flag('ana', false), [
		'flags ph, old\n  flags old, ph',
		'flags old\n  flags old',
	]),
];

export const FLAGGING_REFUSED: readonly Refusal[] = [
	no('someone who is not in the plan', 'unknown-target', FLAGGED + TASK, flag('zoe')),
	no('no name for a flag', 'invalid-value', FLAGGED + TASK, flag('bo', true, 'a b')),
	no('a flag of the group', 'inherited', FLAGGED + TASK, flag('ana', false)),
	no(
		'a macro in the person',
		'macro-in-body',
		`${HEADER}macro f [flags ph]\n${FLAGS}resource ana "Ana" { \${f} }\n${TASK}`,
		flag('ana'),
	),
	no(
		'a macro among the flags',
		'text-only',
		`${HEADER}macro f [old]\n${FLAGS}resource ana "Ana" { flags \${f} }\n${TASK}`,
		flag('ana'),
	),
	no(
		'a purge of another scenario',
		'text-only',
		person('\n  purge act:flags\n', SCENARIOS + FLAGS) + TASK,
		flag('ana'),
	),
	no('a purge', 'unsupported-form', person('\n  purge flags\n') + TASK, flag('ana')),
	no(
		'a comment that would go',
		'unsupported-form',
		person('\n  flags ph, # soon\n    old\n') + TASK,
		flag('ana', false),
	),
	no(
		'flags of another scenario that would come back',
		'conflicting-attribute',
		person('\n  act:flags old\n  flags ph\n', SCENARIOS + FLAGS) + TASK,
		flag('ana', false),
	),
];
