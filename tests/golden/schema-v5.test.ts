// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The result schema v5 keys, `journal` and `costs` (phase-5.md, releases 9 to 11; ADR-0029, ADR-0030), in the
 * goldens: values worked out by hand from the text of syn-29 to syn-31, and the rules
 * src/engine/protocol.ts states, checked on every golden that has them. Parity compares the same keys
 * with the browser engine and tests/engine/costs.native.test.ts with TaskJuggler's reports; this checks
 * that they mean what the app will read.
 */
import { describe, expect, it } from 'vitest';
import type { Amount, ScenarioCosts } from '../../src/engine/protocol';
import { loadCorpus } from './corpus';

const corpus = loadCorpus();

function result(id: string) {
	const c = corpus.find(({ plan }) => plan.id === id);
	if (!c) throw new Error(`no golden ${id}`);
	return c.golden.result;
}

/** Minutes from the start of syn-29 to syn-31, 2026-01-04T00:00Z, to a local time in Berlin in winter. */
const berlin = (local: string): number =>
	(Date.parse(`${local}:00+01:00`) - Date.UTC(2026, 0, 4)) / 60_000;

describe('journal, by hand (syn-29)', () => {
	const { journal } = result('syn-29-status-notes');
	const of = (id: string) => journal?.entries.filter((e) => e.of.id === id) ?? [];

	it("has the plan's own levels, least severe first", () => {
		expect(journal?.levels).toEqual([
			{ id: 'fine', name: 'Fine', color: '#2E7D32' },
			{ id: 'watch', name: 'Keep an eye on it', color: '#BEA800' },
			{ id: 'late', name: 'Late', color: '#EF6C00' },
			{ id: 'stop', name: 'Stopped', color: '#C00000' },
		]);
	});

	it('has the notes in reading order, not by date, with what each is on', () => {
		expect(journal?.entries).toHaveLength(15);
		expect(of('core.api').map((e) => e.headline)).toEqual([
			'Search is slower than planned',
			'Started',
		]);
		const lines = journal?.entries.map((e) => e.source?.line ?? 0) ?? [];
		expect(lines).toEqual([...lines].sort((a, b) => a - b));
		expect(journal?.entries[0]).toMatchObject({
			of: { kind: 'project', id: '' },
			summary: 'Everyone was there.',
			author: null,
			alert: 'fine',
		});
		expect(of('team')[0]?.of.kind).toBe('resource');
	});

	it('has a note as written: date, author, rich text and flags', () => {
		expect(of('core')).toEqual([
			{
				of: { kind: 'task', id: 'core' },
				date: berlin('2026-01-30T12:00'),
				headline: 'Late, but the plan holds',
				alert: 'watch',
				author: 'bea',
				summary: 'The interface took *longer*.',
				details: "What is left:\n\n* the search\n* the ''export''\n",
				flags: ['internal'],
				source: { file: 'plan.tjp', line: 42 },
			},
		]);
		// Without an `alert`: the first level.
		expect(of('plan_it')[0]?.alert).toBe('fine');
	});

	it('has the level of each task above the first', () => {
		expect(journal?.alerts).toEqual({
			// Its own newer note covers the "late" one of ui.
			core: 'watch',
			'core.api': 'watch',
			'core.ui': 'late',
			// The newer note of depot, over the group's own.
			field: 'stop',
			// Two notes with one date: the worse.
			'field.site': 'late',
			'field.depot': 'stop',
			// Not here: survey, whose newer note says fine, and pack, whose note has no headline.
		});
	});
});

describe('a frozen plan, by hand (syn-30)', () => {
	const r = result('syn-30-frozen-changed');
	const row = (id: string) => r.tasks.find((t) => t.id === id)?.scenarios['plan'];

	it('keeps the past after a leave in it, a smaller effort and a new task', () => {
		expect(r.ok).toBe(true);
		expect(r.messages.map((m) => m.id)).toEqual(['overbooked_effort']);
		// Ten days are recorded; the effort says eight now.
		expect(row('p.design')).toMatchObject({
			start: berlin('2026-01-05T09:00'),
			end: berlin('2026-01-19T17:00'),
		});
		// carl was booked on the day of his later leave, and still is.
		const day = [berlin('2026-01-16T09:00'), berlin('2026-01-16T17:00')];
		expect(row('p.review')?.recorded[0]?.intervals).toContainEqual(day);
		expect(r.bookings.find((b) => b.task === 'p.review')?.intervals).toContainEqual(day);
	});

	it('plans the new task from the status date on', () => {
		expect(row('p.extra')?.start).toBe(berlin('2026-01-21T09:00'));
	});
});

