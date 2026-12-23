// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Two scenarios of one result side by side (phase-5.md 5.5): which one the shown one is compared with, and
 * every task whose dates differ. It reads the engine's result; nothing here schedules.
 */
import type { Minutes, ProjectInfo, ScenarioInfo, ScheduleResult } from '../../engine/protocol';
import { shownScenario } from './finish';

export interface Dates {
	readonly start: Minutes | null;
	readonly end: Minutes | null;
}
export interface TaskDiff {
	readonly task: string;
	readonly a: Dates;
	readonly b: Dates;
}

export const activeScenarios = (r: ScheduleResult | null): readonly ScenarioInfo[] =>
	r?.project?.scenarios.filter((s) => s.active) ?? [];

/**
 * What a scenario is compared with: the nearest one above it that is scheduled, which has every value the
 * scenario does not set itself. Null for the top one: it is the baseline.
 */
export function baselineOf(r: ScheduleResult | null, scenario: string | null): string | null {
	const all = r?.project?.scenarios ?? [];
	let at = all.find((s) => s.id === scenario);
	while (at && at.parent !== null) {
		const up = at.parent;
		at = all.find((s) => s.id === up);
		if (at?.active) return at.id;
	}
	return null;
}

export function datesIn(t: ScheduleResult['tasks'][number], scenario: string): Dates {
	const s = t.scenarios[scenario];
	return { start: s?.start ?? null, end: s?.end ?? null };
}

/** Every task, groups included, whose start or end is not the same minute; in the plan's order. */
export function compareScenarios(r: ScheduleResult, a: string, b: string): readonly TaskDiff[] {
	return r.tasks.flatMap((t) => {
		const [x, y] = [datesIn(t, a), datesIn(t, b)];
		return x.start === y.start && x.end === y.end ? [] : [{ task: t.id, a: x, b: y }];
	});
}

/**
 * The shown scenario and its parents, nearest first: ['delayed', 'plan']. What a task says in a
 * scenario is what is written for it, else what its parent scenario says.
 */
export function scenarioChain(
	project: Pick<ProjectInfo, 'scenarios'> | null,
	shown: string | null,
): readonly string[] {
	const chain: string[] = [];
	let id: string | null = shown;
	while (id !== null && !chain.includes(id)) {
		chain.push(id);
		const at: string = id;
		id = project?.scenarios.find((s) => s.id === at)?.parent ?? null;
	}
	return chain;
}

/** The shown scenario when it is below another, so that a value of its own needs its prefix; else null. */
export function derivedScenario(r: ScheduleResult | null): string | null {
	const shown = r && shownScenario(r);
	const at = r?.project?.scenarios.find((s) => s.id === shown);
	return at && at.parent !== null ? at.id : null;
}
