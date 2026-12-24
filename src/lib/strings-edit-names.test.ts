// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { historyStrings } from './strings';
import { lateEditNames } from './strings-edit-names';
import { HANDLERS } from './tjp/edit/apply';
import type { IntentType } from './tjp/edit/types';
import { labelOf } from './workspace/history-steps';

const LATE = import.meta.glob('./tjp/edit/*.ts', {
	query: '?raw',
	import: 'default',
	eager: true,
}) as Record<string, string>;

describe('the names of edits that load with a view', () => {
	it('come with their handlers, and until then the edit is just an edit', async () => {
		const i = { type: 'setLimit', of: 'task', id: 'a', limit: 'dailymax', value: '6h' } as const;
		expect(labelOf(i)).toBe(historyStrings.edit);
		await import('./tjp/edit/limits');
		expect(labelOf(i)).toBe('change limit');
	});

	it('every handler has a name', async () => {
		const modules = import.meta.glob('./tjp/edit/*.ts');
		for (const [path, text] of Object.entries(LATE)) {
			if (/^addHandlers\(/m.test(text)) await modules[path]?.();
		}
		// These name their attribute ("set effort").
		const byAttr = /^(set|remove)(Resource|Project|Custom)?Attr$/;
		const all = Object.keys(HANDLERS).filter((k) => !byAttr.test(k)) as IntentType[];
		expect(all.length).toBeGreaterThan(35);
		const known: Record<string, string> = { ...historyStrings.intent, ...lateEditNames };
		for (const type of all) {
			expect([type, labelOf({ type } as never)]).toEqual([type, known[type]]);
			expect(known[type]).toBeTruthy();
		}
	});
});
