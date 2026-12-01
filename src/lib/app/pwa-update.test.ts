// SPDX-License-Identifier: GPL-2.0-or-later
// The service worker's update flow (phase-4.md 9.1; ADR-0012 #6 and its amendment).
import { describe, expect, it } from 'vitest';
import { updatePending, updateStep, type UpdateEvent, type UpdatePhase } from './pwa-update';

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

	it('a "no" asked once more after the wait leaves the page stale, still offering the reload', () => {
		expect(run([{ type: 'waiting' }, { type: 'reload' }, { type: 'declined' }])).toEqual({
			phase: 'stale',
			effects: ['skip-waiting'],
		});
		expect(run([{ type: 'declined' }]).phase).toBe('current');
	});

	it('shows "New version · Reload" from waiting until the reload', () => {
		for (const p of ['waiting', 'activating', 'stale'] as const)
			expect(updatePending(p)).toBe(true);
	});
});
