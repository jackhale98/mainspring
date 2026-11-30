// SPDX-License-Identifier: GPL-2.0-or-later
// The service worker's update flow (phase-4.md 9.1; ADR-0012 #6 and its amendment) and when the
// update's Reload asks first.
import { describe, expect, it } from 'vitest';
import type { SyncStatus } from '../sync/types';
import {
	reloadQuestion,
	updatePending,
	updateStep,
	type UpdateEvent,
	type UpdatePhase,
} from './pwa-update';

function run(events: UpdateEvent[], from: UpdatePhase = 'current') {
	let phase = from;
	const effects: string[] = [];
	for (const e of events) {
		const s = updateStep(phase, e);
		phase = s.phase;
		if (s.effect !== 'none') effects.push(s.effect);
	}
	return { phase, effects };
}

describe('updateStep', () => {
	it('a new worker waits; Reload activates it and reloads once the controller changes', () => {
		expect(run([{ type: 'waiting' }])).toEqual({ phase: 'waiting', effects: [] });
		expect(run([{ type: 'waiting' }, { type: 'reload' }])).toEqual({
			phase: 'activating',
			effects: ['skip-waiting'],
		});
		expect(
			run([{ type: 'waiting' }, { type: 'reload' }, { type: 'controller', had: true }]),
		).toEqual({ phase: 'activating', effects: ['skip-waiting', 'reload'] });
	});

	it('reloads anyway when the controller does not change in time', () => {
		expect(run([{ type: 'waiting' }, { type: 'reload' }, { type: 'timeout' }]).effects).toEqual([
			'skip-waiting',
			'reload',
		]);
		expect(run([{ type: 'timeout' }]).effects).toEqual([]);
	});

	it('a second Reload while activating sends nothing more', () => {
		expect(run([{ type: 'waiting' }, { type: 'reload' }, { type: 'reload' }]).effects).toEqual([
			'skip-waiting',
		]);
	});

	it('the first worker claiming the page is not an update', () => {
		expect(run([{ type: 'controller', had: false }])).toEqual({ phase: 'current', effects: [] });
		expect(updatePending('current')).toBe(false);
	});

	it('a controller another tab activated leaves this page stale: Reload reloads plainly', () => {
		const stale = run([{ type: 'waiting' }, { type: 'controller', had: true }]);
		expect(stale).toEqual({ phase: 'stale', effects: [] });
		expect(run([{ type: 'controller', had: true }]).phase).toBe('stale');
		expect(run([{ type: 'reload' }], 'stale').effects).toEqual(['reload']);
		expect(updatePending('stale')).toBe(true);
	});

	it('with nothing waiting, Reload falls back to the plain reload', () => {
		expect(run([{ type: 'reload' }])).toEqual({ phase: 'current', effects: ['fallback'] });
	});

	it('a waiting worker that goes away takes the offer with it', () => {
		expect(run([{ type: 'waiting' }, { type: 'gone' }])).toEqual({ phase: 'current', effects: [] });
		expect(run([{ type: 'gone' }], 'stale').phase).toBe('stale');
		expect(run([{ type: 'waiting' }], 'stale').phase).toBe('stale');
	});

	it('shows "New version · Reload" from waiting until the reload', () => {
		for (const p of ['waiting', 'activating', 'stale'] as const)
			expect(updatePending(p)).toBe(true);
	});
});

describe('reloadQuestion (ADR-0012 amendment)', () => {
	const calm = { dirty: false, saving: false, sync: null, conflictViewOpen: false };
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
		expect(reloadQuestion({ dirty: true, saving: true, sync: null, conflictViewOpen: true })).toBe(
			'unsaved',
		);
	});
});