describe('costs, by hand (syn-31)', () => {
	const { costs, bookings } = result('syn-31-costs-accounts');
	const plan = costs?.scenarios['plan'] as ScenarioCosts;
	const slow = costs?.scenarios['slow'] as ScenarioCosts;

	it('has the accounts of `balance`, the currency and the months in the zone of the plan', () => {
		expect(costs).toMatchObject({ currency: 'CHF', costAccount: 'cost', revenueAccount: 'income' });
		expect(costs?.accounts.map((a) => [a.id, a.parent])).toEqual([
			['cost', null],
			['staff', 'cost'],
			['crew', 'staff'],
			['outside', 'staff'],
			['goods', 'cost'],
			['office', 'cost'],
			['income', null],
			['sales', 'income'],
			['grants', 'income'],
		]);
		// April and May begin in summer time, an hour earlier in UTC.
		expect(costs?.months).toEqual([
			0,
			berlin('2026-02-01T00:00'),
			berlin('2026-03-01T00:00'),
			berlin('2026-04-01T00:00') - 60,
			// The frame ends on 2026-05-01T00:00Z, two hours into May in Berlin.
			berlin('2026-05-01T00:00') - 60,
		]);
	});

	it('adds work and charges on a task', () => {
		// Six days of max at 480 and 90.25 on start.
		expect(plan.tasks['site.prep']?.cost.total).toBe(6 * 480 + 90.25);
		// 13 calendar days at 110 and 500 on end.
		expect(plan.tasks['rent']?.cost).toEqual({ total: 13 * 110 + 500, toDate: 13 * 110 + 500 });
		// 875 a week from Monday 2026-01-26 to Friday 2026-03-06 17:00; 16.5 days of it by `now`.
		expect(plan.tasks['guard']?.cost.total).toBeCloseTo((875 / 7) * (39 + 17 / 24), 8);
		expect(plan.tasks['guard']?.cost.toDate).toBeCloseTo((875 / 7) * 16.5, 8);
		// The group has its own 1200 on top of its subtasks.
		const kids = ['prep', 'hall', 'wiring', 'lamps'].map(
			(k) => plan.tasks[`site.${k}`]?.cost.total ?? 0,
		);
		expect(plan.tasks['site']?.cost.total).toBeCloseTo(1200 + kids.reduce((a, b) => a + b, 0), 8);
		// Two days of max, on a cost and a revenue account at once.
		expect(plan.tasks['show']).toEqual({
			cost: { total: 960, toDate: 0 },
			revenue: { total: 960, toDate: 0 },
		});
	});

	it("counts a person's booked time, whatever the efficiency", () => {
		const days = (person: string, scenario: string) =>
			bookings
				.filter((b) => b.resource === person && b.scenario === scenario)
				.flatMap((b) => b.intervals)
				.reduce((sum, [s, e]) => sum + (e - s) / 480, 0);
		expect(plan.people['eva']?.total).toBeCloseTo(days('eva', 'plan') * 400, 8);
		expect(plan.people['max']?.total).toBeCloseTo(days('max', 'plan') * 480, 8);
		expect(slow.people['max']?.total).toBeCloseTo(days('max', 'slow') * 520.75, 8);
		// ralf has a rate of 0; the tasks of zoe have no account.
		expect(Object.keys(plan.people).sort()).toEqual(['eva', 'max']);
	});

	it('puts shares, credits and a charge at the start of a month where they belong', () => {
		expect(plan.accounts['outside']?.total).toBeCloseTo(
			0.3 * (plan.tasks['guard']?.cost.total ?? 0),
			8,
		);
		// February: 500 for the crane, which ended as the month began, 70 % of the guard, and a credit.
		expect(plan.accounts['goods']?.byMonth[1]).toBeCloseTo(500 + 0.7 * 125 * 28 + 75, 8);
		// zoe, from her own chargeset: five days in February and two in March, at 350.
		expect(plan.accounts['office']?.byMonth).toEqual([0, 5 * 350, 2 * 350, 0, 0]);
		expect(plan.accounts['income']).toMatchObject({ toDate: 9000 + 2500 });
		expect(plan.accounts['income']?.total).toBeCloseTo(9000 + 21000.4 + 960 + 2500, 8);
	});

	it('has an inherited charge on the dates of the scenario it was written for, as native reports do', () => {
		const start = (scenario: string) =>
			result('syn-31-costs-accounts').tasks.find((t) => t.id === 'site.wiring')?.scenarios[scenario]
				?.start;
		expect(start('plan')).toBe(berlin('2026-01-30T12:00'));
		expect(start('slow')).toBe(berlin('2026-02-05T11:00'));
		// So 36 hours at 3.5 are in January in "slow" too, where the task has not begun.
		const work = bookings
			.filter((b) => b.scenario === 'slow' && ['site.prep', 'site.hall'].includes(b.task))
			.flatMap((b) => b.intervals.map(([s, e]) => ({ s, days: (e - s) / 480, who: b.resource })))
			.filter(({ s }) => s < berlin('2026-02-01T00:00'))
			.reduce((sum, { days, who }) => sum + days * (who === 'max' ? 520.75 : 400), 0);
		// The 1500 of "slow" on the group come on top of the 1200 it inherits.
		expect(slow.accounts['crew']?.byMonth[0]).toBeCloseTo(work + 1200 + 1500 + 90.25 + 36 * 3.5, 8);
	});

	it('names the tasks without a cost or revenue account', () => {
		expect(plan.withoutAccount).toEqual(['tidy', 'lent']);
		expect(plan.tasks).not.toHaveProperty('tidy');
	});
});

