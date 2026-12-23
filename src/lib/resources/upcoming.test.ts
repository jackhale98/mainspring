// SPDX-License-Identifier: GPL-2.0-or-later
// What is ahead of a person (upcoming.ts): the status date, their next leave (their own, not the
// plan's holidays), and how a date reads.
import { describe, expect, it } from 'vitest';
import { at, plan } from '../schedule/testing';
import { resourceResult, withPeople } from '../workload/testing';
import { dayText, nextLeave, statusOf } from './upcoming';

// The frame is 8 weeks from Monday 2026-01-05; the status date is the second Monday.
const over = {
	now: '2026-01-12T00:00:00Z',
	leaves: [{ type: 'holiday' as const, name: null, interval: [at(14, 0), at(15, 0)] as const }],
};
const leave = (type: 'annual' | 'holiday', ...days: number[]) => ({
	type,
	intervals: days.map((d): [number, number] => [at(d, 9), at(d, 17)]),
});
const result = withPeople(
	plan([], { ...over, leaves: over.leaves.map((l) => ({ ...l, interval: [...l.interval] })) }),
	[
		resourceResult('team', { group: true }),
		resourceResult('ann', {
			parent: 'team',
			leaves: [leave('holiday', 14), leave('annual', 2, 22, 23)],
		}),
		resourceResult('bob', { parent: 'team', leaves: [leave('annual', 17)] }),
		resourceResult('eli', { leaves: [leave('holiday', 14)] }),
	],
	[],
);

describe('statusOf', () => {
	it('is the status date, and says when the plan starts after it or ended before it', () => {
		const project = result.project;
		if (!project) throw new Error('no project');
		expect(statusOf(project)).toEqual({ at: at(7, 0), where: 'inside' });
		expect(statusOf({ ...project, now: '2025-12-01T00:00:00Z' })).toEqual({
			at: 0,
			where: 'before',
		});
		expect(statusOf({ ...project, now: '2027-01-01T00:00:00Z' })).toEqual({
			at: at(56, 0),
			where: 'after',
		});
	});
});

describe('nextLeave', () => {
	it('is their first own leave that has not ended: not one past, not a holiday of everyone', () => {
		expect(nextLeave(result, 'ann')).toBe(at(22, 9));
		expect(nextLeave(result, 'eli')).toBeNull();
	});
	it('is none for a plan that ended before the status date', () => {
		const project = result.project;
		if (!project) throw new Error('no project');
		const ended = { ...result, project: { ...project, now: '2027-01-01T00:00:00Z' } };
		expect(nextLeave(ended, 'ann')).toBeNull();
	});
	it('is a group’s members’ first', () => {
		expect(nextLeave(result, 'team')).toBe(at(17, 9));
	});
});

describe('dayText', () => {
	it('writes the month and day in the project’s zone', () => {
		if (!result.project) throw new Error('no project');
		expect(dayText(result.project, at(22, 9))).toMatch(/27/);
	});
});
