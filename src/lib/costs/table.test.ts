// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { moneyFormat } from './money';
import { accountRows, columnsOf, personRows, taskRows, tilesOf, type TableShape } from './table';
import type { TaskLine } from './view';

const money = moneyFormat('EUR', true, 'en-US');
const wide: TableShape = { narrow: false, revenue: false, budget: false };
const task = (over: Partial<TaskLine> = {}): TaskLine => ({
	id: 'a',
	name: 'A',
	level: 1,
	expandable: false,
	expanded: false,
	actual: 100,
	remaining: 200,
	total: 300,
	revenue: 0,
	balance: -300,
	budget: null,
	variance: null,
	since: null,
	...over,
});

describe('columnsOf', () => {
	it('has revenue and budget by task only, when there are any', () => {
		const all = { narrow: false, revenue: true, budget: true };
		expect(columnsOf('tasks', all, [])).toEqual([
			'Actual',
			'Remaining',
			'At completion',
			'Revenue',
			'Balance',
			'Budget',
			'Variance',
		]);
		expect(columnsOf('people', all, [])).toEqual(['Actual', 'Remaining', 'At completion']);
		expect(columnsOf('tasks', { ...all, narrow: true }, [])).toEqual(['At completion']);
		expect(columnsOf('months', all, ['Jan 2026'])).toEqual(['Jan 2026', 'Total']);
	});
});

describe('taskRows', () => {
	it('marks a task over its budget, in the variance column', () => {
		const shape = { ...wide, budget: true };
		const [row] = taskRows([task({ budget: 250, variance: 50 })], money, shape);
		expect(row!.cells).toEqual(['€100', '€200', '€300', '€250', '+€50']);
		expect(row!.over).toBe(4);
		expect(row!.sub).toBeUndefined();
	});

	it('says the rest under the name where narrow', () => {
		const narrow = { ...wide, narrow: true };
		expect(taskRows([task()], money, narrow)[0]).toMatchObject({
			cells: ['€300'],
			sub: 'Actual €100 · Remaining €200',
		});
		expect(taskRows([task({ revenue: 900 })], money, narrow)[0]!.sub).toBe(
			'Actual €100 · Revenue €900',
		);
		const budget = { ...narrow, budget: true };
		expect(taskRows([task({ budget: 300, variance: 0 })], money, budget)[0]!.sub).toBe(
			'Budget €300 · Variance €0',
		);
	});

	it('tags what a baseline does not have, and what is gone', () => {
		const rows = taskRows(
			[task({ since: 'added' }), task({ since: 'removed', budget: 1, variance: -1 })],
			money,
			{ ...wide, budget: true },
		);
		expect(rows.map((r) => [r.tag, r.fixed])).toEqual([
			['Added', false],
			['Removed', true],
		]);
	});
});

describe('personRows and accountRows', () => {
	const sums = { actual: 1, remaining: 2, total: 3 };

	it('are the three amounts, or one with the two under the name', () => {
		const person = { id: 'r', name: 'R', ...sums };
		expect(personRows([person], money, false)[0]!.cells).toEqual(['€1', '€2', '€3']);
		expect(personRows([person], money, true)[0]).toMatchObject({
			cells: ['€3'],
			sub: 'Actual €1 · Remaining €2',
		});
	});

	it('have a column a month', () => {
		const account = {
			id: 'c',
			name: 'C',
			level: 1,
			expandable: false,
			expanded: false,
			...sums,
			byMonth: [1, 2],
		};
		expect(accountRows([account], money, 'months', true)[0]!.cells).toEqual(['€1', '€2', '€3']);
	});
});

describe('tilesOf', () => {
	const totals = { actual: 1, remaining: 2, total: 3, revenue: 0, balance: -3 };
	const kept = { budget: 2, atCompletion: 3, variance: 1 };
	const names = (...args: Parameters<typeof tilesOf>) => tilesOf(...args).map((t) => t.name);

	it('is the three of cost, then budget and variance with a baseline', () => {
		expect(names(totals, null, money)).toEqual(['Actual', 'Remaining', 'At completion']);
		expect(tilesOf(totals, kept, money).slice(3)).toEqual([
			{ name: 'Budget', value: '€2' },
			{ name: 'Variance', value: '+€1', over: true },
		]);
	});

	it('ends with revenue and balance for a plan that earns', () => {
		const earns = { ...totals, revenue: 1, balance: -2 };
		expect(names(earns, kept, money)).toEqual([
			'Actual',
			'Remaining',
			'At completion',
			'Budget',
			'Variance',
			'Revenue',
			'Balance',
		]);
		expect(tilesOf(earns, null, money)[4]!.over).toBe(true);
		expect(tilesOf({ ...earns, balance: 0 }, null, money)[4]!.over).toBe(false);
	});
});
