// SPDX-License-Identifier: GPL-2.0-or-later
// The cases of setAllocation (depth-testing.ts).
import { by, HEADER, PEOPLE, SCENARIOS, TASK, type Edited, type Refusal } from './depth-testing';
import type { IntentOf } from './types';

type SetAllocation = IntentOf<'setAllocation'>;
const options = (more: Partial<SetAllocation> = {}): SetAllocation => ({
	type: 'setAllocation',
	task: 'a',
	resource: 'ana',
	alternatives: [],
	select: null,
	persistent: false,
	mandatory: false,
	...more,
});
const SHIFT = 'shift s "S" {\n  workinghours mon - fri 6:00 - 14:00\n}\n';
/** Ana is busy for two days, so work on `a` shows who else may take it. */
const BUSY = 'task busy "Busy" {\n  priority 900\n  effort 2d\n  allocate ana\n}\n';
const allocated = (list: string): string => TASK.replace('ana', () => list);

const item = (name: string, was: string, want: string, more: Partial<SetAllocation>): Edited => ({
	name,
	plan: HEADER + SHIFT + PEOPLE + allocated(was),
	intent: options(more),
	swaps: [[`allocate ${was}`, `allocate ${want}`]],
});

export const ALLOCATIONS: readonly Edited[] = [
	{
		name: 'an alternative takes over',
		plan: HEADER + PEOPLE + BUSY + TASK,
		intent: options({ alternatives: ['bo'], select: 'order' }),
		swaps: [
			['effort 3d\n  allocate ana', 'effort 3d\n  allocate ana { alternative bo select order }'],
		],
		plans: { a: '01-05 09:00 > 01-07 17:00 | ana 01-07 8h, bo 01-05 8h, bo 01-06 8h' },
	},
	{
		name: 'a mandatory person stops the others',
		plan: HEADER + PEOPLE + BUSY + allocated('ana, cy'),
		intent: options({ mandatory: true }),
		swaps: [['allocate ana, cy', 'allocate ana { mandatory }, cy']],
		plans: {
			a: '01-07 09:00 > 01-08 13:00 | ana 01-07 8h, ana 01-08 4h, cy 01-07 8h, cy 01-08 4h',
		},
	},
	item('all four', 'ana', 'ana { alternative bo, cy select maxloaded persistent mandatory }', {
		alternatives: ['bo', 'cy'],
		select: 'maxloaded',
		persistent: true,
		mandatory: true,
	}),
	item('beside others', 'bo, ana, cy', 'bo, ana { persistent }, cy', { persistent: true }),
	item('none of them left', 'ana { alternative bo select order persistent }', 'ana', {}),
	item(
		'another way to choose',
		'ana { alternative bo select order }',
		'ana { alternative bo select random }',
		{
			alternatives: ['bo'],
			select: 'random',
		},
	),
	item(
		'no way to choose',
		'ana { alternative bo select order mandatory }',
		'ana { alternative bo mandatory }',
		{
			alternatives: ['bo'],
			mandatory: true,
		},
	),
	item(
		'alternatives in one statement',
		'ana { alternative bo alternative cy }',
		'ana { alternative cy }',
		{
			alternatives: ['cy'],
		},
	),
	item('what else is there stays', 'ana { shifts s persistent }', 'ana { shifts s mandatory }', {
		mandatory: true,
	}),
	item(
		'comments stay',
		'ana {\n    # if busy\n    alternative bo # or Cy\n    select order\n  }',
		'ana {\n    # if busy\n    alternative cy, bo # or Cy\n    select order\n    persistent\n  }',
		{ alternatives: ['cy', 'bo'], select: 'order', persistent: true },
	),
];

const refusedItem = (
	name: string,
	reason: Refusal['reason'],
	plan: string,
	more: Partial<SetAllocation> = {},
	hand?: Refusal['hand'],
): Refusal => ({ name, reason, plan, intent: options(more), ...(hand ? { hand } : {}) });

export const ALLOCATIONS_REFUSED: readonly Refusal[] = [
	refusedItem('their own alternative', 'invalid-value', HEADER + PEOPLE + TASK, {
		alternatives: ['ana'],
	}),
	refusedItem('one alternative twice', 'invalid-value', HEADER + PEOPLE + TASK, {
		alternatives: ['bo', 'bo'],
	}),
	refusedItem(
		'an unknown way to choose',
		'invalid-value',
		HEADER + PEOPLE + TASK,
		{ select: 'best' },
		by('no_reduce', 'allocate ana', 'allocate ana { select best }'),
	),
	refusedItem(
		'an unknown alternative',
		'unknown-target',
		HEADER + PEOPLE + TASK,
		{ alternatives: ['zoe'] },
		by('resource_id_expected', 'allocate ana', 'allocate ana { alternative zoe }'),
	),
	refusedItem(
		'an alternative declared below',
		'unknown-target',
		`${HEADER}${PEOPLE}${TASK}resource zoe "Zoe"\n`,
		{ alternatives: ['zoe'] },
		by('resource_id_expected', 'allocate ana', 'allocate ana { alternative zoe }'),
	),
	refusedItem('someone not on the task', 'unknown-target', HEADER + PEOPLE + allocated('bo')),
	refusedItem(
		'someone only the group has',
		'inherited',
		`${HEADER}${PEOPLE}task g "G" {\n  allocate ana\n  ${TASK.replace('ana', 'bo')}}\n`,
		{ task: 'g.a', persistent: true },
	),
	refusedItem(
		'someone on it in one scenario',
		'conflicting-attribute',
		SCENARIOS + PEOPLE + TASK.replace('allocate ana', 'allocate bo\n  act:allocate ana'),
		{ persistent: true },
	),
	refusedItem(
		'a comment inside a list to rewrite',
		'unsupported-form',
		HEADER +
			PEOPLE +
			allocated('ana {\n    alternative bo, # knows the API\n      cy\n    select order\n  }'),
		{ alternatives: ['bo'], select: 'order' },
	),
	refusedItem(
		'a comment inside an option to remove',
		'unsupported-form',
		HEADER + PEOPLE + allocated('ana { alternative bo select /* fair */ order }'),
		{ alternatives: ['bo'] },
	),
	refusedItem(
		'a macro in the options',
		'text-only',
		`${HEADER}macro opt [persistent]\n${PEOPLE}${allocated('ana { ${opt} }')}`,
		{ mandatory: true },
	),
	refusedItem(
		'a macro in the task',
		'macro-in-body',
		`${HEADER}macro who [allocate ana]\n${PEOPLE}${TASK.replace('allocate ana', '${who}')}`,
		{ mandatory: true },
	),
];
