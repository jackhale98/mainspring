// SPDX-License-Identifier: GPL-2.0-or-later
/** Days of an update link as the reader's own language writes them. A day has no time zone: it is UTC's here. */
import type { Day } from '../../lib/updates/types';

const short = new Intl.DateTimeFormat(undefined, {
	month: 'short',
	day: 'numeric',
	timeZone: 'UTC',
});
const long = new Intl.DateTimeFormat(undefined, {
	weekday: 'long',
	month: 'long',
	day: 'numeric',
	timeZone: 'UTC',
});
const at = (d: Day): Date => new Date(d * 86_400_000);

export const shortDay = (d: Day): string => short.format(at(d));
export const longDay = (d: Day): string => long.format(at(d));
export const span = (from: Day, to: Day): string =>
	from === to ? shortDay(from) : `${shortDay(from)} – ${shortDay(to)}`;

const clock = new Intl.DateTimeFormat(undefined, {
	month: 'short',
	day: 'numeric',
	hour: 'numeric',
	minute: '2-digit',
});
/** A minute since 1970, on the reader's own clock. */
export const moment = (minute: number): string => clock.format(new Date(minute * 60_000));
