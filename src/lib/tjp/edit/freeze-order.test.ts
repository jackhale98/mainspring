// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { add, orderPeople } from './freeze-order';
import type { FrozenWork } from './types';

const H = 3600;
/** `ann: 'a3 b2'` is three hours on a, then two on b. */
const work = (people: Record<string, string>): FrozenWork[] =>
	Object.entries(people).map(([resource, text]) => {
		let at = 0;
		const items = (text.match(/\S+/g) ?? []).map((w) => {
			const start = at;
			at += Number(w.slice(1)) * H;
			return { task: w[0] as string, start, end: at };
		});
		return { resource, items };
	});
const speed: Record<string, number> = { tenth: 0.1, ann: 0.6, bob: 0.7 };
const order = (people: Record<string, string>, tasks: string[], before = 0) =>
	orderPeople(
		work(people),
		tasks.map((task) => ({ task, before })),
		(p) => speed[p] ?? 1,
		H,
	);
/** What TaskJuggler adds up for a task from the file. */
const sum = (list: readonly FrozenWork[], task: string, before = 0): number =>
	list.reduce(
		(s, w) =>
			w.items
				.filter((it) => it.task === task)
				.reduce((n, it) => add(n, (it.end - it.start) / H, speed[w.resource] ?? 1), s),
		before,
	);

describe('orderPeople', () => {
	it('leaves an order that adds up as it is, and a task that is not done', () => {
		const people = { tenth: 'a10', eve: 'a1' };
		expect(sum(work({ eve: 'a1' }), 'a')).toBe(1);
		expect(order({ eve: 'a4', bob: '' }, ['a'])).toEqual({
			work: work({ eve: 'a4', bob: '' }),
			short: [],
		});
		// Ten tenths are 0.9999999999999999.
		expect(sum(work({ tenth: 'a10' }), 'a')).toBeLessThan(1);
		expect(order(people, []).work).toEqual(work(people));
	});

	it('moves the people of a task that comes out just short, and keeps one block each', () => {
		const people = { ann: 'a1', carl: 'b1', bob: 'a2' };
		expect(sum(work(people), 'a')).toBeLessThan(2);
		const got = order(people, ['a']);
		expect(got.short).toEqual([]);
		expect(got.work.map((w) => w.resource)).toEqual(['bob', 'carl', 'ann']);
		expect(sum(got.work, 'a')).toBeGreaterThanOrEqual(2);
	});

	it('takes the work recorded before the file into the sum', () => {
		expect(order({ tenth: 'a10' }, ['a'], 0).short).toEqual(['a']);
		expect(sum(work({ tenth: 'a10' }), 'a', 1)).toBeGreaterThanOrEqual(2);
		expect(order({ tenth: 'a10' }, ['a'], 1).short).toEqual([]);
	});

	it('reports a task no order helps, and writes all of the work', () => {
		const people = { tenth: 'a10 b1', bob: 'c2' };
		const got = order(people, ['a']);
		expect(got.short).toEqual(['a']);
		expect(got.work).toEqual(work(people));
	});

	it('gives a task its own blocks when two tasks want different orders', () => {
		const people = { ann: 'a1 b3', bob: 'a2 b6' };
		expect(sum(work(people), 'a')).toBeLessThan(2);
		expect(sum([...work(people)].reverse(), 'b')).toBeLessThan(6);
		const got = order(people, ['a', 'b']);
		expect(got.short).toEqual([]);
		expect(got.work.map((w) => [w.resource, w.items.map((it) => it.task).join('')])).toEqual([
			['ann', 'b'],
			['bob', 'b'],
			['bob', 'a'],
			['ann', 'a'],
		]);
		expect(sum(got.work, 'a')).toBeGreaterThanOrEqual(2);
		expect(sum(got.work, 'b')).toBeGreaterThanOrEqual(6);
	});

	it('writes all of the work once, whatever it moves', () => {
		const flat = (l: readonly FrozenWork[]): string[] =>
			l
				.flatMap((w) => w.items.map((it) => `${w.resource} ${it.task} ${it.start} ${it.end}`))
				.sort();
		for (let i = 1; i < 12; i++)
			for (let j = 1; j < 12; j++) {
				const people = { ann: `a${i} b${j}`, bob: `b${i} a${j} c1`, tenth: `c10 a${i}` };
				expect(flat(order(people, ['a', 'b', 'c']).work)).toEqual(flat(work(people)));
			}
	});
});
