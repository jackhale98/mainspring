// SPDX-License-Identifier: GPL-2.0-or-later
/** The names that came with late handlers (`addHandlers`): empty until such a module loads. */
import type { IntentType } from './types';

const names = new Map<IntentType, string>();

export function addNames(more: Partial<Record<IntentType, string>>): void {
	for (const [k, v] of Object.entries(more)) names.set(k as IntentType, v);
}

export const lateName = (type: IntentType): string | null => names.get(type) ?? null;
