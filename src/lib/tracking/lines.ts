// SPDX-License-Identifier: GPL-2.0-or-later
/** The recorded work a form lists, and the scenario it is recorded in (phase-5.md, release 4). */
import type { Minutes } from '../../engine/protocol';
import type { BookingSite, SourceRange } from '../tjp/index';

/** One interval of a `booking` line. */
export interface RecordLine {
	/** What `removeBooking` takes. */
	readonly at: SourceRange;
	readonly resource: string;
	readonly name: string;
	readonly start: Minutes;
	readonly end: Minutes;
}

const readable = (b: BookingSite): boolean =>
	b.resource !== null && !b.textOnly && b.intervals !== null;

/** The records by start; those only the text can change are left out (`hasTextOnly`). */
export function recordLines(
	sites: readonly BookingSite[],
	startEpoch: number,
	nameOf: (resource: string) => string,
): RecordLine[] {
	const minute = (epoch: number): Minutes => Math.round((epoch - startEpoch) / 60);
	return sites
		.filter(readable)
		.flatMap((b) => {
			const resource = b.resource as string;
			return (b.intervals ?? []).map((iv) => ({
				at: iv.at,
				resource,
				name: nameOf(resource),
				start: minute(iv.start),
				end: minute(iv.end),
			}));
		})
		.sort((a, b) => a.start - b.start);
}

export const hasTextOnly = (sites: readonly BookingSite[]): boolean =>
	sites.some((b) => !readable(b));

/**
 * The scenario to record in, as an edit names it (null: the top one). `written` is what the text says
 * (`bookingScenario`), null also where it cannot be read, as with a `trackingscenario` a macro writes:
 * then TaskJuggler's own answer counts, or the work would go to another scenario without a word.
 * Without one a booking counts in its own scenario alone, so it goes to the one on screen: `derived` is
 * that one when it is below the top (schedule/scenarios.ts), and the baseline stays as it is.
 */
export const recordScenario = (
	written: string | null,
	top: string,
	engine: string | null,
	derived: string | null,
): string | null => written ?? (engine === null ? derived : engine === top ? null : engine);
