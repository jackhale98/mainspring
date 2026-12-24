// SPDX-License-Identifier: GPL-2.0-or-later
// The freeze against the wasm engine and against native texts (ADR-0029, phase-5.md release 10).
// Needs the built engine (npm run build:engine); skipped without it unless TJP_EDIT_ENGINE=1.
import { describe, expect, it, vi } from 'vitest';
import { freezeOutcome, frozenTexts, planFreeze } from './freeze-plan';
import { wayOut } from './freeze-out';
import { HAS_ENGINE, must, NOW, planOf, read, run } from './freeze-testing';
import type { FreezePlan } from './freeze-types';

vi.setConfig({ testTimeout: 120_000 });

/** Plan, first and second date, with the texts native wrote for them. */
const NATIVE = [
	['day', '2026-01-21', '2026-02-02'],
	['lunch', '2026-01-16-11:00', '2026-01-19'],
	['prefix', '2026-01-14', '2026-01-16'],
	// Read in UTC by the command, so said here with the offset.
	['zone', '2026-04-03-00:00-+0000', '2026-04-06-00:00-+0000'],
	['quarter', '2026-01-08-00:00-+0000', '2026-01-09-05:00-+0000'],
	['fivemin', '2026-01-07', '2026-01-08'],
	['scenario', '2026-01-15', '2026-01-19'],
] as const;

const filesOf = (name: string): Record<string, string> => ({
	[`${name}.tjp`]: read(`${name}.tjp`),
	...(name === 'prefix'
		? {
				'prefix-tasks.tji': read('prefix-tasks.tji'),
				'prefix-people.tji': read('prefix-people.tji'),
			}
		: {}),
});

