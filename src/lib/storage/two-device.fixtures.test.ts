// SPDX-License-Identifier: GPL-2.0-or-later
// The two-device fixtures (tests/fixtures/storage/two-device, 16.1) merge as their README says, with
// the real merge: the disjoint pair gives the oracle text with no conflict, the conflict pair one
// conflict, and the blocked pair merges as text into a plan that names a deleted task (the engine
// test, two-device.fixtures.engine.test.ts, checks that it does not schedule).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mergeAll } from '../tjp/merge/testing';

const DIR = 'tests/fixtures/storage/two-device';
const TASKS = 'work/phase1/tasks.tji';
const read = (p: string) => readFileSync(`${DIR}/${p}`, 'utf8');
const base = {
	'plan.tjp': read('base/plan.tjp'),
	'people/team.tji': read('base/people/team.tji'),
	[TASKS]: read(`base/${TASKS}`),
};
const side = (name: string) => ({ ...base, [TASKS]: read(`${name}/${TASKS}`) });
const merged = (a: string, b: string) => mergeAll('plan.tjp', base, side(a), side(b));

describe('the two-device fixtures with the real merge', () => {
	it('the disjoint pair merges to the oracle with no conflict, either way round', () => {
		for (const [a, b] of [
			['disjoint-a', 'disjoint-b'],
			['disjoint-b', 'disjoint-a'],
		] as const) {
			const m = merged(a, b);
			expect(m.conflicts).toEqual([]);
			expect(m.files.get(TASKS)).toBe(read(`disjoint-merged/${TASKS}`));
		}
	});

	it('the conflict pair is one conflict', () => {
		expect(merged('conflict-a', 'conflict-b').conflicts).toHaveLength(1);
	});

	it('the blocked pair merges as text, keeping a depends on the deleted task', () => {
		const m = merged('blocked-a', 'blocked-b');
		expect(m.conflicts).toEqual([]);
		const text = m.files.get(TASKS) ?? '';
		expect(text).toContain('depends t');
		expect(text).not.toContain('task t ');
	});
});
