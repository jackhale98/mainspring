// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Each person's and group's load in the weeks from the status date, for the strip in the phone's
 * Team list and "this week" under a tapped name. It is the heatmap's own model (`buildLoad`, one
 * build for the whole plan, not one per row) with the plan's thresholds, so a week reads as it does
 * there, without the held and unmet work the heatmap adds later. A plan that starts after the
 * status date has its first weeks; one that ended before it has none. Kept per result.
 */
import { createTimeZoneHost } from '../../engine/timezone';
import type { Minutes, ScheduleResult } from '../../engine/protocol';
import { shownScenario } from '../schedule/finish';
import type { ResourceId, SymbolIndex } from '../tjp/index';
import { availabilityOf } from '../workload/availability';
import { buildLoad } from '../workload/load';
import type { Band, Thresholds } from '../workload/types';
import { statusOf } from './upcoming';

export const STRIP_WEEKS = 8;

export interface Week {
	readonly booked: Minutes;
	readonly available: Minutes;
	readonly band: Band;
}

export interface TeamWeeks {
	/** The start of the first week. */
	readonly from: Minutes;
	/** At most `STRIP_WEEKS` weeks each, fewer where the project ends. */
	readonly rows: ReadonlyMap<ResourceId, readonly Week[]>;
}

const zones = createTimeZoneHost();
const kept = new WeakMap<
	ScheduleResult,
	{ index: SymbolIndex; thresholds: string; value: TeamWeeks }
>();

/** Null when there is nothing to show: the plan did not schedule, or it ended before the status date. */
export function teamWeeks(
	result: ScheduleResult,
	index: SymbolIndex,
	thresholds: Thresholds,
): TeamWeeks | null {
	const scenario = shownScenario(result);
	if (!result.project || scenario === null) return null;
	const status = statusOf(result.project);
	if (status.where === 'after') return null;
	const key = `${thresholds.spareBelow} ${thresholds.overAbove}`;
	const known = kept.get(result);
	if (known && known.index === index && known.thresholds === key) return known.value;
	const model = buildLoad({
		result,
		index,
		zones,
		kind: 'week',
		collapsed: new Set(),
		availability: availabilityOf(result, scenario),
		demand: null,
	});
	const first = Math.max(0, model.axis.indexOf(status.at));
	const count = Math.min(STRIP_WEEKS, model.axis.count - first);
	const rows = new Map(
		model.rows.map((row, r) => [
			row.id,
			Array.from({ length: count }, (_, n) => ({
				booked: model.booked[r]?.[first + n] ?? 0,
				available: model.available[r]?.[first + n] ?? 0,
				band: model.band(r, first + n, thresholds),
			})),
		]),
	);
	const value = { from: model.axis.bounds[first] ?? 0, rows };
	kept.set(result, { index, thresholds: key, value });
	return value;
}
