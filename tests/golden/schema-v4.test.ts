// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The result schema v4 fields (phase-5 spec 5.3, ADR-0023) in the goldens: values worked out by hand
 * from the text of the plans syn-24 to syn-27, and the rules src/engine/protocol.ts states for
 * expectedComplete and gauge, checked on every golden. Parity and the recorder's cross-check
 * compare the same fields with TaskJuggler; this checks that they mean what the app will read.
 */
import { describe, expect, it } from 'vitest';
import type { TaskScenarioResult } from '../../src/engine/protocol';
import { loadCorpus } from './corpus';

const corpus = new Map(loadCorpus().map(({ plan, golden }) => [plan.id, golden.result]));

function result(id: string) {
	const r = corpus.get(id);
	if (!r) throw new Error(`no golden ${id}`);
	return r;
}

function row(planId: string, task: string, scenario = 'plan'): TaskScenarioResult {
	const s = result(planId).tasks.find((t) => t.id === task)?.scenarios[scenario];
	if (!s) throw new Error(`no ${task} in ${scenario} of ${planId}`);
	return s;
}

const limitsOf = (planId: string, person: string, scenario = 'plan') =>
	result(planId).resources.find((r) => r.id === person)?.scenarios[scenario]?.limits;

const DAY = 1440;

describe('expectedComplete and gauge, by hand (syn-24)', () => {
	const at = (task: string, scenario?: string) => {
		const s = row('syn-24-status-date-progress', task, scenario);
		return [s.expectedComplete, s.gauge];
	};

	it('counts the effort done by the status date, on Wednesday at 13:00', () => {
		// 7.5 of 10 working days since Monday the 5th; 12 days in "actual".
		expect(at('running.ahead')).toEqual([75, 'ahead']);
		expect(at('running.ahead', 'actual')).toEqual([62.5, 'ahead']);
		expect(at('running.on')).toEqual([75, 'on']);
		expect(at('running.behind')).toEqual([75, 'behind']);
		// 2.5 of 7 days: 35.714..., and 35.7 was recorded.
		expect(at('running.hair')[0]).toBeCloseTo(250 / 7, 10);
		expect(at('running.hair')[1]).toBe('behind');
		// 4.5 days of one person and half of another: 6.75 of 12 days.
		expect(at('running.pair')).toEqual([56.25, 'behind']);
	});

	it('counts calendar time for a duration', () => {
		// 8 days and 13 hours of 21 days.
		expect(at('clock.duration_run')[0]).toBeCloseTo((100 * (8 * 24 + 13)) / (21 * 24), 10);
	});

	it('is 100 for the past and 0 for the future, and on schedule without a record', () => {
		expect(at('quiet.past')).toEqual([100, 'on']);
		expect(at('quiet.later')).toEqual([0, 'on']);
		expect(at('quiet.gate_past')).toEqual([100, 'on']);
		expect(at('quiet.gate_later')).toEqual([0, 'on']);
		expect(at('later.gate_missed')).toEqual([100, 'behind']);
		expect(at('later.gate_early')).toEqual([0, 'ahead']);
	});

	it("averages a group's children, recorded values first, and takes the worst gauge", () => {
		// 90, 75, 40, 35.7 and 50 are recorded.
		expect(at('running')[0]).toBeCloseTo(290.7 / 5, 10);
		expect(at('running')[1]).toBe('behind');
		// The group records 20 %, below its children's 55 %, but its own gauge reads the children.
		expect(row('syn-24-status-date-progress', 'clock.mixed').complete).toBe(20);
		expect(at('clock.mixed')).toEqual([55, 'ahead']);
		// Its parent's average has the 20, with 60 and 30.
		expect(at('clock')[0]).toBeCloseTo(110 / 3, 10);
	});
});

describe('recorded, by hand (syn-25 and syn-26)', () => {
	it('has the lines as written, by person in resource order, merged', () => {
		expect(row('syn-25-bookings-no-tracking', 'work.build').recorded).toEqual([
			{
				resource: 'ana',
				intervals: [
					[0, 2 * DAY],
					[3 * DAY + 540, 3 * DAY + 1020],
				],
			},
		]);
		// cy's line spans his leave on the 7th, which is not booked.
		expect(row('syn-25-bookings-no-tracking', 'work.pair').recorded).toEqual([
			{ resource: 'ben', intervals: [[3 * DAY, 8 * DAY]] },
			{ resource: 'cy', intervals: [[0, 5 * DAY]] },
		]);
	});

	it('has the bookings written in the person, and none the scheduler made', () => {
		expect(row('syn-25-bookings-no-tracking', 'work.done').recorded).toEqual([
			{ resource: 'dee', intervals: [[0, 2 * DAY]] },
		]);
		expect(row('syn-25-bookings-no-tracking', 'work.plain').recorded).toEqual([]);
	});

	it('is per scenario, but for the scenarios below the tracking scenario', () => {
		const build = (scenario: string) =>
			row('syn-26-bookings-tracking', 'work.build', scenario).recorded;
		expect(result('syn-26-bookings-tracking').project?.trackingScenario).toBe('actual');
		expect(build('plan')).toEqual([]);
		expect(build('actual').map((r) => r.resource)).toEqual(['ana', 'ben']);
		expect(build('forecast')).toEqual(build('actual'));
		expect(build('what_if')).toEqual([{ resource: 'ana', intervals: [[0, DAY]] }]);
		expect(result('syn-25-bookings-no-tracking').project?.trackingScenario).toBeNull();
	});
});

