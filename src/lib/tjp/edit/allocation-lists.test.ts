// SPDX-License-Identifier: GPL-2.0-or-later
// Whom TaskJuggler has on a task; the same plans in native 3.8.4 gave these lists (`resources` with
// `hideresource 0`, one report per scenario).
import { describe, expect, it } from 'vitest';
import { allocationsByStatement, listReader } from './allocation-lists';
import { PEOPLE, SCENARIOS } from './depth-testing';
import { setup } from './testing';

function lists(body: string, id = 'a'): Record<string, string> {
	const { ctx } = setup(`${SCENARIOS}${PEOPLE}${body}`);
	const read = listReader(ctx, allocationsByStatement(ctx));
	return Object.fromEntries([...read(id)].map(([s, people]) => [s, people.join(' ')]));
}
const task = (body: string): string => `task a "A" { effort 3d ${body} }\n`;

describe('listReader', () => {
	it.each([
		['allocate ana, bo allocate cy', 'ana bo cy', 'ana bo cy'],
		['allocate ana act:allocate bo', 'ana', 'ana bo'],
		['act:allocate bo allocate ana', 'ana', 'ana'],
		['allocate bo act:allocate cy allocate ana', 'bo ana', 'bo ana'],
		['allocate ana purge allocate allocate bo', 'bo', 'bo'],
	])('%s', (body, plan, act) => {
		expect(lists(task(body))).toEqual({ plan, act });
	});

	it('takes what the group has when the task is declared', () => {
		const group = (more: string): string => `task g "G" {\n allocate ana\n ${task(more)}\n}\n`;
		expect(lists(group('allocate bo'), 'g.a')).toEqual({ plan: 'ana bo', act: 'ana bo' });
		expect(lists(group('purge allocate allocate bo'), 'g.a')).toEqual({
			plan: 'bo',
			act: 'bo',
		});
	});

	it('leaves out what an edit takes out', () => {
		const { ctx } = setup(`${SCENARIOS}${PEOPLE}${task('act:allocate bo allocate ana')}`);
		const read = listReader(ctx, allocationsByStatement(ctx), (a) =>
			a.resource === 'ana' ? undefined : a.resource,
		);
		expect([...read('a').values()]).toEqual([[], ['bo']]);
	});
});
