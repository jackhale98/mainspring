// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The way to the status screens, for every view that shows them. It is one function in the small status
 * chunk, so that the list of what they need stands there once and not in each view's chunk.
 */
export const loadStatus = () => import('./StatusPart.svelte');
