// SPDX-License-Identifier: GPL-2.0-or-later
// Any edit of release 6 on a random plan (depth-random-testing.ts): the text still parses, undo gives
// the text there was, asking again changes nothing, comments and the declarations of others stay, and
// what the index reads of everything but what was asked for is as before. depth.engine.test.ts checks
// that the plans schedule.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { allocationOptions } from './allocation-options';
import { applyIntent } from './apply';
import { anyIntent, anyPlan } from './depth-random-testing';
import { limitsOf } from './limits';
import './link-ends';
import './shifts';
import { setup, textsAfter, type Setup } from './testing';
import type { EditIntent } from './types';

const PLAN = 'plan.tjp';

/** Every declaration's text without its children, but for those the intent is about. */
function others(s: Setup, i: EditIntent): string[] {
	const subject = new Set(
		'task' in i && 'target' in i
			? [`task ${i.task}`, `task ${i.target}`]
			: i.type === 'setAllocation'
				? [`task ${i.task}`]
				: i.type === 'setLimit'
					? [`${i.of} ${i.id}`]
					: 'resource' in i
						? [`resource ${i.resource}`]
						: [],
	);
	const read = (kind: string, all: Setup['index']['tasks'] | Setup['index']['resources']) =>
		[...all.values()]
			.filter((x) => !subject.has(`${kind} ${x.id}`))
			.map((x) => {
				const text = s.file().text;
				const said = x.attrs.map((a) => text.sliceString(a.statement.from, a.statement.to));
				return `${kind} ${x.id} ${said.join(' | ')}`;
			});
	return [...read('task', s.index.tasks), ...read('resource', s.index.resources)];
}

/** What was asked for, as it is read back; null when it is not. */
function asked(s: Setup, i: EditIntent): unknown {
	if (i.type === 'setLimit') {
		const all = limitsOf(s.ctx, i.of, i.id)?.limits ?? [];
		return all.filter((l) => l.limit === i.limit && !l.options).pop()?.value ?? null;
	}
	if (i.type !== 'setAllocation') return null;
	const [top] = s.index.scenarios;
	const item = s.index.allocations.find(
		(a) =>
			a.task === i.task &&
			a.resource === i.resource &&
			(a.scenario === null || a.scenario === top?.id),
	);
	return item && allocationOptions(s.ctx, item);
}

describe('release 6: any edit of a random plan', () => {
	it('writes what is asked and nothing else', () => {
		const done = new Map<string, number>();
		fc.assert(
			fc.property(anyPlan, anyIntent, fc.constantFrom('\n', '\r\n'), (lf, intent, eol) => {
				const plan = lf.replace(/\n/g, eol);
				const s = setup(plan);
				const r = applyIntent(s.snap, s.index, intent);
				if (r.status !== 'edit') return;
				done.set(intent.type, (done.get(intent.type) ?? 0) + 1);
				const text = textsAfter(s.snap, r)[PLAN] as string;
				const after = setup(text);
				expect(r.edit.inverse[PLAN]?.apply(after.file().text).toString()).toBe(plan);
				expect(after.index.textOnly(PLAN).filter((t) => t.reason === 'syntax-error')).toEqual([]);
				expect(text.match(/#.*/g)).toEqual(plan.match(/#.*/g));
				if (eol === '\r\n') expect(text).not.toMatch(/[^\r]\n/);
				expect(others(after, intent)).toEqual(others(s, intent));
				if (intent.type === 'setLimit' && intent.value !== null)
					expect(asked(after, intent)).toBe(intent.value);
				if (intent.type === 'setAllocation') {
					const { alternatives, select, persistent, mandatory } = intent;
					expect(asked(after, intent)).toEqual({ alternatives, select, persistent, mandatory });
				}
				const again = applyIntent(after.snap, after.index, intent);
				// Without a limit of their own a person has their group's, which is not theirs to remove.
				if (again.status === 'refused' && intent.type === 'setLimit' && intent.value === null)
					expect(again.reason).toBe('inherited');
				else if (intent.type !== 'addShift') expect(again.status).toBe('noop');
			}),
			{
				numRuns: Number(process.env['FC_RUNS'] ?? 2000),
				...(process.env['FC_SEED'] ? { seed: Number(process.env['FC_SEED']) } : {}),
			},
		);
		expect(Math.min(...done.values())).toBeGreaterThan(9);
		expect(done.size).toBe(6);
	}, 120_000);
});
