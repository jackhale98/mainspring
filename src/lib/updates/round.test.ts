// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import {
	KEEP_ROUNDS,
	keepAsked,
	keepTaken,
	planOf,
	readRounds,
	roundsKey,
	standing,
} from './round';

function memory(start: Record<string, string> = {}) {
	const map = new Map(Object.entries(start));
	return {
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => void map.set(k, v),
		key: (i: number) => [...map.keys()][i] ?? null,
		get length() {
			return map.size;
		},
	};
}
const ana = { id: 'team.ana', name: 'Ana', tasks: [['a.one', 'One'] as const] };
const ben = { id: 'team.ben', name: 'Ben', tasks: [['b', 'B'] as const] };

describe('the rounds of a plan', () => {
	it('keep who was asked and whose reply was taken in, newest first, and only the last ones', () => {
		const s = memory();
		keepAsked(s, 'ws:1', { round: 1, day: 10 }, ana);
		keepAsked(s, 'ws:1', { round: 1, day: 10 }, ben);
		keepTaken(s, 'ws:1', { round: 1, at: 500 }, 'team.ana');
		// A link made again for the same round keeps what was taken in.
		keepAsked(s, 'ws:1', { round: 1, day: 10 }, { ...ana, tasks: [] });
		expect(readRounds(s, 'ws:1')).toEqual([
			{
				round: 1,
				day: 10,
				people: [
					{ ...ana, taken: 500 },
					{ ...ben, taken: null },
				],
			},
		]);
		// What it had asked before can be answered still, and what a reply gave it is known.
		const two = [['a.two', 'Two'] as const];
		keepTaken(s, 'ws:1', { round: 1, at: 510 }, 'team.ana', new Map([['a.one', 40]]));
		keepAsked(s, 'ws:1', { round: 1, day: 10 }, { ...ana, tasks: two });
		expect(readRounds(s, 'ws:1')[0]?.people[0]).toEqual({
			...ana,
			tasks: [['a.one', 'One', 40], ...two],
			taken: 510,
		});
		for (let i = 2; i < 20; i++) keepAsked(s, 'ws:1', { round: i, day: 10 + i }, ana);
		const rounds = readRounds(s, 'ws:1');
		expect(rounds).toHaveLength(KEEP_ROUNDS);
		expect(rounds[0]?.round).toBe(19);
		expect(readRounds(s, 'ws:2')).toEqual([]);
	});

	it('are none when storage is blocked or holds something else', () => {
		const blocked = {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('blocked');
			},
		};
		keepAsked(blocked, 'p', { round: 1, day: 1 }, ana);
		expect(readRounds(blocked, 'p')).toEqual([]);
		expect(readRounds(null, 'p')).toEqual([]);
		for (const text of ['{', '3', '[1,null,{"round":"x"}]', '[{"round":1,"day":-1,"people":[]}]'])
			expect(readRounds(memory({ [roundsKey('p')]: text }), 'p')).toEqual([]);
		const odd =
			'[{"round":1,"day":2,"people":[{"id":"a","name":"A","tasks":[["x"],["y","Y"]],"taken":null},7]}]';
		expect(readRounds(memory({ [roundsKey('p')]: odd }), 'p')[0]?.people).toEqual([
			{ id: 'a', name: 'A', tasks: [['y', 'Y']], taken: null },
		]);
	});

	it('say which plan a reply is of', () => {
		const s = memory({ 'mainspring.theme': 'dark' });
		keepAsked(s, 'ws:1', { round: 1, day: 10 }, ana);
		keepAsked(s, 'ws:2', { round: 2, day: 10 }, ana);
		expect(planOf(s, 2, 'ws:1')).toBe('ws:2');
		expect(planOf(s, 3, 'ws:1')).toBeNull();
		expect(planOf(null, 2, 'ws:1')).toBeNull();
	});
	it('takes the open plan, or the kept copy, before the sample it came from', () => {
		const s = memory();
		for (const plan of ['one', 'ws:1', 'two']) keepAsked(s, plan, { round: 1, day: 10 }, ana);
		expect(planOf(s, 1, 'other')).toBe('ws:1');
		expect(planOf(s, 1, 'two')).toBe('two');
	});
});

describe('how a reply stands', () => {
	const s = memory();
	keepAsked(s, 'p', { round: 1, day: 10 }, ana);
	keepAsked(s, 'p', { round: 1, day: 10 }, ben);
	keepAsked(s, 'p', { round: 2, day: 17 }, ana);
	keepTaken(s, 'p', { round: 2, at: 900 }, 'team.ana');
	const of = (round: number, at: number, id: string) =>
		standing(readRounds(s, 'p'), { round, at }, id);

	it('is new, taken in already, replaced by a later one, of an older round, or unknown', () => {
		expect(of(2, 950, 'team.ana')).toBe('new');
		expect(of(2, 900, 'team.ana')).toBe('taken');
		expect(of(2, 880, 'team.ana')).toBe('replaced');
		expect(of(1, 850, 'team.ana')).toBe('older-round');
		// Ben was not asked again: the first round is still their newest.
		expect(of(1, 850, 'team.ben')).toBe('new');
		expect(of(2, 850, 'team.ben')).toBe('unknown');
		expect(of(9, 850, 'team.ana')).toBe('unknown');
	});

	it('stays taken in when an older one is taken in after it', () => {
		keepTaken(s, 'p', { round: 2, at: 700 }, 'team.ana');
		expect(of(2, 900, 'team.ana')).toBe('taken');
		expect(of(2, 700, 'team.ana')).toBe('replaced');
	});
});
