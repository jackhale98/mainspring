// SPDX-License-Identifier: GPL-2.0-or-later
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { calendarsOf, usualCalendar, without } from './calendar';
import { DAY } from './fields';
import type { MspCalendar } from './types';

const NONE = [null, null, null, null, null, null, null];
const calendar = (c: Partial<MspCalendar>): MspCalendar => ({
	uid: 1,
	name: '',
	baseUid: null,
	week: NONE,
	exceptions: [],
	workWeeks: false,
	...c,
});
const at = (iso: string): number => Date.parse(`${iso}Z`) / 60_000;
const ZERO = Math.floor(at('2026-01-01T00:00') / DAY);

describe('a calendar', () => {
	const usual = usualCalendar(ZERO);
	it('counts working time between two times', () => {
		expect(usual.between(at('2026-03-02T08:00'), at('2026-03-03T17:00'))).toBe(960);
		expect(usual.between(at('2026-03-06T16:00'), at('2026-03-09T09:00'))).toBe(120);
		expect(usual.between(at('2026-03-02T12:00'), at('2026-03-02T13:00'))).toBe(0);
		expect(usual.between(at('2026-03-03T08:00'), at('2026-03-02T08:00'))).toBe(0);
	});

	it('knows when work is done, and that it never is', () => {
		expect(usual.after(at('2026-03-06T13:00'), 480)).toBe(at('2026-03-09T12:00'));
		expect(usual.after(at('2026-03-06T13:00'), 1e12)).toBeNull();
	});

	it('works back from what it says', () => {
		fc.assert(
			fc.property(fc.nat(400 * DAY), fc.integer({ min: 1, max: 100_000 }), (from, minutes) => {
				const start = ZERO * DAY + from;
				const end = usual.after(start, minutes);
				expect(end).not.toBeNull();
				expect(usual.between(start, end ?? 0)).toBe(minutes);
				expect(usual.between(start, (end ?? 0) - 1)).toBe(minutes - 1);
			}),
		);
	});

	it('takes what it does not say from its base, and an exception from the nearest', () => {
		const day = at('2026-03-02T00:00') / DAY;
		const off = { name: 'Off', from: day, to: day, hours: [] };
		const get = calendarsOf(
			[
				calendar({ week: [null, [[540, 600]], null, null, null, null, null], exceptions: [off] }),
				calendar({ uid: 2, baseUid: 1, week: [[[0, 60]], ...NONE.slice(1)] }),
				calendar({ uid: 3, baseUid: 1, exceptions: [{ ...off, hours: [[60, 120]] }] }),
				calendar({ uid: 4, baseUid: 1, name: 'Same' }),
			],
			ZERO,
		);
		expect(get(2)?.hoursOn(day - 1)).toEqual([[0, 60]]);
		expect(get(2)?.hoursOn(day)).toEqual([]);
		expect(get(2)?.hoursOn(day + 7)).toEqual([[540, 600]]);
		expect(get(3)?.hoursOn(day)).toEqual([[60, 120]]);
		expect(get(4)).toBe(get(1));
		expect(get(9)).toBeNull();
	});

	it('has its times on the five minutes, and those past midnight on the next day', () => {
		const get = calendarsOf(
			[
				calendar({ week: [[], [[1320, 1800]], [[480, 726]], [], [], [], []] }),
				calendar({ uid: 2, baseUid: 1, week: [null, null, [], null, null, null, null] }),
			],
			ZERO,
		);
		expect(get(1)?.week.slice(0, 4)).toEqual([
			[],
			[[1320, 1440]],
			[
				[0, 360],
				[480, 725],
			],
			[],
		]);
		expect(get(1)?.rounded).toBe(true);
		// The night of its base goes on into a day off.
		expect(get(2)?.week[2]).toEqual([[0, 360]]);
		expect([get(2)?.rounded, get(2)?.scale]).toEqual([false, 1]);
	});

	it('reads calendars that stand on each other', () => {
		const get = calendarsOf(
			[calendar({ baseUid: 2, exceptions: [] }), calendar({ uid: 2, baseUid: 1 })],
			ZERO,
		);
		expect(get(1)?.perDay).toBe(480);
	});
});

it('takes hours from hours', () => {
	const day = [
		[480, 720],
		[780, 1020],
	] as const;
	expect(without(day, [[600, 840]])).toEqual([
		[480, 600],
		[840, 1020],
	]);
	expect(without(day, [[0, 1440]])).toEqual([]);
	expect(without(day, [])).toEqual(day);
});
