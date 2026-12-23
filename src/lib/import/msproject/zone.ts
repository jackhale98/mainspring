// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The time zone of the plan. The file has none; its times are those of the clock on the wall, and the plan
 * gets the zone of the browser that imports it, if TaskJuggler takes it.
 */
import { createTimeZoneHost } from '../../../engine/timezone';
import {
	checkZoneName,
	fieldsFromUtc,
	localToEpoch,
	maxScheduleGranularity,
	type ZoneEnv,
} from '../../tjp/values/civil';
import { printTjDate } from '../../tjp/values/date';
import { DAY, dayOf } from './fields';
import type { WorkCalendar } from './calendar';
import type { Wall } from './types';

export interface Zone {
	readonly name: string | null;
	/** The coarsest `timingresolution` in it, in minutes. */
	readonly most: number;
	/** Epoch minutes of a time on the wall. */
	epoch(t: Wall): number;
}

export function zoneOf(name: string | null): Zone {
	const host = createTimeZoneHost();
	const known = new Map<number, number>();
	// Asking for an offset is slow, and the days are few.
	const zones = {
		valid: host.valid,
		offset: (zone: string, at: number): number => {
			const key = Math.floor(at / 900);
			let o = known.get(key);
			if (o === undefined) known.set(key, (o = host.offset(zone, key * 900)));
			return o;
		},
	};
	const usable = name !== null && checkZoneName(name, zones).ok;
	const env: ZoneEnv = { zone: usable ? name : null, zones };
	const cap = maxScheduleGranularity(env);
	if (cap === null) return zoneOf(null);
	// TaskJuggler looks at one day of the year, but in Lord Howe the clocks change by half an hour.
	const halves =
		usable && MONTHS.some((m) => zones.offset(name, YEAR_2026 + m * 30.4 * 86_400) % 3600 !== 0);
	const most = halves ? Math.min(cap, 1800) : cap;
	return {
		name: env.zone,
		most: most / 60,
		epoch: (t) => (localToEpoch(fieldsFromUtc(t * 60), env) ?? t * 60) / 60,
	};
}

const YEAR_2026 = Date.UTC(2026, 0, 1) / 1000;
const MONTHS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const asDate = (t: Wall, zone: number | null): string => {
	const r = printTjDate({ ...fieldsFromUtc(t * 60), zone });
	if (!r.ok) throw new Error(`import: ${r.error.code}`);
	return r.value;
};

/**
 * The start in the header. TaskJuggler reads it before it knows the `timezone`, so as UTC: `2026-03-02` is
 * 13:00 in Auckland. Where someone works in the time between, or `first` is in it, the date gets an offset. It
 * has to be on the hour in UTC.
 */
export function headDate(
	first: Wall,
	zone: Zone,
	calendars: readonly WorkCalendar[],
): { readonly text: string; /** On the wall. */ readonly at: Wall } {
	const day = dayOf(first);
	const at = day * DAY;
	const offset = at - zone.epoch(at);
	const [a, b] = [Math.min(at, at + offset), Math.max(at, at + offset)];
	const works = calendars.some((c) => {
		const days = [day - 1, day, day + 1];
		return days.some((d) => c.hoursOn(d).some(([x, y]) => d * DAY + x < b && d * DAY + y > a));
	});
	if (!works && first >= at + offset) return { text: asDate(at, null), at: at + offset };
	const hour = at + (((offset % 60) + 60) % 60);
	const start = hour <= first ? hour : hour - 60;
	return { text: asDate(start, offset), at: start };
}
