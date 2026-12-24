// SPDX-License-Identifier: GPL-2.0-or-later
// A reply about days that are frozen (T48, phase-5.md release 10 #7), on the engine. Needs the built engine
// (npm run build:engine); skipped without it, except with TJP_EDIT_ENGINE=1.
import { describe, expect, it, vi } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import { finishScenario } from '../schedule/finish';
import { workingTimeOf } from '../schedule/working-time';
import { planFreeze } from '../tjp/edit/freeze-plan';
import { HAS_ENGINE, must, planOf, run, ZONES, type Plan } from '../tjp/edit/freeze-testing';
import { refOf } from './bytes';
import { intentsOf, offerKey, reviewReply, type Review, type ReviewSource } from './review';
import type { Answer, Reply } from './types';

vi.setConfig({ testTimeout: 120_000 });

// 2026-03-02 is a Monday. Ana does the walls and then paints; Ben does the garden.
const PLAN = `project p "Plan" 2026-03-02 +3m {
  timezone "UTC"
  now 2026-03-02
}
resource ana "Ana"
resource ben "Ben"
task walls "Walls" { effort 3d allocate ana }
task paint "Paint" { effort 4d allocate ana depends walls }
task garden "Garden" { effort 10d allocate ben }
task fence "Fence" { effort 2d allocate ana start 2026-03-16 }
`;
const day = (iso: string): number => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
const WORDS = { 'on-track': 'A', 'at-risk': 'B', 'need-help': 'C', backwards: 'D' };
const answer = (id: string, a: Partial<Answer>): Answer => ({
	ref: refOf(id),
	was: null,
	complete: null,
	left: null,
	end: null,
	status: 'on-track',
	note: '',
	days: [],
	...a,
});

