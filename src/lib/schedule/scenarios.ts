// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the schedule on screen is compared with (phase-5.md 5.5, ADR-0026): another scenario of the same
 * result, or a baseline (compare.ts has what differs). It reads the engine's result; nothing here schedules.
 */
import type { Baseline } from '../baselines/file';
import type { Minutes, ProjectInfo, ScenarioInfo, ScheduleResult } from '../../engine/protocol';
import { shownScenario } from './finish';

export interface Dates {
	readonly start: Minutes | null;
	readonly end: Minutes | null;
}
/** What the shown scenario is compared with. */
export interface Reference {
	readonly kind: 'baseline' | 'scenario';
	/** The baseline's id, or the scenario's. */
	readonly id: string;
	readonly name: string;
	/** The dates of its tasks, by id, in its order. */
	readonly tasks: ReadonlyMap<string, Dates & { readonly name: string }>;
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

export function scenarioReference(r: ScheduleResult, id: string): Reference {
	const tasks = new Map(r.tasks.map((t) => [t.id, { ...datesIn(t, id), name: t.name }]));
	const name = r.project?.scenarios.find((s) => s.id === id)?.name ?? id;
	return { kind: 'scenario', id, name, tasks };
}

/** A baseline with its times as this result counts them: minutes since the project's start. */
export function baselineReference(r: ScheduleResult, b: Baseline): Reference {
	const zero = Date.parse(r.project?.start ?? '') / 60_000;
	const at = (m: number | null): Minutes | null => (m === null ? null : m - zero);
	const tasks = new Map(
		b.tasks.map((t) => [t.id, { start: at(t.start), end: at(t.end), name: t.name }]),
	);
	return { kind: 'baseline', id: b.id, name: b.name, tasks };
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
