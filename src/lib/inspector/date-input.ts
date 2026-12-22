// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Between TaskJuggler's written dates and the browser's own date and time fields (phase-4.md 39):
 * `2026-03-02` and `2026-03-02-09:00`. A date the two fields cannot say (seconds, a time zone, a day
 * that does not exist, anything else) is null, and is edited as the text it is.
 */
export interface DateParts {
	/** `YYYY-MM-DD`, or '' for no date. */
	readonly date: string;
	/** `HH:MM`, or '' for no time. */
	readonly time: string;
}

const WRITTEN = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:-(\d{1,2}):(\d{2}))?$/;
const two = (s: string): string => s.padStart(2, '0');

export function dateParts(text: string): DateParts | null {
	const t = text.trim();
	if (t === '') return { date: '', time: '' };
	const m = WRITTEN.exec(t);
	if (!m) return null;
	const [y, mo, d] = [m[1]!, two(m[2]!), two(m[3]!)];
	const day = new Date(`${y}-${mo}-${d}T00:00:00Z`);
	if (Number.isNaN(day.getTime()) || day.getUTCDate() !== Number(d)) return null;
	if (m[4] === undefined) return { date: `${y}-${mo}-${d}`, time: '' };
	if (Number(m[4]) > 23 || Number(m[5]) > 59) return null;
	return { date: `${y}-${mo}-${d}`, time: `${two(m[4])}:${m[5]!}` };
}

/** As TaskJuggler writes it; no date is '' (which removes the statement), whatever the time says. */
export const writtenDate = ({ date, time }: DateParts): string =>
	date === '' ? '' : time === '' ? date : `${date}-${time.slice(0, 5)}`;
