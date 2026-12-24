// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The dates of a schedule as a baseline keeps them (ADR-0026 #1), and its costs when they are on (ADR-0030
 * #8): those of the scenario on screen.
 */
import type { ScheduleResult } from '../../engine/protocol';
import { shownScenario } from '../schedule/finish';
import { datesIn } from '../schedule/scenarios';
import type { BaselineTask } from './file';

/** Minutes since the project's start as epoch minutes, and back. */
export const epochOf = (projectStart: string): number => Date.parse(projectStart) / 60_000;

export function snapshotOf(r: ScheduleResult): readonly BaselineTask[] {
	const scenario = shownScenario(r);
	if (!r.project || scenario === null) return [];
	const zero = epochOf(r.project.start);
	const at = (m: number | null): number | null => (m === null ? null : zero + m);
	const costs = r.costs?.scenarios[scenario]?.tasks;
	return r.tasks.map((t) => {
		const d = datesIn(t, scenario);
		return {
			id: t.id,
			name: t.name,
			start: at(d.start),
			end: at(d.end),
			...(costs ? { cost: costs[t.id]?.cost.total ?? 0 } : {}),
		};
	});
}
