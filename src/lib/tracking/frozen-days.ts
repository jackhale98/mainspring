// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Recording work on days that are frozen (ADR-0029, phase-5.md release 10 #7): the freeze wrote what was
 * planned, and what a person says they did takes its place on those days, for whatever task it was. Work
 * recorded by hand is never taken out. It is one `batch`: `clearBookings` for the frozen stretches, then
 * `addBooking`; freeze.ts and batch.ts have to be loaded for it (`hasFrozen`).
 *
 * A task that loses its work has that much left to do, after the status date: say what is replaced. Where
 * the plan would stop, the record is refused (frozen-stop.ts).
 */
import type { SymbolIndex } from '../tjp/index';
import { datesOf, inScenario, statusDate } from '../tjp/edit/bookings-checks';
import { bookingsPath } from '../tjp/edit/freeze-file';
import { laterThan } from '../tjp/edit/freeze-out';
import type { BatchIntent, IntentOf, TaskId, WorkspacePath } from '../tjp/edit/types';
import type { ZoneEnv } from '../tjp/values/civil';
import { dateFromEpoch, printTjDate } from '../tjp/values/date';
import type { WorkspaceSnapshot } from '../workspace/workspace';

/** Epoch seconds. */
type Stretch = readonly [start: number, end: number];

export interface WorkOf {
	/** What a freeze wrote, by any task. */
	readonly frozen: ReadonlyArray<{ readonly task: TaskId; readonly at: Stretch }>;
	/** What was recorded by hand, by any task. */
	readonly hand: readonly Stretch[];
}

/** Whether the plan has frozen work, so that `clearBookings` may be asked for. */
export const hasFrozen = (index: SymbolIndex, entry: WorkspacePath): boolean =>
	index.bookings.some((b) => b.statement.file === bookingsPath(entry));

/** The recorded work of a person in a scenario (its id), by start. What cannot be read is left out. */
export function workOf(
	index: SymbolIndex,
	entry: WorkspacePath,
	resource: string,
	scenario: string,
): WorkOf {
	const own = bookingsPath(entry);
	const frozen: { task: TaskId; at: Stretch }[] = [];
	const hand: Stretch[] = [];
	for (const b of index.bookings) {
		if (b.resource !== resource || b.textOnly || !inScenario(index, b, scenario)) continue;
		for (const { start, end } of b.intervals ?? []) {
			if (b.statement.file !== own || b.task === null) hand.push([start, end]);
			else frozen.push({ task: b.task, at: [start, end] });
		}
	}
	return {
		frozen: frozen.sort((a, b) => a.at[0] - b.at[0]),
		hand: hand.sort((a, b) => a[0] - b[0]),
	};
}

const meet = (a: Stretch, b: Stretch): boolean => a[0] < b[1] && b[0] < a[1];

/** The tasks that lose frozen work when `days` (whole days) are recorded anew. */
export const replaced = (work: WorkOf, days: Stretch): readonly TaskId[] => [
	...new Set(work.frozen.filter((f) => meet(f.at, days)).map((f) => f.task)),
];

/**
 * The tasks after `task` that have begun: they have recorded work, or their own start is over, which a
 * freeze also writes for a task nobody works on. While there is one, `task` cannot get work after the
 * status date: TaskJuggler refuses the plan, as those would have begun before it ends.
 */
export function begunAfter(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	task: TaskId,
	scenario: string,
): readonly TaskId[] {
	const has = new Set(index.bookings.map((b) => b.task));
	const now = statusDate(index) ?? -Infinity;
	return [...laterThan(ws, index, task, true)].filter((t) => {
		const sym = index.tasks.get(t);
		const start = sym ? datesOf({ ws, index }, sym, scenario).start : null;
		return has.has(t) || (start !== null && start < now);
	});
}

/** The frozen stretches of `days`, joined where no work by hand is in between. */
function stretches(work: WorkOf, days: Stretch): Stretch[] {
	const out: [number, number][] = [];
	for (const { at } of work.frozen) {
		if (!meet(at, days)) continue;
		const [from, to] = [Math.max(at[0], days[0]), Math.min(at[1], days[1])];
		const last = out.at(-1);
		if (last && !work.hand.some((h) => meet(h, [last[0], to]))) last[1] = Math.max(last[1], to);
		else out.push([from, to]);
	}
	return out;
}

/**
 * The steps that record work: what was frozen for the person on `days` goes, then the booking. `days` are the
 * whole days of the work, midnight to midnight, also when only some hours of them are recorded.
 * Null: a date cannot be written, as the plan's time zone is not known.
 */
export function recordSteps(
	work: WorkOf,
	booking: IntentOf<'addBooking'>,
	days: Stretch,
	env: ZoneEnv,
): readonly BatchIntent[] | null {
	const steps: BatchIntent[] = [];
	for (const s of stretches(work, days)) {
		const [start, end] = s.map((at) => {
			const d = dateFromEpoch(at, env);
			const text = d && printTjDate(d);
			return text?.ok ? text.value : null;
		});
		if (!start || !end) return null;
		const { resource, scenario } = booking;
		steps.push({ type: 'clearBookings', of: { task: null, resource }, scenario, start, end });
	}
	return [...steps, booking];
}