describe.skipIf(!HAS_ENGINE)('freeze on the engine', () => {
	it.each(NATIVE)('%s: the bookings native writes, twice', async (name, first, second) => {
		const entry = `${name}.tjp`;
		const p = planOf(filesOf(name), entry);
		let before = await run(p.workspace.texts(), entry);
		for (const [day, file] of [
			[first, `${name}-bookings.tji`],
			[second, `${name}-second-bookings.tji`],
		] as const) {
			const plan: FreezePlan = must(planFreeze(p.ask(before, day)));
			const snap = p.workspace.snapshot();
			const texts = must(frozenTexts(snap, p.index(), plan.intent));
			expect(texts[plan.path]).toBe(read(file));
			const after = await run(texts, entry);
			expect(freezeOutcome(before, after, plan.scenario)).toMatchObject({
				errors: [],
				moved: [],
			});
			if (plan.addFile) expect(p.workspace.addFile(plan.path, '')).toBe('added');
			must(p.apply(plan.intent));
			expect(p.workspace.texts()).toEqual(texts);
			expect(p.apply({ ...plan.intent, basedOn: NOW })).toMatchObject({
				status: 'noop',
				reason: 'already-set',
			});
			before = after;
		}
	});

	/** Freezes one of tests/fixtures/freeze/cases, or a text, and says what the trial finds. */
	async function frozen(text: string, day: string, entry = 'plan.tjp') {
		const p = planOf({ [entry]: text }, entry);
		const before = await run(p.workspace.texts(), entry);
		const plan = must(planFreeze(p.ask(before, day)));
		const texts = must(frozenTexts(p.workspace.snapshot(), p.index(), plan.intent));
		const after = await run(texts, entry);
		if (plan.addFile) p.workspace.addFile(plan.path, '');
		must(p.apply(plan.intent));
		return { p, before, plan, texts, after, outcome: freezeOutcome(before, after, plan.scenario) };
	}
	const still = { errors: [], moved: [] };

	it('float: writes people in the order that adds up, as native then takes it', async () => {
		const { texts, plan, outcome } = await frozen(
			read('cases/float.tjp'),
			'2026-01-08',
			'float.tjp',
		);
		expect(texts[plan.path]).toBe(read('cases/float-swapped-bookings.tji'));
		expect(outcome).toMatchObject({ ...still, warnings: 1 });
		expect(plan.warnings).toEqual([]);
	});

	it('float: counts what is recorded by hand before the file when it adds up', async () => {
		const text = read('cases/float.tjp').replace(
			'effort 3d allocate ann, bob',
			'effort 2d allocate ann, bob booking bob 2026-01-05-09:00 +1h { overtime 2 }',
		);
		const { outcome } = await frozen(
			text.replace('now 2026-01-05', 'now 2026-01-06'),
			'2026-01-16',
		);
		expect(outcome).toMatchObject(still);
	});

	const LUNCH = `project p "P" 2026-01-05 +3m {
  timezone "UTC"
  timingresolution 10min
  workinghours mon - fri 9:00 - 12:00, 12:50 - 17:10
}
resource ann "Ann"
task a "A" { effort 9d allocate ann }
`;
	it('writes lengths TaskJuggler can read; one native wrote too short stops the plan until it goes', async () => {
		const { p, plan, texts, outcome } = await frozen(LUNCH, '2026-01-14');
		expect(outcome).toMatchObject(still);
		expect(texts[plan.path]).toContain('+ 4.333333333333334h');
		const native = (texts[plan.path] ?? '').replaceAll('333334h', '333333h');
		const q = planOf({ ...p.workspace.texts(), [plan.path]: native });
		const stopped = await run(q.workspace.texts(), 'plan.tjp');
		expect(stopped.messages.map((m) => m.id)).toContain('iv_duration_not_aligned');
		expect(planFreeze(q.ask(stopped, '2026-01-14'))).toMatchObject({ reason: 'needs-schedule' });
		must(q.apply({ type: 'unfreeze' }));
		const free = await run(q.workspace.texts(), 'plan.tjp');
		expect(planFreeze(q.ask(free, '2026-01-14'))).toMatchObject({ status: 'ready' });
	});

	it('takes a time zone off the full hour, with no status date yet', async () => {
		const text = LUNCH.replace('"UTC"', '"Asia/Kolkata"').replace('10min', '30min');
		const { texts, outcome } = await frozen(text.replace(/  workinghours.*\n/, ''), '2026-01-14');
		expect(texts['plan.tjp']).toContain('timingresolution 30min\n  now 2026-01-14\n');
		expect(outcome).toMatchObject(still);
	});

	it('len: a start for a length whose person came later, without which native stops', async () => {
		const { texts, plan, outcome } = await frozen(read('cases/len.tjp'), '2026-01-19', 'len.tjp');
		expect(texts[plan.path]).toBe(
			`${read('cases/len-bookings.tji')}supplement task len {\n  start 2026-01-06-17:00-+0000\n}\n`,
		);
		expect(outcome).toMatchObject(still);
	});

	/** Freezes a frozen plan a second time. */
	async function again({ p, after }: Awaited<ReturnType<typeof frozen>>, day: string) {
		const plan = must(planFreeze(p.ask(after, day)));
		must(p.apply(plan.intent));
		const texts = p.workspace.texts();
		const last = await run(texts, 'plan.tjp');
		return { texts, outcome: freezeOutcome(after, last, plan.scenario) };
	}

	it('len, twice: the start is written again, also after the task’s dates were edited', async () => {
		const got = await frozen(read('cases/len.tjp'), '2026-01-19');
		const start = 'supplement task len {\n  start 2026-01-06-17:00-+0000\n}\n';
		must(got.p.apply({ type: 'setAttr', task: 'len', attr: 'start', value: '2026-01-06-17:00' }));
		expect(got.p.workspace.texts()['plan-bookings.tji']).not.toContain(start);
		const { texts, outcome } = await again(got, '2026-01-20');
		expect(texts['plan-bookings.tji']).toContain(start);
		expect(outcome).toMatchObject(still);
	});

	const HELD = (size: string): string => `project l "L" 2026-01-05 +3m { now 2026-01-05 }
resource ann "Ann" { leaves annual 2026-01-07 - 2026-01-09 }
resource bob "Bob"
task a "A" { effort 2d allocate ann }
task x "X" { depends !a ${size} allocate ann }
task next "Next" { depends !x effort 3d allocate bob }
`;
	const LINES = (end: string): string =>
		`supplement task x {\n  end ${end}-+0000\n  start 2026-01-06-17:00-+0000\n  scheduled\n}\n`;
	// Native stops at its own text for these: "next must start after end of x" (scratch run of T46).
	it.each([
		['a duration', 'duration 1d', '2026-01-07-17:00'],
		['a length', 'length 1d', '2026-01-07-17:00'],
	])(
		'%s that is over and nobody worked on: held by its end, twice, with a way out',
		async (_, size, end) => {
			const got = await frozen(HELD(size), '2026-01-09');
			expect(got.texts['plan-bookings.tji']).toContain(LINES(end));
			expect(got.outcome).toMatchObject(still);
			const { texts, outcome } = await again(got, '2026-01-12');
			expect(texts['plan-bookings.tji']).toContain(LINES(end));
			expect(outcome).toMatchObject(still);
			// Its own work out: the dates go. What came after it is then in the way, and goes too.
			const { p } = got;
			must(
				p.apply({
					type: 'clearBookings',
					of: { task: 'x', resource: null },
					scenario: null,
					start: null,
					end: null,
				}),
			);
			expect(p.workspace.texts()['plan-bookings.tji']).not.toContain('task x');
			const error = (await run(p.workspace.texts(), 'plan.tjp')).messages.find(
				(m) => m.level === 'error',
			);
			const out = error && wayOut(p.workspace.snapshot(), p.index(), error);
			expect(out?.tasks).toEqual(['next']);
			if (out) must(p.apply(out.intent));
			expect((await run(p.workspace.texts(), 'plan.tjp')).ok).toBe(true);
		},
	);

	it('a length nobody worked on that ends just at the date is held too', async () => {
		const { outcome, texts } = await frozen(HELD('length 1d'), '2026-01-07-17:00');
		expect(texts['plan-bookings.tji']).toContain(LINES('2026-01-07-17:00'));
		expect(outcome).toMatchObject(still);
	});

	it('writes no start for a task that has one, so that it stays the user’s to change', async () => {
		const text = HELD('length 9d')
			.replace('effort 2d', 'priority 900 effort 1d')
			.replace('depends !a length', 'start 2026-01-05 length');
		const { plan, outcome } = await frozen(text, '2026-01-12');
		const first = Math.min(
			...plan.intent.work.flatMap((w) => w.items.flatMap((i) => (i.task === 'x' ? [i.start] : []))),
		);
		expect(first).toBe(Date.UTC(2026, 0, 6, 9) / 1000);
		expect(plan.intent.starts).toEqual([]);
		expect(outcome).toMatchObject(still);
	});

	it('a duration that ends just at the date is held by its end', async () => {
		const text = HELD('duration 5d')
			.replace(/^task a.*\n/m, '')
			.replace('depends !a ', '')
			.replace(/ \{ leaves.*\}/, '');
		const { outcome, texts } = await frozen(text, '2026-01-10');
		expect(texts['plan-bookings.tji']).toContain('end 2026-01-10-00:00-+0000');
		expect(outcome).toMatchObject(still);
	});

	// ADR-0029, what a freeze cannot hold; checked with native, which moves them by the same hours.
	it.each([
		['a duration still running counts on from the date', 'duration 7d', '2026-01-10', ['x']],
		['a duration nobody has worked on yet', 'duration 7d', '2026-01-08', ['x', 'next']],
		['a length nobody has worked on yet', 'length 5d', '2026-01-08', ['x', 'next']],
	])('%s: the trial names it, and what it pushes', async (_, size, day, moved) => {
		const { outcome } = await frozen(HELD(size), day);
		expect(outcome.errors).toEqual([]);
		expect(outcome.moved.map((m) => m.task)).toEqual(moved);
		for (const m of outcome.moved) expect(m.to.end).toBeGreaterThan(m.from.end ?? Infinity);
	});

	it('refuses what native stops at, and warns of a persistent choice', async () => {
		const reason = async (name: string, day: string) => {
			const p = planOf({ 'plan.tjp': read(`cases/${name}.tjp`) });
			return planFreeze(p.ask(await run(p.workspace.texts(), 'plan.tjp'), day));
		};
		expect(await reason('alap', '2026-01-17')).toMatchObject({
			reason: 'freeze-alap',
			affects: ['a'],
		});
		expect(await reason('scen', '2026-01-10')).toMatchObject({
			reason: 'freeze-scenarios',
			affects: ['alt'],
		});
		const { plan, outcome } = await frozen(read('cases/persist.tjp'), '2026-01-10');
		expect(plan.warnings).toEqual([{ kind: 'persistent', task: 'pick' }]);
		expect(outcome).toMatchObject(still);
	});

	it('way: clears the task in the way and all later begun work, and the plan schedules', async () => {
		const p = planOf(
			{
				'way-grown.tjp': read('cases/way-grown.tjp'),
				'way-bookings.tji': read('cases/way-bookings.tji'),
			},
			'way-grown.tjp',
		);
		const stopped = await run(p.workspace.texts(), 'way-grown.tjp');
		const error = stopped.messages.find((m) => m.level === 'error');
		if (!error) throw new Error('no error');
		const out = wayOut(p.workspace.snapshot(), p.index(), error);
		expect(out?.tasks).toEqual(['b', 'c']);
		if (out) must(p.apply(out.intent));
		expect(p.workspace.texts()['way-bookings.tji']).toBe(read('cases/way-cleared-bookings.tji'));
		expect((await run(p.workspace.texts(), 'way-grown.tjp')).ok).toBe(true);
	});
});
