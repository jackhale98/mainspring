// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What is ahead of a person from the status date on, for the Team list and their details: the
 * status date itself, their next leave, and a date as those two write it. Read from the engine's
 * result (ADR-0007): nothing here computes a schedule.
 *
 * - The **status date** is the project's `now`. A plan can end before it (a finished one without a `now` has
 *   the clock's) or start after it: nothing is ahead then, or everything is.
 * - The **next leave** is their own (a group: its members'), with what their groups give them: the
 *   plan's global holidays are everyone's and do not count. It is the first that has not ended.
 */
import { createTimeZoneHost } from '../../engine/timezone';
import type { Minutes, ProjectInfo, ScheduleResult } from '../../engine/protocol';
import { formatMinutes } from '../gantt/ticks';
import { shownScenario } from '../schedule/finish';
import type { ResourceId } from '../tjp/index';
import { mergePairs, subtract } from '../workload/intervals';
import { membersOf } from './person';

const zones = createTimeZoneHost();

export interface StatusPlace {
	/** In minutes since the project start; the start or the end when it is outside. */
	readonly at: Minutes;
	readonly where: 'before' | 'inside' | 'after';
}

/** Where the status date is in the plan (module comment). */
export function statusOf(project: ProjectInfo): StatusPlace {
	const at = (iso: string): number =>
		Math.round((Date.parse(iso) - Date.parse(project.start)) / 6e4);
	const now = at(project.now);
	const end = at(project.end);
	if (now < 0) return { at: 0, where: 'before' };
	return now < end ? { at: now, where: 'inside' } : { at: end, where: 'after' };
}

/** When their next leave starts, or null (module comment). */
export function nextLeave(result: ScheduleResult, id: ResourceId): Minutes | null {
	const scenario = shownScenario(result);
	const project = result.project;
	if (!project || scenario === null) return null;
	const { at: from } = statusOf(project);
	const everyone = mergePairs(project.leaves.map((l) => l.interval));
	const within = membersOf(result, id);
	let next: Minutes | null = null;
	for (const r of result.resources) {
		if (r.group || !within(r.id)) continue;
		for (const leave of r.scenarios[scenario]?.leaves ?? []) {
			const first = subtract(leave.intervals, everyone).find(([, end]) => end > from);
			if (first && (next === null || first[0] < next)) next = first[0];
		}
	}
	return next;
}

/** "Mar 23", in the project's time zone. */
export function dayText(project: ProjectInfo, m: Minutes): string {
	const calendar = {
		startEpoch: Date.parse(project.start) / 1000,
		env: { zone: project.timezone, zones },
	};
	return formatMinutes(calendar, m, 'month-day');
}
