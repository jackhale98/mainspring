// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The tasks whose dates in the first schedule are not Project's, for the report after an import. Both are
 * instants in UTC. Friday 17:00 and Monday 8:00 are the same to a plan that works from 8 to 17: two times
 * with no working time of the project between them are not a change.
 */
import type { ScheduleResult } from '../../../engine/protocol';
import { epochOf, snapshotOf } from '../../baselines/snapshot';
import type { TaskId } from '../../tjp/index';
import type { Imported } from './types';

/** Epoch minutes. */
export interface DatePair {
	readonly start: number;
	readonly end: number;
}

export interface DateChange {
	readonly task: TaskId;
	readonly name: string;
	/** Project's. */
	readonly was: DatePair;
	/** TaskJuggler's; null for a task it gave no dates. */
	readonly now: DatePair | null;
}

export function dateChanges(
	result: ScheduleResult,
	dates: Imported['dates'],
): readonly DateChange[] {
	const { project } = result;
	if (!project) return [];
	const zero = epochOf(project.start);
	const times = project.workingTime;
	/** How many of the working times end at or before `t`, and whether it is in one. */
	const at = (t: number): readonly [number, boolean] => {
		let [lo, hi] = [0, times.length];
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if ((times[mid]?.[1] ?? 0) <= t) lo = mid + 1;
			else hi = mid;
		}
		return [lo, (times[lo]?.[0] ?? Infinity) < t];
	};
	const same = (a: number, b: number): boolean => {
		if (a === b) return true;
		const [x, y] = [at(a - zero), at(b - zero)];
		return x[0] === y[0] && !x[1] && !y[1];
	};
	const now = new Map(snapshotOf(result).map((t) => [t.id, t]));
	return dates.flatMap(({ task, name, start, end }): DateChange[] => {
		const was = { start: epochOf(start), end: epochOf(end) };
		const t = now.get(task);
		if (!t || t.start === null || t.end === null) return [{ task, name, was, now: null }];
		if (same(was.start, t.start) && same(was.end, t.end)) return [];
		return [{ task, name, was, now: { start: t.start, end: t.end } }];
	});
}
