// SPDX-License-Identifier: GPL-2.0-or-later
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import { budgetOf } from './budget';
import { accountLines, monthNames, personLines, taskLines, totalsOf, windowOf } from './view';

// The golden plan of costs: its expected result is what the engine gives, proven against native reports.
const result = (
	JSON.parse(readFileSync('engine/golden/expected/syn-31-costs-accounts.json', 'utf8')) as {
		result: ScheduleResult;
	}
).result;
const costs = result.costs!;
const none: ReadonlySet<string> = new Set();

describe('totalsOf', () => {
	it('is the two accounts of balance', () => {
		const t = totalsOf(costs, 'plan')!;
		expect(t.actual).toBe(25092.5);
		expect(t.total).toBeCloseTo(40274.7917, 3);
		expect(t.remaining).toBeCloseTo(t.total - t.actual, 6);
		expect(t.revenue).toBeCloseTo(33460.4, 3);
		expect(t.balance).toBeCloseTo(t.revenue - t.total, 6);
	});

	it('is null for a scenario without amounts', () => {
		expect(totalsOf(costs, 'none')).toBeNull();
	});
});

describe('taskLines', () => {
	it('lists the tasks in plan order, as a tree', () => {
		const lines = taskLines(result, 'plan', none, null);
		expect(lines.map((l) => l.id).slice(0, 5)).toEqual(result.tasks.map((t) => t.id).slice(0, 5));
		const site = lines.find((l) => l.id === 'site')!;
		expect(site).toMatchObject({ level: 1, expandable: true, expanded: true, total: 29775.75 });
		expect(lines.find((l) => l.id === 'site.lamps')).toMatchObject({ level: 2, total: 2080 });
		expect(lines.find((l) => l.id === 'show')).toMatchObject({
			total: 960,
			revenue: 960,
			balance: 0,
		});
	});

	it('leaves out what is in a collapsed task', () => {
		const lines = taskLines(result, 'plan', new Set(['task:site']), null);
		expect(lines.some((l) => l.id.startsWith('site.'))).toBe(false);
		expect(lines.find((l) => l.id === 'site')).toMatchObject({ expanded: false });
	});

	it('has the budget and variance, with what was added and removed', () => {
		const budget = budgetOf(
			{
				tasks: [
					{ id: 'site', name: 'Site', start: null, end: null, cost: 30000 },
					{ id: 'gone', name: 'Gone', start: null, end: null, cost: 100 },
				],
			},
			result,
			'plan',
		)!;
		const lines = taskLines(result, 'plan', none, budget);
		expect(lines.find((l) => l.id === 'site')).toMatchObject({
			budget: 30000,
			variance: -224.25,
			since: null,
		});
		expect(lines.find((l) => l.id === 'rent')).toMatchObject({
			budget: null,
			variance: null,
			since: 'added',
		});
		expect(lines.at(-1)).toMatchObject({
			id: 'gone',
			since: 'removed',
			total: 0,
			budget: 100,
			variance: -100,
		});
	});
});

describe('accountLines', () => {
	it('lists the accounts as they are in each other, with their months', () => {
		const lines = accountLines(costs, 'plan', none);
		expect(lines.slice(0, 3).map((l) => [l.id, l.level])).toEqual([
			['cost', 1],
			['staff', 2],
			['crew', 3],
		]);
		expect(lines[0]!.byMonth).toHaveLength(costs.months.length);
		expect(lines[0]!.byMonth.reduce((a, b) => a + b, 0)).toBeCloseTo(lines[0]!.total, 6);
	});

	it('closes an account over those in it', () => {
		const lines = accountLines(costs, 'plan', new Set(['cost']));
		expect(lines.map((l) => l.id)).toEqual(['cost', 'income', 'sales', 'grants']);
	});
});

describe('personLines', () => {
	it('lists those with a cost', () => {
		expect(personLines(result, 'plan').map((p) => [p.id, p.total])).toEqual([
			['max', 11700],
			['eva', 14400],
		]);
	});
});

describe('monthNames', () => {
	it('names each month in the zone of the plan', () => {
		expect(monthNames(costs.months, result.project!.start, 'Europe/Berlin', 'en-US')).toEqual([
			'Jan 2026',
			'Feb 2026',
			'Mar 2026',
			'Apr 2026',
			'May 2026',
		]);
	});
});

describe('windowOf', () => {
	it('mounts a short table whole', () => {
		expect(windowOf(100, 500, 600, 30)).toEqual({ start: 0, end: 100, before: 0, after: 0 });
		expect(windowOf(500, 0, 0, 30)).toMatchObject({ end: 500 });
	});

	it('mounts the rows in view of a long one, and keeps the height', () => {
		const w = windowOf(1000, 3000, 600, 30);
		expect(w.start).toBe(88);
		expect(w.end).toBe(132);
		expect(w.before + (w.end - w.start) * 30 + w.after).toBe(30_000);
		expect(windowOf(1000, 1_000_000, 600, 30)).toMatchObject({ start: 1000, end: 1000 });
	});
});
