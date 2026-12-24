// SPDX-License-Identifier: GPL-2.0-or-later
// What the sheet asks of freeze-plan.ts: state and days, tasks that are behind and their "Work left", work
// recorded by hand, before and after a freeze. Needs the built engine, as freeze.engine.test.ts does.
import { describe, expect, it, vi } from 'vitest';
import './bookings';
import {
	freezeOutcome,
	freezeState,
	frozenTexts,
	lastFreezeDay,
	planFreeze,
	recordedAt,
	withWorkLeft,
} from './freeze-plan';
import { HAS_ENGINE, must, planOf, run, ZONES, type Plan } from './freeze-testing';
import type { FreezePlan } from './freeze-types';
import type { EditIntent } from './types';

vi.setConfig({ testTimeout: 120_000 });

const HEAD = 'project p "P" 2026-01-05 +3m { now 2026-01-05 trackingscenario plan }\n';
const PEOPLE = 'resource ann "Ann"\nresource bob "Bob"\n';
const FILE = 'plan-bookings.tji';
const DAY = '2026-01-14';
const ENTRY = 'plan.tjp';

async function frozen(tasks: string, day = DAY): Promise<{ p: Plan; plan: FreezePlan }> {
	const p = planOf({ [ENTRY]: HEAD + PEOPLE + tasks });
	const plan = must(planFreeze(p.ask(await run(p.workspace.texts(), ENTRY), day)));
	return { p, plan };
}
const keep = (p: Plan, plan: FreezePlan, intent: EditIntent = plan.intent): void => {
	if (plan.addFile) p.workspace.addFile(plan.path, '');
	must(p.apply(intent));
};

describe('days and state', () => {
	it('the last day is today where the plan is', () => {
		const at = Date.UTC(2026, 0, 20, 23, 30) / 1000;
		expect(lastFreezeDay({ timezone: 'UTC' }, at, ZONES)).toBe('2026-01-20');
		expect(lastFreezeDay({ timezone: 'Europe/Berlin' }, at, ZONES)).toBe('2026-01-21');
		expect(lastFreezeDay({ timezone: 'America/New_York' }, at, ZONES)).toBe('2026-01-20');
	});
});

