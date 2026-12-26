// SPDX-License-Identifier: GPL-2.0-or-later
// What TaskJuggler makes of these definitions is compared with native in
// tests/engine/reports.native.test.ts; here is what the app chooses.
import { describe, expect, it } from 'vitest';
import {
	chartScale,
	READY_KINDS,
	readyDefinition,
	readyKindOf,
	readyKinds,
	readyText,
	type ReadyOptions,
} from './ready';

const plan: ReadyOptions = { scenario: null, first: 'plan', days: 120, tasks: 30, costs: false };

describe('ready-made reports', () => {
	it('offers costs only for a plan with a balance', () => {
		expect(readyKinds(plan)).toEqual(READY_KINDS.filter((k) => k !== 'costs'));
		expect(readyKinds({ ...plan, costs: true })).toEqual([...READY_KINDS]);
		expect(readyText(plan)).not.toContain('revenue');
	});

	it.each([
		[30, 20, 'day'],
		[46, 20, 'week'],
		[400, 400, 'week'],
		[90, 1225, 'month'],
		[401, 20, 'month'],
		[1001, 20, 'quarter'],
	])('a plan of %i days and %i tasks is charted by %s', (days, tasks, scale) => {
		expect(chartScale(days, tasks)).toBe(scale);
		expect(readyDefinition('gantt', { ...plan, days, tasks })).toContain(`chart { scale ${scale} `);
	});

	it('names the scenario on screen, and the first one only where a condition needs it', () => {
		expect(readyDefinition('tasks', plan)).not.toContain('scenarios');
		expect(readyDefinition('milestones', plan)).toContain('hidetask ~ismilestone(plan)');
		const late = readyDefinition('milestones', { ...plan, scenario: 'late' });
		expect(late).toContain('  scenarios late\n');
		expect(late).toContain('hidetask ~ismilestone(late)');
	});

	it('gives the engine names no plan has, and the plan the short name or a free one', () => {
		const ids = [...readyText({ ...plan, costs: true }).matchAll(/^\w+report (\w+) "(\w+)" \{$/gm)];
		expect(ids.map((m) => readyKindOf(m[1] ?? ''))).toEqual([...READY_KINDS]);
		expect(ids.every((m) => m[1] === m[2])).toBe(true);
		expect(readyKindOf('status')).toBeNull();
		expect(readyDefinition('status', plan)).toMatch(
			/^taskreport "Status" \{\n {2}headline "Status"\n/,
		);
		expect(readyDefinition('status', plan, 'Status 2')).toMatch(
			/^taskreport "Status 2" \{\n {2}headline "Status"\n/,
		);
	});
});