describe('limits and allocation options, by hand (syn-27)', () => {
	const id = 'syn-27-limits-allocation-options';
	const frame: [number, number] = [0, 107 * DAY]; // 2026-01-07 to 2026-04-24

	it("has a task's own limits, with the days, weeks and people they count for", () => {
		expect(row(id, 'work.capped').limits).toEqual([
			{ kind: 'dailymax', minutes: 120, interval: [26 * DAY, 40 * DAY], resource: null },
		]);
		expect(row(id, 'work.parts').limits).toEqual([
			{ kind: 'dailymax', minutes: 300, interval: frame, resource: null },
			{ kind: 'maximum', minutes: 5400, interval: frame, resource: null },
		]);
		expect(row(id, 'work.parts.one').limits).toEqual([]);
		// Written as 01-14 to 02-11, both Wednesdays: whole weeks from Sunday 01-11 to 02-08.
		const weekly = { kind: 'weeklymax', minutes: 840, interval: [4 * DAY, 32 * DAY] };
		expect(row(id, 'work.parts.two').limits).toEqual([
			{ kind: 'minimum', minutes: 480, interval: frame, resource: null },
			{ ...weekly, resource: 'cy' },
			{ ...weekly, resource: 'eli' },
		]);
	});

	it("has a person's limits after inheritance, per scenario", () => {
		const project = { kind: 'weeklymax', minutes: 1800, resource: null };
		// Sunday 01-04 to Sunday 04-19.
		expect(limitsOf(id, 'ana')).toEqual([{ ...project, interval: [-3 * DAY, 102 * DAY] }]);
		const team = [{ kind: 'dailymax', minutes: 360, interval: frame, resource: null }];
		expect(limitsOf(id, 'team')).toEqual(team);
		expect(limitsOf(id, 'ben')).toEqual(team);
		expect(limitsOf(id, 'cy')?.map((l) => [l.kind, l.minutes])).toEqual([
			['dailymax', 420],
			['monthlymax', 3600],
		]);
		expect(limitsOf(id, 'cy', 'tight')?.map((l) => [l.kind, l.minutes])).toEqual([
			['dailymax', 240],
		]);
	});

	it('says how each allocation picks its people', () => {
		expect(row(id, 'work.stick').allocate).toEqual([
			{ candidates: ['ben', 'eli', 'cy'], select: 'minloaded', persistent: true, mandatory: true },
			{ candidates: ['dee'], select: 'minallocated', persistent: false, mandatory: true },
		]);
		expect(row(id, 'work.any').allocate.map((a) => a.select)).toEqual(['maxloaded', 'random']);
	});
});

describe('the rules of protocol.ts, on every golden', () => {
	const WORST = ['on', 'ahead', 'behind', 'unknown'];

	it('hold for expectedComplete and gauge of every task', () => {
		let leaves = 0;
		let groups = 0;
		for (const [id, r] of corpus) {
			for (const task of r.tasks) {
				const children = r.tasks.filter((t) => t.parent === task.id);
				for (const [scenario, s] of Object.entries(task.scenarios)) {
					const where = `${id} ${task.id} ${scenario}`;
					const kids = children.flatMap((c) => c.scenarios[scenario] ?? []);
					if (s.start === null || s.end === null) {
						expect([s.expectedComplete, s.gauge], where).toEqual([null, 'unknown']);
					} else if (kids.length === 0) {
						leaves++;
						const expected = s.expectedComplete ?? Number.NaN;
						const recorded = s.complete ?? expected;
						// Above 100 only where more work is recorded than the effort; no golden plan has that.
						expect(expected >= 0 && expected <= 100, where).toBe(true);
						expect(s.gauge, where).toBe(
							recorded > expected ? 'ahead' : recorded < expected ? 'behind' : 'on',
						);
					} else if (kids.every((k) => k.gauge !== 'unknown')) {
						groups++;
						const sum = kids.reduce((a, k) => a + (k.complete ?? k.expectedComplete ?? 0), 0);
						expect(s.expectedComplete, where).toBeCloseTo(sum / kids.length, 9);
						expect(WORST.indexOf(s.gauge), where).toBe(
							Math.max(...kids.map((k) => WORST.indexOf(k.gauge))),
						);
					}
				}
			}
		}
		expect(leaves).toBeGreaterThan(2000);
		expect(groups).toBeGreaterThan(300);
	});
});
