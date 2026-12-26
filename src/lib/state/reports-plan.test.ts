// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import { createWorkspace } from '../workspace/workspace';
import { readyOf, reportsPlan } from './reports-plan';

const result = (over: object = {}): ScheduleResult =>
	({
		project: {
			start: '2026-01-05T00:00:00Z',
			end: '2026-02-04T00:00:00Z',
			scenarios: [{ id: 'plan' }],
		},
		tasks: [{}, {}],
		...over,
	}) as unknown as ScheduleResult;
type App = Parameters<typeof reportsPlan>[0];
const app = (text: string, over: Partial<Record<keyof App, unknown>> = {}): App =>
	({
		openSerial: 1,
		phase: 'ready',
		run: { version: 1 },
		workspace: createWorkspace({ files: { 'plan.tjp': text }, entry: 'plan.tjp' }),
		...over,
	}) as unknown as App;

describe('what the reports are of', () => {
	it('fits the ready-made ones to the schedule', () => {
		expect(readyOf(result())).toEqual({
			scenario: null,
			first: 'plan',
			days: 30,
			tasks: 2,
			costs: false,
		});
		expect(readyOf(null)).toBeNull();
		expect(readyOf(result({ project: null }))).toBeNull();
	});

	it('is another state after an edit, and another plan each time one opens', () => {
		const ready = readyOf(result());
		const one = reportsPlan(app('a'), ready);
		expect(one?.request()).toMatchObject({ files: { 'plan.tjp': 'a' }, entry: 'plan.tjp' });
		const edited = reportsPlan(app('b', { run: { version: 2 } }), ready);
		expect([edited?.plan === one?.plan, edited?.key === one?.key]).toEqual([true, false]);
		// The versions of a plan opened again start over, so they alone would name its old state.
		const again = reportsPlan(app('b', { openSerial: 2 }), ready);
		expect([again?.plan === one?.plan, again?.key === one?.key]).toEqual([false, false]);
	});

	it('is none while another plan opens: the text there is still the last one’s', () => {
		const ready = readyOf(result());
		expect(reportsPlan(app('a', { phase: 'loading', openSerial: 2 }), ready)).toBeNull();
		expect(reportsPlan(app('a'), null)).toBeNull();
	});
});
