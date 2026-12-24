// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The way to the freeze screens' chunk, for every view that shows the status date. It is one function, so
 * that what it needs stands there once and not in each view's chunk.
 */
export const loadFreeze = () => import('./FreezePart.svelte');
/** The status date in the head of the phone's Plan tab. */
export const loadPlanDate = () => import('./PlanDate.svelte');
