// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The tasks whose dates in the first schedule are not Project's, for the report after an import. Both are
 * instants in UTC. Friday 17:00 and Monday 8:00 are the same to who works from 8 to 17: two times without
 * working time between them are not a change. The working time is that of the task's people; the project's
 * for a task without any, and both for one that takes the project's days with people on it. Elapsed time
 * has no such breaks. A group is as its first and its last task are.
 */
import type { ScheduleResult } from '../../../engine/protocol';
import { epochOf, snapshotOf } from '../../baselines/snapshot';
import { shownScenario } from '../../schedule/finish';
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
	/** Which of the two is another one; both without dates. The numbers may differ where it is the same. */
	readonly differs: { readonly start: boolean; readonly end: boolean };
}

export function dateChanges(
	result: ScheduleResult,
	dates: Imported['dates'],
): readonly DateChange[] {
	const { project } = result;
	if (!project || dates.length === 0) return [];
	const zero = epochOf(project.start);
	type Times = readonly (readonly [number, number])[];
	/** How many of the working times end at or before `t`, and whether it is in one. */
	const at = (times: Times, t: number): readonly [number, boolean] => {
		let [lo, hi] = [0, times.length];
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if ((times[mid]?.[1] ?? 0) <= t) lo = mid + 1;
			else hi = mid;
		}
		return [lo, (times[lo]?.[0] ?? Infinity) < t];
	};
	const free = (times: Times, a: number, b: number): boolean => {
		const [x, y] = [at(times, a - zero), at(times, b - zero)];
		return x[0] === y[0] && !x[1] && !y[1];
	};

	const scenario = shownScenario(result) ?? '';
	const hours = new Map(
		result.resources.map((r) => [r.id, r.scenarios[scenario]?.workingTime ?? project.workingTime]),
	);
	const people = new Map(result.tasks.map((t) => [t.id, t.scenarios[scenario]?.allocated ?? []]));
	const by = new Map(dates.map((d) => [d.task, d.by]));
	const now = new Map(snapshotOf(result).map((t) => [t.id, t]));
	const kids = new Map<TaskId, TaskId[]>();
	for (const t of result.tasks) {
		if (t.parent === null) continue;
		const list = kids.get(t.parent);
		if (list) list.push(t.id);
		else kids.set(t.parent, [t.id]);
	}

	/** Whether Project's date `was` is the one the task has now. */
	const same = (task: TaskId, edge: 'start' | 'end', was: number): boolean => {
		const is = now.get(task)?.[edge] ?? null;
		if (is === was) return true;
		if (is === null) return false;
		const inside = kids.get(task);
		if (inside) return inside.some((k) => now.get(k)?.[edge] === is && same(k, edge, was));
		if (by.get(task) === 'clock') return false;
		const own = (people.get(task) ?? []).map((r) => hours.get(r) ?? project.workingTime);
		const all = by.get(task) === 'people' && own.length > 0 ? own : [project.workingTime, ...own];
		return all.every((times) => free(times, was, is));
	};
	return dates.flatMap(({ task, name, start, end }): DateChange[] => {
		const was = { start: epochOf(start), end: epochOf(end) };
		const t = now.get(task);
		if (!t || t.start === null || t.end === null)
			return [{ task, name, was, now: null, differs: { start: true, end: true } }];
		const differs = {
			start: !same(task, 'start', was.start),
			end: !same(task, 'end', was.end),
		};
		if (!differs.start && !differs.end) return [];
		return [{ task, name, was, now: { start: t.start, end: t.end }, differs }];
	});
}