describe.skipIf(!HAS_ENGINE)('a reply about frozen days', () => {
	async function frozen(text = PLAN): Promise<{ p: Plan; s: ReviewSource }> {
		const p = planOf({ 'plan.tjp': text });
		const before = await run(p.workspace.texts(), 'plan.tjp');
		const plan = must(planFreeze(p.ask(before, '2026-03-09')));
		p.workspace.addFile(plan.path, '');
		must(p.apply(plan.intent));
		return { p, s: source(p, await clean(p)) };
	}
	async function clean(p: Plan): Promise<ScheduleResult> {
		const r = await run(p.workspace.texts(), 'plan.tjp');
		expect(r.messages.filter((m) => m.level === 'error')).toEqual([]);
		return r;
	}
	function source(p: Plan, result: ScheduleResult): ReviewSource {
		const project = result.project;
		const scenario = finishScenario(result);
		if (!project || scenario === null) throw new Error('no schedule');
		return {
			result,
			scenario,
			writes: null,
			index: p.index(),
			snap: p.workspace.snapshot(),
			zones: ZONES,
			cal: { startEpoch: Date.parse(project.start) / 1000, env: { zone: 'UTC', zones: ZONES } },
			wt: workingTimeOf(project, ZONES),
		};
	}
	const review = async (s: ReviewSource, ...answers: Answer[]): Promise<Review> => {
		const reply: Reply = {
			round: 7,
			person: refOf('ana'),
			at: day('2026-03-09') * 1440 + 540,
			note: '',
			answers,
		};
		const tasks = ['walls', 'paint', 'garden', 'fence'].map((t) => [t, t] as const);
		const people = [{ id: 'ana', name: 'Ana', tasks, taken: null }];
		const r = await reviewReply(s, reply, [{ round: 7, day: day('2026-03-09'), people }], WORDS);
		return r as Review;
	};
	const booked = (r: ScheduleResult, id: string): string[] =>
		r.bookings
			.filter((b) => b.task === id && b.resource === 'ana')
			.flatMap((b) => b.intervals)
			.map(([m]) => new Date(Date.parse('2026-03-02') + m * 60_000).toISOString().slice(5, 10))
			.filter((d, i, all) => all.indexOf(d) === i);

	it('says nothing of days the freeze has for the same task', async () => {
		const { s } = await frozen();
		const r = await review(s, answer('walls', { days: [[day('2026-03-02'), day('2026-03-04')]] }));
		expect(r.tasks[0]?.offers).toEqual([]);
	});

	it('takes the place of another task’s frozen work, once ticked, and counts each day once', async () => {
		const { p, s } = await frozen();
		// Frozen: walls Mar 2-4, paint Mar 5-6. She says she still did the walls on the 5th.
		const r = await review(
			s,
			answer('walls', {
				days: [[day('2026-03-02'), day('2026-03-05')]],
				left: { amount: 1, unit: 'd' },
			}),
		);
		const [t] = r.tasks;
		const days = t?.offers.find((o) => o.kind === 'days');
		expect(days).toMatchObject({ to: 'Mar 5', ticked: false, refused: null });
		expect(days?.note).toBe('Replaces frozen work on Paint.');
		// Three days are recorded, one more in the same edit, and one is left.
		const size = t?.offers.find((o) => o.kind === 'size');
		expect(size).toMatchObject({ to: '4d', withDays: { to: '5d' } });
		if (!t || !days) throw new Error('no offer');
		must(p.apply({ type: 'batch', intents: intentsOf(r, new Set([offerKey(t, days)])).intents }));
		const texts = p.workspace.texts();
		expect(texts['plan.tjp']).toContain('booking ana 2026-03-05 - 2026-03-06');
		expect(texts['plan-bookings.tji']).not.toContain('paint 2026-03-05');
		const after = await clean(p);
		expect(booked(after, 'walls')).toEqual(['03-02', '03-03', '03-04', '03-05']);
		// Paint keeps the 6th, and does the rest from the status date on.
		expect(booked(after, 'paint')).toEqual(['03-06', '03-09', '03-10', '03-11']);
	});

	it('records a task that was not frozen on a day another one had', async () => {
		const { p, s } = await frozen();
		const r = await review(s, answer('garden', { days: [[day('2026-03-06'), day('2026-03-08')]] }));
		const [t] = r.tasks;
		const days = t?.offers.find((o) => o.kind === 'days');
		expect(days).toMatchObject({ refused: null, ticked: false });
		if (!t || !days) throw new Error('no offer');
		must(p.apply({ type: 'batch', intents: intentsOf(r, new Set([offerKey(t, days)])).intents }));
		const after = await clean(p);
		expect(booked(after, 'garden')).toEqual(['03-06']);
		expect(booked(after, 'paint')).toEqual(['03-05', '03-09', '03-10', '03-11']);
	});

	it('counts a day that was shared once, when it is recorded whole', async () => {
		// The fence takes the morning of the 4th, and the walls go on in the afternoon.
		const { p, s } = await frozen(
			PLAN.replace('effort 3d', 'effort 6d')
				.replace('task paint "Paint" { effort 4d allocate ana depends walls }\n', '')
				.replace(
					'effort 2d allocate ana start 2026-03-16',
					'effort 4h priority 900 allocate ana start 2026-03-04',
				),
		);
		const r = await review(
			s,
			answer('walls', {
				days: [[day('2026-03-04'), day('2026-03-04')]],
				left: { amount: 2, unit: 'd' },
			}),
		);
		const [t] = r.tasks;
		const size = t?.offers.find((o) => o.kind === 'size');
		// 4.5 days are frozen; with all of the 4th it is five, and two are left.
		expect(size).toMatchObject({ to: '6.5d', withDays: { to: '7d' } });
		if (!t) throw new Error('no offer');
		const all = new Set(t.offers.map((o) => offerKey(t, o)));
		must(p.apply({ type: 'batch', intents: intentsOf(r, all).intents }));
		const after = await clean(p);
		expect(booked(after, 'walls').slice(2)).toEqual([
			'03-04',
			'03-05',
			'03-06',
			'03-09',
			'03-10',
			'03-11',
		]);
		// The fence is still to do, and goes first: the walls have half of the 9th, the 10th, half of the 11th.
		expect(booked(after, 'fence')).toEqual(['03-09']);
	});

	it('offers nothing that would stop the plan, and says why', async () => {
		// Paint had begun when the walls were done: neither can the walls go on, nor paint’s day go.
		const { p, s } = await frozen(
			PLAN.replace('start 2026-03-16', 'depends paint').replace('effort 4d', 'effort 1d'),
		);
		const r = await review(
			s,
			answer('walls', {
				days: [[day('2026-03-02'), day('2026-03-05')]],
				left: { amount: 1, unit: 'd' },
			}),
		);
		const [t] = r.tasks;
		expect(t?.offers.map((o) => [o.kind, o.ticked, o.refused])).toEqual([
			['days', false, 'These days are frozen for Paint, and work after it has begun: Fence.'],
			['size', false, 'Work after it has begun: Paint, Fence.'],
		]);
		// It would have: the same days, recorded without the check.
		must(
			p.apply({
				type: 'batch',
				intents: [
					{
						type: 'clearBookings',
						of: { task: null, resource: 'ana' },
						scenario: null,
						start: '2026-03-05',
						end: '2026-03-06',
					},
					{
						type: 'addBooking',
						task: 'walls',
						resource: 'ana',
						scenario: null,
						start: '2026-03-05',
						end: '2026-03-06',
					},
				],
			}),
		);
		const after = await run(p.workspace.texts(), 'plan.tjp');
		expect(after.messages.filter((m) => m.level === 'error').length).toBeGreaterThan(0);
	});
});
