// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The values of Project's XML: dates and times of the wall clock, durations (`PT8H0M0S`), numbers and
 * flags. What does not read as its type is null, as is what the element is missing.
 */
import { civilFromDays, daysFromCivil, lastDayOfMonth } from '../../tjp/values/civil';
import type { Hours, Wall } from './types';
import type { XmlNode } from './xml';

export const DAY = 1440;

/** The children of an element by name; the first of each. */
export class Fields {
	private readonly by = new Map<string, XmlNode>();
	constructor(readonly node: XmlNode) {
		for (const k of node.kids) if (!this.by.has(k.name)) this.by.set(k.name, k);
	}
	child(name: string): XmlNode | null {
		return this.by.get(name) ?? null;
	}
	/** The elements in a list element, `Baselines/Baseline`, or straight below for no list. */
	all(name: string, list?: string): readonly XmlNode[] {
		const of = list === undefined ? this.node : this.child(list);
		return of?.kids.filter((k) => k.name === name) ?? [];
	}
	text(name: string): string {
		return this.by.get(name)?.text ?? '';
	}
	number(name: string): number | null {
		const s = this.text(name).trim();
		const n = /^[-+]?(\d+(\.\d*)?|\.\d+)(e[-+]?\d+)?$/i.test(s) ? Number(s) : NaN;
		return Number.isFinite(n) ? n : null;
	}
	int(name: string): number | null {
		const n = this.number(name);
		return n !== null && Number.isSafeInteger(n) ? n : null;
	}
	flag(name: string, missing = false): boolean {
		const s = this.text(name).trim();
		return s === '' ? missing : s === '1' || s === 'true';
	}
	date(name: string): Wall | null {
		return parseDate(this.text(name));
	}
	minutes(name: string): number | null {
		return parseMinutes(this.text(name));
	}
}

export function parseDate(s: string): Wall | null {
	const m = /^\s*(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?/.exec(s);
	if (!m) return null;
	const [year = 0, month = 0, day = 0, hour = 0, minute = 0] = m
		.slice(1)
		.map((x) => Number(x ?? 0));
	if (month < 1 || month > 12 || day < 1 || day > lastDayOfMonth(month, year)) return null;
	if (hour > 24 || minute > 59) return null;
	return daysFromCivil(year, month, day) * DAY + hour * 60 + minute;
}

/** Minutes of `PT8H30M0S`; null for a negative one. */
export function parseMinutes(s: string): number | null {
	const m =
		/^\s*P(?:(\d{1,9})D)?(?:T(?:(\d{1,9})H)?(?:(\d{1,9})M)?(?:(\d{1,9}(?:\.\d+)?)S)?)?\s*$/.exec(s);
	if (!m || !/\d/.test(s)) return null;
	const [d = 0, h = 0, min = 0, sec = 0] = m.slice(1).map((x) => Number(x ?? 0));
	return d * DAY + h * 60 + min + sec / 60;
}

/** Minutes since midnight of `08:00:00`. */
function parseTime(s: string): number | null {
	const m = /^\s*(?:\d{4}-\d\d-\d\dT)?(\d\d):(\d\d)/.exec(s);
	const at = m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
	return at <= DAY ? at : null;
}

/** Hours in order, those that touch or overlap as one. */
export function tidy(list: readonly (readonly [number, number])[]): Hours {
	const out: [number, number][] = [];
	for (const [a, b] of [...list].sort((x, y) => x[0] - y[0])) {
		const last = out[out.length - 1];
		if (b <= a) continue;
		if (last && a <= last[1]) last[1] = Math.max(last[1], b);
		else out.push([a, b]);
	}
	return out;
}

/** The hours Project gives a calendar until someone changes them. */
export const USUAL: Hours = [
	[480, 720],
	[780, 1020],
];

/**
 * The hours of a `WeekDay` or an `Exception`. A day ends at 24:00, which the file writes as 00:00; from 22:00
 * to 06:00 is until 30:00, and calendar.ts gives those six hours to the next day.
 */
export function hoursOf(f: Fields): Hours {
	if (!f.flag('DayWorking')) return [];
	const times = f.all('WorkingTime', 'WorkingTimes');
	if (times.length === 0) return USUAL;
	return tidy(
		times.flatMap((t) => {
			const of = new Fields(t);
			const [from, to] = [parseTime(of.text('FromTime')), parseTime(of.text('ToTime'))];
			if (from === null || to === null) return [];
			return [[from, to === 0 || to < from ? to + DAY : to] as const];
		}),
	);
}

export const dayOf = (t: Wall): number => Math.floor(t / DAY);

/** `2026-03-02` and `2026-03-02T08:00`. */
export function isoWall(t: Wall): string {
	const { year, month, day } = civilFromDays(dayOf(t));
	const p = (n: number, w = 2): string => String(n).padStart(w, '0');
	const at = t - dayOf(t) * DAY;
	return `${p(year, 4)}-${p(month)}-${p(day)}T${p(Math.floor(at / 60))}:${p(at % 60)}`;
}
