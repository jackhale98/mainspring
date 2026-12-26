// SPDX-License-Identifier: GPL-2.0-or-later
/** The state of the open plan that the Reports view's reports are of (ADR-0031). Loaded with the view. */
import type { ScheduleResult } from '../../engine/protocol';
import type { ReadyOptions } from '../reports/ready';
import { shownScenario } from '../schedule/finish';
import { scheduleRequestOf } from '../workspace/workspace';
import type { AppState } from './app.svelte';
import type { ReportsPlan } from './reports.svelte';

/** Which plan is open: another number each time one opens, also the same again (`ReportsPlan.plan`). */
export const openingOf = (app: Pick<AppState, 'openSerial'>): string => String(app.openSerial);

/** What the ready-made reports are fitted to; null before the plan has run. */
export function readyOf(result: ScheduleResult | null): ReadyOptions | null {
	const project = result?.project;
	const first = project?.scenarios[0]?.id;
	if (!result || !project || first === undefined) return null;
	const scenario = shownScenario(result);
	return {
		scenario: scenario === first ? null : scenario,
		first,
		days: (Date.parse(project.end) - Date.parse(project.start)) / 86_400_000,
		tasks: result.tasks.length,
		costs: !!result.costs,
	};
}

/**
 * Null until the plan has a schedule. Also while another one opens: its key is there at once, but the
 * text and the schedule are the last one's until it is ready.
 */
export function reportsPlan(
	app: Pick<AppState, 'openSerial' | 'phase' | 'run' | 'workspace'>,
	ready: ReadyOptions | null,
): ReportsPlan | null {
	const ws = app.workspace;
	if (!ws || !ready || app.phase !== 'ready') return null;
	const plan = openingOf(app);
	return {
		key: `${plan}\n${app.run?.version ?? 0}\n${ready.scenario ?? ''}`,
		plan,
		request: () => scheduleRequestOf(ws, 0),
		ready,
	};
}
