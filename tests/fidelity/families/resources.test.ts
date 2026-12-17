// SPDX-License-Identifier: GPL-2.0-or-later
// The resource family's model (resources.ts `expect`), checked against the semantics the oracle
// reads from the text the intent describes.
import { describe, expect, it } from 'vitest';
import { buildIndex } from '../../../src/lib/tjp/index';
import { createWorkspace } from '../../../src/lib/workspace/workspace';
import { canonSem, semOf, type Facts, type Sem } from '../gen/facts';
import { INDEX_OPTIONS } from '../harness';
import { factsFromIndex } from '../oracle';
import { resourcesFamily } from './resources';

const read = (text: string): { facts: Facts; sem: Sem } => {
	const snap = createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': text } }).snapshot();
	const facts = factsFromIndex(snap, buildIndex(snap, undefined, INDEX_OPTIONS));
	return { facts, sem: semOf(facts) };
};

const plan = (managers: string): string =>
	[
		'project p "P" 2026-01-05 +3m',
		'resource r1 "Resource 1"',
		'resource t1 "Team 1" {',
		managers,
		'  resource r2 "Resource 2"',
		'  resource r3 "Resource 3" {',
		'    resource r4 "Resource 4"',
		'  }',
		'}',
		'task a "A"',
		'',
	]
		.filter((l) => l !== '')
		.join('\n') + '\n';

describe('removeResourceAttr managers', () => {
	it('also clears what the children inherited when they were created (nightly 2026-12-17)', () => {
		const before = read(plan('  managers r1'));
		const managers = (s: Sem, id: string): string[] | undefined =>
			s.resources.find((r) => r.id === id)?.managers;
		expect(managers(before.sem, 'r4')).toEqual(['r1']);
		const out = resourcesFamily.expect(before.sem, before.facts, {
			type: 'removeResourceAttr',
			resource: 't1',
			attr: 'managers',
		});
		for (const id of ['t1', 'r2', 'r3', 'r4']) expect(managers(out, id)).toEqual([]);
		expect(canonSem(out)).toEqual(canonSem(read(plan('')).sem));
	});

	it('keeps what a resource inherits from above it', () => {
		const text = plan('  managers r1').replace(
			'  resource r3 "Resource 3" {\n',
			'  resource r3 "Resource 3" {\n    managers r2\n',
		);
		const before = read(text);
		const out = resourcesFamily.expect(before.sem, before.facts, {
			type: 'removeResourceAttr',
			resource: 'r3',
			attr: 'managers',
		});
		expect(canonSem(out)).toEqual(canonSem(read(plan('  managers r1')).sem));
		expect(out.resources.find((r) => r.id === 'r4')?.managers).toEqual(['r1']);
	});
});
