// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The way to the chunks of the screens of costs: one module, so that their names, and what the task's
 * details need to fetch theirs, stand in one place and not in each view's chunk.
 */
export const loadSetting = () => import('./CostsSetting.svelte');
export const loadPersonCosts = () => import('./PersonCosts.svelte');

type TaskPart = typeof import('./TaskCost.svelte');
let part = $state.raw<TaskPart | null>(null);
let asked = false;

/** The costs of a task's details while costs are `on`; null while they are not, and until it has arrived. */
export function taskCostPart(on: boolean): TaskPart | null {
	if (!on) return null;
	if (!asked) {
		asked = true;
		import('./TaskCost.svelte').then(
			(m) => (part = m),
			() => (asked = false),
		);
	}
	return part;
}