describe.skipIf(!HAS_ENGINE)('planFreeze with recorded progress and work', () => {
	const TASKS = `task a "A" { effort 5d allocate ann complete 40 }
task b "B" { effort 10d allocate bob complete 20 }
task c "C" { depends !b effort 5d allocate bob }
`;

	it('says what is frozen, before and after, and where', async () => {
		const { p, plan } = await frozen(TASKS);
		const state = () => freezeState(p.workspace.snapshot(), p.index());
		expect(state()).toMatchObject({ path: FILE, exists: false, frozen: false });
		keep(p, plan);
		expect(state()).toEqual({
			path: FILE,
			exists: true,
			frozen: true,
			now: Date.UTC(2026, 0, 14) / 1000,
		});
		expect(recordedAt(p.index(), { resource: 'ann' }).map((r) => r.file)).toEqual([FILE]);
		expect(recordedAt(p.index(), { task: 'a', resource: 'bob' })).toEqual([]);
		must(p.apply({ type: 'unfreeze' }));
		expect(state()).toMatchObject({ exists: true, frozen: false });
	});

	it('lists the tasks that are behind; "Work left" makes them longer in the same edit', async () => {
		const { p, plan } = await frozen(TASKS);
		expect(plan.behind).toEqual([
			// Five days are over: all of it counts as worked, though 40 % is recorded.
			{
				task: 'a',
				complete: 40,
				expected: 100,
				booked: 40,
				effort: '5d',
				left: '3d',
				blocked: null,
			},
			{
				task: 'b',
				complete: 20,
				expected: 70,
				booked: 56,
				effort: '10d',
				left: '8d',
				blocked: null,
			},
		]);
		const before = p.workspace.texts();
		const result = await run(before, ENTRY);
		const intent = must(
			withWorkLeft(
				p.ask(result, DAY),
				plan,
				new Map([
					['a', '3d'],
					['b', '4d'],
				]),
			),
		);
		const texts = must(frozenTexts(p.workspace.snapshot(), p.index(), intent));
		const after = await run(texts, ENTRY);
		const outcome = freezeOutcome(result, after, 'plan', new Set(['a', 'b']));
		expect(outcome.errors).toEqual([]);
		// c waits for b, which has 56 h booked and 4 days left: 11 days in all.
		expect(outcome.moved.map((m) => m.task)).toEqual(['c']);
		expect(texts[ENTRY]).toContain('task a "A" { effort 8d ');
		expect(texts[ENTRY]).toContain('task b "B" { effort 11d ');
		const wrong = withWorkLeft(p.ask(result, DAY), plan, new Map([['a', 'soon']]));
		expect(wrong).toMatchObject({ reason: 'invalid-value', affects: ['a'] });
	});

	it('offers no "Work left" where a later task has begun, or without an effort', async () => {
		const { plan } = await frozen(`task a "A" { effort 3d allocate ann complete 10 }
task b "B" { depends !a effort 10d allocate ann }
task l "L" { length 5d allocate bob complete 0 }
`);
		expect(plan.behind.map((b) => [b.task, b.left, b.blocked])).toEqual([
			['a', '', { why: 'successor', by: ['b'] }],
			['l', '', { why: 'no-effort', by: [] }],
		]);
	});

	it('keeps work recorded by hand where it is written, and out of the file', async () => {
		const hand = 'booking ann 2026-01-06-09:00 +8h, 2026-01-08-09:00 +8h { sloppy 2 }';
		const p = planOf({
			[ENTRY]: `${HEAD.replace('now 2026-01-05', 'now 2026-01-09')}${PEOPLE}task a "A" { effort 12d allocate ann ${hand} }\n`,
		});
		const plan = must(planFreeze(p.ask(await run(p.workspace.texts(), ENTRY), DAY)));
		const before = await run(p.workspace.texts(), ENTRY);
		keep(p, plan);
		const now = p.workspace.texts();
		expect(now[ENTRY]).toContain(hand);
		expect(now[FILE]).not.toMatch(/2026-01-0[68]/);
		const after = await run(now, ENTRY);
		expect(freezeOutcome(before, after, 'plan')).toMatchObject({ errors: [], moved: [] });
		// Again, a week on: the engine then reports the file's work as recorded, and all of it stays.
		const next = must(planFreeze(p.ask(after, '2026-01-20')));
		keep(p, next);
		const last = p.workspace.texts();
		expect(last[FILE]).not.toMatch(/2026-01-0[68]/);
		expect(last[FILE]).toMatch(/2026-01-09[^]*2026-01-19/);
		expect(freezeOutcome(after, await run(last, ENTRY), 'plan')).toMatchObject({
			errors: [],
			moved: [],
		});
	});

	it('refuses a day before recorded work or the status date, and a set effort', async () => {
		const reason = async (task: string, day = DAY, head = HEAD) => {
			const p = planOf({ [ENTRY]: `${head}${PEOPLE}${task}` });
			return planFreeze(p.ask(await run(p.workspace.texts(), ENTRY), day));
		};
		const late = 'task a "A" { effort 9d allocate ann booking ann 2026-01-15-09:00 +8h }\n';
		const head = HEAD.replace('now 2026-01-05', 'now 2026-01-16');
		expect(await reason(late, DAY, head)).toMatchObject({ reason: 'freeze-early' });
		// Not for the status date's sake: the work itself is later than the day.
		const after = 'task a "A" { effort 1d allocate ann booking ann 2026-01-15-09:00 +8h }\n';
		expect(await reason(after)).toMatchObject({ reason: 'freeze-early', affects: ['a'] });
		const plain = 'task a "A" { effort 9d allocate ann }\n';
		expect(await reason(plain, DAY, head)).toMatchObject({ reason: 'freeze-early' });
		// Midnight of the day the status date is in is before it.
		const noon = HEAD.replace('now 2026-01-05', 'now 2026-01-09-11:00');
		expect(await reason(plain, '2026-01-09', noon)).toMatchObject({ reason: 'freeze-early' });
		expect(await reason(plain, '2026-01-10', noon)).toMatchObject({ status: 'ready' });
		const set = 'task a "A" { start 2026-01-05 effort 9d effortdone 1d allocate ann }\n';
		expect(await reason(set)).toMatchObject({ reason: 'freeze-effort-set', affects: ['a'] });
		expect(await reason(plain)).toMatchObject({ status: 'ready' });
	});

	it('refuses a scenario two levels down, whose dates the frozen work would move', async () => {
		const three = 'scenario plan "P" { scenario b "B" { scenario c "C" } }';
		const plan = async (scenarios: string) => {
			const head = HEAD.replace('now', `${scenarios} now`);
			const p = planOf({ [ENTRY]: `${head}${PEOPLE}task a "A" { effort 9d allocate ann }\n` });
			return planFreeze(p.ask(await run(p.workspace.texts(), ENTRY), DAY));
		};
		expect(await plan(three)).toMatchObject({ reason: 'freeze-scenarios', affects: ['b', 'c'] });
		expect(await plan('scenario plan "P" { scenario b "B" }')).toMatchObject({ status: 'ready' });
	});

	it('is refused once the text has changed since the schedule it was made from', async () => {
		const edits: EditIntent[] = [
			{ type: 'deleteTask', task: 'c' },
			{ type: 'renameTask', task: 'c', name: 'C', id: 'cc' },
			{ type: 'deleteResource', resource: 'ann' },
			{ type: 'setAttr', task: 'a', attr: 'effort', value: '1d' },
		];
		for (const edit of edits) {
			const { p, plan } = await frozen(
				'task a "A" { effort 5d allocate ann, bob }\ntask c "C" { effort 5d allocate bob }\n',
			);
			must(p.apply(edit));
			// Adding the empty file is no change of the text.
			p.workspace.addFile(plan.path, '');
			expect(p.apply(plan.intent), edit.type).toMatchObject({ reason: 'target-changed' });
		}
	});

	it('recording work on a frozen day replaces what was frozen for that person that day', async () => {
		const { p, plan } = await frozen(TASKS);
		keep(p, plan);
		must(
			p.apply({
				type: 'batch',
				intents: [
					{
						type: 'clearBookings',
						of: { task: null, resource: 'ann' },
						scenario: 'plan',
						start: '2026-01-07',
						end: '2026-01-08',
					},
					{
						type: 'addBooking',
						task: 'b',
						resource: 'ann',
						start: '2026-01-07-09:00',
						end: '2026-01-07-13:00',
						scenario: null,
					},
				],
			}),
		);
		const now = p.workspace.texts();
		expect(now[FILE]).toMatch(/booking a 2026-01-05.*\n +2026-01-06.*\n +2026-01-08/);
		expect(now[FILE]?.split('supplement resource bob')[0]).not.toContain('2026-01-07');
		const after = await run(now, ENTRY);
		expect(after.ok).toBe(true);
		const day = (n: number): number => (n - 5) * 1440;
		const on = after.bookings
			.filter((b) => b.resource === 'ann')
			.flatMap((b) => b.intervals.map(([s, e]) => [b.task, s, e] as const))
			.filter(([, s]) => s >= day(7) && s < day(8));
		expect(on).toEqual([['b', day(7) + 540, day(7) + 780]]);
	});
});
