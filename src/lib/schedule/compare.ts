// SPDX-License-Identifier: GPL-2.0-or-later
/** What differs between the schedule on screen and what it is compared with; loads with the views that say it. */
import type { Minutes, ScheduleResult } from '../../engine/protocol';
import { datesIn, scenarioReference, type Dates, type Reference } from './scenarios';

export interface TaskDiff {
	readonly task: string;
	/** What it is called in the plan, or in the baseline when the plan has it no longer. */
	readonly name: string;
	/** In what it is compared with; null when that has not got the task. */
	readonly a: Dates | null;
	/** As shown; null when the plan has the task no longer. */
	readonly b: Dates | null;
}
/** The last end among its tasks; null without one. */
export function referenceFinish(x: Reference): Minutes | null {
	let last: Minutes | null = null;
	for (const { end } of x.tasks.values())
		if (end !== null && (last === null || end > last)) last = end;
	return last;
}

/**
 * Every task, groups included, whose start or end in `shown` is not the minute `x` has: in the plan's
 * order, then those the plan has no longer. In a scenario every task is there, in a baseline it may not be.
 */
export function compareWith(r: ScheduleResult, x: Reference, shown: string): readonly TaskDiff[] {
	const here = new Set<string>();
	const out: TaskDiff[] = [];
	for (const t of r.tasks) {
		here.add(t.id);
		const [a, b] = [x.tasks.get(t.id) ?? null, datesIn(t, shown)];
		if (a?.start !== b.start || a.end !== b.end) out.push({ task: t.id, name: t.name, a, b });
	}
	for (const [task, a] of x.tasks)
		if (!here.has(task)) out.push({ task, name: a.name, a, b: null });
	return out;
}

/** Two scenarios of one result. */
export const compareScenarios = (r: ScheduleResult, a: string, b: string): readonly TaskDiff[] =>
	compareWith(r, scenarioReference(r, a), b);
