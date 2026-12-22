// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import { loadCorpus } from '../../../tests/golden/corpus';
import { finishScenario } from '../schedule/finish';
import { columnOf, lateOf, nowOf, percentFor, withRecorded, workItems } from './items';
import { item } from './testing';
import { COLUMNS } from './types';

describe('the column of a card (phase-5.md 5.1)', () => {
	it('is what was recorded, never what the calendar suggests', () => {
		expect([null, 0, 1, 5, 99, 100].map(columnOf)).toEqual([
			'todo',
			'todo',
			'doing',
			'doing',
			'doing',
			'done',
		]);
	});

	it('marks late against the status date, overdue first', () => {
		expect(lateOf('todo', 0, 100, 50)).toBe('should-have-started');
		expect(lateOf('todo', 50, 100, 50)).toBeNull();
		expect(lateOf('doing', 0, 100, 50)).toBeNull();
		expect(lateOf('todo', 0, 50, 50)).toBe('overdue');
		expect(lateOf('doing', 0, 50, 50)).toBe('overdue');
		expect(lateOf('done', 0, 50, 90)).toBeNull();
		expect(lateOf('todo', null, null, 90)).toBeNull();
	});
});

describe('what a move writes', () => {
	const todo = item({ recorded: null });
	const doing = item({ recorded: 40 });
	const done = item({ recorded: 100 });
	it('writes the nearest value of the column, and 0 rather than nothing', () => {
		expect(COLUMNS.map((c) => percentFor(c, todo))).toEqual([null, 5, 100]);
		expect(COLUMNS.map((c) => percentFor(c, doing))).toEqual([0, null, 100]);
		expect(COLUMNS.map((c) => percentFor(c, done))).toEqual([0, 95, null]);
	});
	it('has no In progress for a milestone', () => {
		expect(COLUMNS.map((c) => percentFor(c, { ...todo, milestone: true }))).toEqual([
			null,
			null,
			100,
		]);
	});
	it('lands the card in the column it was moved to', () => {
		for (const from of [todo, doing, done]) {
			for (const to of COLUMNS) {
				const p = percentFor(to, from);
				if (p !== null) expect(withRecorded(from, p, 0).column).toBe(to);
			}
		}
	});
});

describe('the cards of every golden', () => {
	const corpus = loadCorpus().filter(({ golden: g }) => g.result.project !== null);
	it.each(corpus.map((c) => [c.plan.id, c] as const))('%s', (_, { golden: g }) => {
		const result = g.result as unknown as ScheduleResult;
		const scenario = finishScenario(result) as string;
		const items = workItems(result, scenario);
		const parents = new Set(result.tasks.map((t) => t.parent));
		const leaves = result.tasks.filter((t) => !parents.has(t.id));
		// Each leaf once, in plan order, in the one column its recorded progress names.
		expect(items.map((i) => i.task)).toEqual(leaves.map((t) => t.id));
		for (const [n, i] of items.entries()) {
			const s = leaves[n]?.scenarios[scenario];
			const complete = s?.complete ?? 0;
			expect(i.column).toBe(complete >= 100 ? 'done' : complete > 0 ? 'doing' : 'todo');
		}
		// A person's tasks are those the engine booked them on.
		const booked = new Map<string, Set<string>>();
		for (const b of result.bookings) {
			if (b.scenario !== scenario) continue;
			booked.set(b.task, (booked.get(b.task) ?? new Set()).add(b.resource));
		}
		if (result.ok) {
			for (const i of items)
				expect([...i.people].sort(), i.task).toEqual([...(booked.get(i.task) ?? [])].sort());
		}
	});

	it('meets every column and late mark in the plan that tracks progress', () => {
		const g = corpus.find((c) => c.plan.id === 'syn-06-scenarios-tracking')?.golden;
		const result = g?.result as unknown as ScheduleResult;
		const items = workItems(result, finishScenario(result) as string);
		expect(new Set(items.map((i) => i.column))).toEqual(new Set(COLUMNS));
		expect(items.some((i) => i.late !== null)).toBe(true);
	});
});

it('reads the status date in minutes since the project start', () => {
	expect(nowOf({ start: '2026-03-02T00:00:00Z', now: '2026-03-03T09:00:00Z' })).toBe(33 * 60);
});
