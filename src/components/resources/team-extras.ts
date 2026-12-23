// SPDX-License-Identifier: GPL-2.0-or-later
/** What only the phone's Team list needs, as one chunk: the panel under a name and the weeks' load. */
import type { ScheduleResult } from '../../engine/protocol';
import { teamWeeks, type TeamWeeks } from '../../lib/resources/week-load';
import { browserStorage } from '../../lib/state/storage';
import type { SymbolIndex } from '../../lib/tjp/index';
import { readHeatPrefs } from '../../lib/workload/heat-prefs';

export { dayText } from '../../lib/resources/upcoming';
export { default as PersonPanel } from './PersonPanel.svelte';

/** The weeks with the thresholds the plan's heatmap has. */
export const weeksOf = (
	result: ScheduleResult,
	index: SymbolIndex,
	plan: string,
): TeamWeeks | null => teamWeeks(result, index, readHeatPrefs(browserStorage(), plan).thresholds);
