// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The dates of a schedule as a baseline keeps them (ADR-0026 #1), and its costs when they are on (ADR-0030
 * #8): those of the scenario on screen.
 */
import type { ScheduleResult } from '../../engine/protocol';
import { shownScenario } from '../schedule/finish';
import { datesIn } from '../schedule/scenarios';
import type { TaskId } from '../tjp/index';
import type { BaselineTask } from './file';

/** Minutes since the project's start as epoch minutes, and back. */
export const epochOf = (projectStart: string): number => Date.parse(projectStart) / 60_000;

/** Costs with those of the subtasks in them, by task id, as each task's own. */
export function ownCosts(totals: ReadonlyMap<TaskId, number>): ReadonlyMap<TaskId, number> {
	const own = new Map(totals);
	for (const [id, cost] of totals) {
		const up = id.slice(0, Math.max(0, id.lastIndexOf('.')));
		const above = own.get(up);
		if (above !== undefined) own.set(up, above - cost);
	}
	return own;
}

export function snapshotOf(r: ScheduleResult): readonly BaselineTask[] {
	const scenario = shownScenario(r);
	if (!r.project || scenario === null) return [];
	const zero = epochOf(r.project.start);
	const at = (m: number | null): number | null => (m === null ? null : zero + m);
	const costs = r.costs?.scenarios[scenario]?.tasks;
	const own = costs && ownCosts(new Map(r.tasks.map((t) => [t.id, costs[t.id]?.cost.total ?? 0])));
	return r.tasks.map((t) => {
		const d = datesIn(t, scenario);
		return {
			id: t.id,
			name: t.name,
			start: at(d.start),
			end: at(d.end),
			...(own ? { cost: own.get(t.id) ?? 0 } : {}),
		};
	});
}
