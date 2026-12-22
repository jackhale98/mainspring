// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Whether two `booking` statements record the same time (check.ts, `independent`; phase-5.md 5.4).
 * TaskJuggler refuses a person booked twice in one slot, so of the bookings two devices add to one
 * task, those of different people, or of one person at different times, both stay; the rest are a
 * conflict to choose from. In a person's own body every booking is theirs, whatever task it names.
 *
 * Times are compared as written, without the plan's time zone: both sides write in the same one. A
 * duration may end an hour later there than counted here, so one gets an hour more. What cannot be
 * read (a macro, an explicit offset, a calculated date) meets everything. Two bookings of one person
 * on different tasks are in different blocks: the merged plan can still hold such a pair, and the
 * schedule names it (`booking_conflict`).
 */
import type { SyntaxNode } from '@lezer/common';
import { readBooking, type BookingParts, type WrittenInterval } from '../index/booking';
import { enclosingStatement } from '../tree';
import { projectContext, resolveInterval, type DateExpr } from '../values';

const HOUR = 3600;
const LOCAL = projectContext({ granularity: 60 });
const plain = (d: DateExpr): boolean => d.kind === 'date' && d.date.zone === null;

function span({ value }: WrittenInterval): readonly [number, number] | null {
	const { start, end } = value;
	if (!plain(start) || (end?.kind === 'date' && !plain(end.date))) return null;
	const r = resolveInterval(value, LOCAL);
	return r.ok ? [r.value[0], r.value[1] + (end?.kind === 'duration' ? HOUR : 0)] : null;
}

/** Whether the statement is in a task's body, where the id is the person's. */
function inTask(st: SyntaxNode, text: string): boolean {
	const up = st.parent && enclosingStatement(st.parent);
	return !!up && /^(supplement\s+)?task\b/.test(text.slice(up.from, up.to));
}

/** Whether both may book one person in one slot (module comment). */
export function bookingsMeet(x: SyntaxNode, tx: string, y: SyntaxNode, ty: string): boolean {
	const a = readBooking(x, tx);
	const b = readBooking(y, ty);
	const known = (p: BookingParts | null): p is BookingParts => !!p && p.path !== null;
	if (!known(a) || !known(b)) return true;
	if (a.path !== b.path && inTask(x, tx) && inTask(y, ty)) return false;
	if (!a.intervals || !b.intervals) return true;
	const sb = b.intervals.map(span);
	return a.intervals
		.map(span)
		.some((p) => sb.some((q) => !p || !q || (p[0] < q[1] && q[0] < p[1])));
}
