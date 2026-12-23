// SPDX-License-Identifier: GPL-2.0-or-later
// A person's options on a task (person-options.ts): the chips, and edits planned on the text now.
import { describe, expect, it } from 'vitest';
import type { DispatchOutcome } from '../state/edits.svelte';
import { applyIntent } from '../tjp/edit/apply';
import { setup, textsAfter, type Setup } from '../tjp/edit/testing';
import {
	addAlternative,
	allocationPlan,
	chipText,
	chooseBy,
	dispatchOptions,
	personChips,
	removeAlternative,
	setFlag,
	type OptionChange,
} from './person-options';
import type { PersonFact } from './task';

const HEAD =
	'project p "P" 2026-01-05 +10w\nresource ana "Ana"\nresource bo "Bo"\nresource cy "Cy"\n';
const task = (body: string) => `task a "A" {\n  effort 3d\n  ${body}\n}\n`;
const fact = (id: string, own = true): PersonFact => ({
	id,
	name: `${id[0]!.toUpperCase()}${id.slice(1)}`,
	own,
});

const read = (s: Setup) => ({ ws: s.snap, index: s.index });

/** The plan after one change, planned as the dispatcher would. */
function after(text: string, change: OptionChange): string {
	const s = setup(text);
	const planned = allocationPlan(
		'a',
		'ana',
		change,
		'x',
	)({
		snap: s.snap,
		index: s.index,
		outline: () => {
			throw new Error('not read');
		},
		mapRange: (r) => r,
		isSame: () => true,
	});
	if (planned.status !== 'intent') return planned.status;
	const r = applyIntent(s.snap, s.index, planned.intent);
	if (r.status !== 'edit') return `${r.status} ${r.reason}`;
	return textsAfter(s.snap, r)['plan.tjp'] as string;
}

describe('chips', () => {
	const plan = HEAD + task('allocate ana { alternative bo }');

	it('keeps the person written when the schedule booked the alternative', () => {
		const s = setup(plan);
		for (const booked of [[fact('bo', false)], [fact('ana'), fact('bo', false)]]) {
			const chips = personChips(read(s), 'a', booked);
			expect(chips.map((c) => [c.id, c.own, chipText(s.index, c)])).toEqual([
				['ana', true, 'Ana or Bo'],
			]);
		}
	});

	it('counts two or more alternatives', () => {
		const s = setup(HEAD + task('allocate ana { alternative bo, cy }'));
		const [chip] = personChips(read(s), 'a', [fact('ana')]);
		expect(chipText(s.index, chip!)).toBe('Ana or 2 others');
	});

	it('has no options for a person only the parent books, and keeps their chip', () => {
		const s = setup(HEAD + 'task g "G" {\n  allocate cy\n  task a "A" { effort 1d }\n}\n');
		expect(personChips(read(s), 'g.a', [fact('cy', false)])).toEqual([
			{ id: 'cy', name: 'Cy', own: false, options: null },
		]);
	});
});

describe('edits', () => {
	it('adds to what the text says now, so a second quick change keeps the first', () => {
		const first = after(HEAD + task('allocate ana'), addAlternative('bo'));
		expect(first).toContain('allocate ana { alternative bo }');
		const second = after(first, setFlag('mandatory', true));
		expect(second).toContain('alternative bo');
		expect(second).toContain('mandatory');
		expect(after(second, addAlternative('cy'))).toContain('alternative bo, cy');
	});

	it('writes the way to choose, and nothing for the default', () => {
		const plan = HEAD + task('allocate ana { alternative bo }');
		const ordered = after(plan, chooseBy('order'));
		expect(ordered).toContain('select order');
		expect(after(ordered, chooseBy('minallocated'))).not.toContain('select');
		expect(after(plan, chooseBy('minallocated'))).toBe('unchanged');
	});

	it('removes an alternative and a flag', () => {
		const plan = HEAD + task('allocate ana { alternative bo persistent }');
		expect(after(plan, removeAlternative('bo'))).toContain('allocate ana { persistent }');
		expect(after(plan, setFlag('persistent', false))).not.toContain('persistent');
	});

	it('leaves it to the edit to say why a change cannot be made', () => {
		expect(after(HEAD + task('allocate bo'), setFlag('mandatory', true))).toBe(
			'refused unknown-target',
		);
	});
});

describe('dispatchOptions', () => {
	const plan = allocationPlan('a', 'ana', setFlag('mandatory', true), 'x');
	const shared = { status: 'confirm-shared', affects: ['a', 'b'], basedOn: 3 } as const;

	it('asks before it changes text read in several places, and then plans again', async () => {
		const calls: unknown[] = [];
		const edits = {
			dispatchPlan: (_: unknown, o: unknown) => {
				calls.push(o);
				return Promise.resolve(o ? ({ status: 'applied' } as DispatchOutcome) : shared);
			},
		};
		expect(await dispatchOptions(edits, plan, () => true)).toBe(true);
		expect(calls).toEqual([undefined, { confirmShared: true, basedOn: 3 }]);
		calls.length = 0;
		expect(await dispatchOptions(edits, plan, () => false)).toBe(false);
		expect(calls).toHaveLength(1);
	});
});
