// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The way to the freeze screens' chunk, for every view that shows the status date. It is one function, so
 * that what it needs stands there once and not in each view's chunk.
 */
export const loadFreeze = () => import('./FreezePart.svelte');
/** The status date in the head of the phone's Plan tab. */
export const loadPlanDate = () => import('./PlanDate.svelte');
/**
 * The way out of an error of a frozen plan. The app asks for it through this module too, so that the names
 * of what it needs are here and not in the first load.
 */
export const loadWayOut = () => import('./WayOutNotice.svelte');
