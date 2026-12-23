// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The days of a calendar exception (`Exception` in the schema): a range, or days that repeat in it.
 * Project writes the last day of a repetition, also of one entered by its number of times, so the range
 * always ends it. Checked with files Project wrote: weeks count from the Sunday of the first week.
 */
import { civilFromDays, daysFromCivil, lastDayOfMonth } from '../../tjp/values/civil';
import type { Fields } from './fields';

export type Days = readonly [from: number, to: number];

/** 0 = Sunday. 1970-01-01 was a Thursday. */
export const weekdayOf = (day: number): number => (((day + 4) % 7) + 7) % 7;

/** Whether a day is what `MonthItem` says: any day, a weekday, a weekend day, or one day of the week. */
const isItem = (day: number, item: number): boolean => {
	const w = weekdayOf(day);
	if (item <= 0) return true;
	if (item === 1) return w > 0 && w < 6;
	return item === 2 ? w === 0 || w === 6 : w === item - 3;
};

/** The first to fourth, or the last, day of a month that is `item`; null when it has none. */
function byPosition(year: number, month: number, item: number, position: number): number | null {
	const first = daysFromCivil(year, month, 1);
	const all = Array.from({ length: lastDayOfMonth(month, year) }, (_, i) => first + i).filter((d) =>
		isItem(d, item),
	);
	return (position >= 4 ? all[all.length - 1] : all[Math.max(0, position)]) ?? null;
}

/** What a day of a repetition costs of a file's budget (read.ts). */
export function repeats(f: Fields, from: number, to: number): { days: Days[]; cost: number } {
	const type = f.int('Type') ?? 0;
	const every = Math.min(Math.max(1, f.int('Period') ?? 1), 10_000);
	const item = f.int('MonthItem') ?? 0;
	const position = f.int('MonthPosition') ?? 0;
	const days: Days[] = [];
	const add = (d: number | null): void => {
		if (d !== null && d >= from && d <= to) days.push([d, d]);
	};
	if (type >= 2 && type <= 5) {
		const yearly = type < 4;
		const start = civilFromDays(from);
		const month = yearly ? (f.int('Month') ?? 0) + 1 : start.month;
		const on = f.int('MonthDay') ?? 1;
		if (month < 1 || month > 12) return { days, cost: 1 };
		let cost = 0;
		for (let n = start.year * 12 + month - 1; ; n += yearly ? 12 : every) {
			const [y, m] = [Math.floor(n / 12), (n % 12) + 1];
			if (daysFromCivil(y, m, 1) > to) return { days, cost };
			if (type === 3 || type === 5) add(byPosition(y, m, item, position));
			else if (on >= 1 && on <= lastDayOfMonth(m, y)) add(daysFromCivil(y, m, on));
			cost += 31;
		}
	}
	if (type === 6) {
		const mask = f.int('DaysOfWeek') ?? 0;
		for (let week = from - weekdayOf(from); week <= to; week += 7 * every)
			for (let w = 0; w < 7; w++) if ((mask >> w) & 1) add(week + w);
		return { days, cost: to - from + 1 };
	}
	if (type === 8 || (type === 7 && every > 1)) {
		let n = 0;
		for (let d = from; d <= to; d++) if (type === 7 || isItem(d, 1)) if (n++ % every === 0) add(d);
		return { days, cost: to - from + 1 };
	}
	return { days: [[from, to]], cost: 1 };
}
