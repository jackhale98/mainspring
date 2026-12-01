// SPDX-License-Identifier: GPL-2.0-or-later
// When the update's Reload asks first (ADR-0012 amendment).
import { describe, expect, it } from 'vitest';
import type { SyncStatus } from '../sync/types';
import { strings } from '../strings';
import { reloadQuestion, reloadQuestionText } from './reload-question';

describe('reloadQuestion (ADR-0012 amendment)', () => {
	const calm = { unkept: false, saving: false, sync: null, conflictViewOpen: false };
	const sync = (status: SyncStatus) => ({ status });

	it('asks nothing when the plan is stored and nothing runs', () => {
		expect(reloadQuestion(calm)).toBeNull();
		for (const status of [
			{ kind: 'browser-only', savedAt: 1 },
			{ kind: 'changes', files: 2 },
			{ kind: 'queued', writes: 1, why: 'offline', retryAt: null },
			{ kind: 'conflict', conflicts: 1 },
		] satisfies SyncStatus[]) {
			expect(reloadQuestion({ ...calm, sync: sync(status) }), status.kind).toBeNull();
		}
	});

	it('asks while a save or a commit is in flight', () => {
		expect(reloadQuestion({ ...calm, saving: true })).toBe('saving');
		for (const what of ['saving', 'committing', 'pulling', 'checking'] as const) {
			expect(reloadQuestion({ ...calm, sync: sync({ kind: 'working', what }) })).toBe('saving');
		}
	});

	it('asks while the conflict view is open', () => {
		expect(reloadQuestion({ ...calm, conflictViewOpen: true })).toBe('conflict');
	});

	it('asks first of all when changes are only in this tab', () => {
		expect(reloadQuestion({ unkept: true, saving: true, sync: null, conflictViewOpen: true })).toBe(
			'unsaved',
		);
	});
});

describe('reloadQuestionText', () => {
	it("puts each question in the app's words", () => {
		expect(reloadQuestionText('unsaved')).toBe(strings.update.confirmReload);
		expect(reloadQuestionText('saving')).toBe(strings.update.confirmSaving);
		expect(reloadQuestionText('conflict')).toBe(strings.update.confirmConflict);
	});
});