describe('the rules, on every golden', () => {
	const withCosts = corpus.filter(({ golden }) => golden.result.costs);
	const withJournal = corpus.filter(({ golden }) => golden.result.journal);

	it('has the keys only for plans with notes or a `balance`', () => {
		expect(withJournal.map(({ plan }) => plan.id).sort()).toEqual([
			'syn-29-status-notes',
			'upstream-todolist',
			'upstream-tutorial',
		]);
		expect(withCosts.map(({ plan }) => plan.id).sort()).toEqual([
			'syn-31-costs-accounts',
			'upstream-template',
			'upstream-tutorial',
		]);
	});

	it('sums groups and months', () => {
		const near = (a: number, b: number, what: string) =>
			expect(Math.abs(a - b), what).toBeLessThan(1e-6 * Math.max(1, Math.abs(a)));
		for (const { plan, golden } of withCosts) {
			const { costs, tasks } = golden.result;
			for (const [id, s] of Object.entries(costs?.scenarios ?? {})) {
				for (const [account, a] of Object.entries(s.accounts)) {
					const what = `${plan.id} ${id} ${account}`;
					expect(a.byMonth, what).toHaveLength(costs?.months.length ?? 0);
					near(
						a.byMonth.reduce((x, y) => x + y, 0),
						a.total,
						`${what} months`,
					);
				}
				const total = (t: string, key: keyof Amount) => s.tasks[t]?.cost[key] ?? 0;
				for (const t of tasks) {
					// A group has at least its subtasks: no amount in these plans is negative.
					const kids = tasks.filter((k) => k.parent === t.id);
					for (const key of ['total', 'toDate'] as const) {
						const sum = kids.reduce((x, k) => x + total(k.id, key), 0);
						expect(total(t.id, key), `${plan.id} ${id} ${t.id} ${key}`).toBeGreaterThanOrEqual(
							sum - 1e-6,
						);
					}
				}
			}
		}
	});

	it('names levels and tasks that exist, and no task at the first level', () => {
		for (const { plan, golden } of withJournal) {
			const { journal, tasks } = golden.result;
			const levels = journal?.levels.map((l) => l.id) ?? [];
			for (const e of journal?.entries ?? []) expect(levels, plan.id).toContain(e.alert);
			for (const [task, level] of Object.entries(journal?.alerts ?? {})) {
				expect(
					tasks.some((t) => t.id === task),
					`${plan.id} ${task}`,
				).toBe(true);
				expect(levels.indexOf(level), `${plan.id} ${task}`).toBeGreaterThan(0);
			}
		}
	});
});
