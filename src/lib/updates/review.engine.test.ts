// SPDX-License-Identifier: GPL-2.0-or-later
// What a reply changes (review.ts), checked with TaskJuggler itself (the wasm engine, in Node) on a plan
// of three files, one of them read twice. Needs the built engine (npm run build:engine); skipped without
// it, except with TJP_EDIT_ENGINE=1.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import type { NodeEngine } from '../../engine/runtime';
import { createTimeZoneHost } from '../../engine/timezone';
import { bootNodeEngine } from '../../../engine/golden/run-wasm.mjs';
import { ROOT } from '../../../tests/grammar/corpus';
import { fixtureFrom } from '../gantt/intents-testing';
import { finishScenario, showing } from '../schedule/finish';
import { workingTimeOf } from '../schedule/working-time';
import { applyIntent } from '../tjp/edit/apply';
import { statusNotes } from '../tjp/edit/status-read';
import { refOf } from './bytes';
import {
	intentsOf,
	offerKey,
	reviewReply,
	type Offer,
	type Review,
	type ReviewSource,
} from './review';
import type { Round } from './round';
import type { Answer, Reply, Status } from './types';

const ENGINE = path.join(ROOT, 'public/engine/manifest.json');
const REQUIRED = process.env['TJP_EDIT_ENGINE'] === '1';

// 2026-03-02 is a Monday; the status date is the Monday after.
const PLAN = {
	'plan.tjp': `project p "Plan" 2026-03-02 +3m {
  timezone "UTC"
  now 2026-03-09
}
resource ana "Ana" {}
resource ben "Ben" {}
include "a.tji"
task one "One"
task two "Two"
include "twice.tji" { taskprefix one }
include "twice.tji" { taskprefix two }
`,
	'a.tji': `task build "Build" {
  task walls "Walls" {
    effort 10d
    allocate ana
  }
  task roof "Roof" {
    effort 5d
    allocate ana
    depends !walls
    note "Ask for tiles."
  }
  task dry "Drying" {
    length 6d
  }
  task paint "Paint" {
    effort 3d
    allocate ana
  }
}
`,
	'twice.tji': `task check "Check" {
  effort 1d
  allocate ben
}
`,
};
const day = (iso: string): number => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
const WORDS = {
	'on-track': 'On track',
	'at-risk': 'At risk',
	'need-help': 'Need help',
	backwards: 'B',
};

const answer = (id: string, a: Partial<Answer> = {}): Answer => ({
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
const reply = (answers: readonly Answer[], o: Partial<Reply> = {}): Reply => ({
	round: 7,
	person: refOf('ana'),
	at: day('2026-03-09') * 1440 + 9 * 60,
	note: '',
	answers,
	...o,
});
const ALL = ['build.walls', 'build.roof', 'build.dry', 'build.paint', 'one.check'] as const;
const round = (o: Partial<Round['people'][number]> = {}, n = 7): Round => ({
	round: n,
	day: day('2026-03-09'),
	people: [{ id: 'ana', name: 'Ana', tasks: ALL.map((t) => [t, t]), taken: null, ...o }],
});

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('a reply', () => {
	let engine: NodeEngine;
	let revision = 0;
	let base: ReviewSource;
	const run = (files: Record<string, string>): ScheduleResult =>
		engine.schedule({ files, entry: 'plan.tjp', revision: ++revision, options: {} });
	function source(files: Record<string, string>, shown: string | null = null): ReviewSource {
		const all = run(files);
		const result = shown === null ? all : showing(all, shown);
		expect(result.messages.filter((m) => m.level === 'error')).toEqual([]);
		const p = result.project;
		const scenario = shown ?? finishScenario(result);
		if (!p || scenario === null) throw new Error('no schedule');
		const zones = createTimeZoneHost();
		const cal = { startEpoch: Date.parse(p.start) / 1000, env: { zone: p.timezone, zones } };
		const { index, snap } = fixtureFrom(files, 'plan.tjp', result);
		return {
			result,
			scenario,
			writes: shown,
			index,
			snap,
			zones,
			cal,
			wt: workingTimeOf(p, zones),
		};
	}
	beforeAll(async () => {
		engine = (await bootNodeEngine({ log: () => {} })) as NodeEngine;
		base = source(PLAN);
	}, 120_000);

	const review = async (r: Reply, rounds: readonly Round[] = [round()], s = base) =>
		(await reviewReply(s, r, rounds, WORDS)) as Review;
	const offers = (r: Review): readonly Offer[] => r.tasks.flatMap((t) => t.offers);
	const all = (r: Review): ReadonlySet<string> =>
		new Set(r.tasks.flatMap((t) => t.offers.map((o) => offerKey(t, o))));
	const ticks = (r: Review): ReadonlySet<string> =>
		new Set(r.tasks.flatMap((t) => t.offers.filter((o) => o.ticked).map((o) => offerKey(t, o))));
	function take(r: Review, ticked: ReadonlySet<string>, s = base): Record<string, string> {
		const { intents, shared } = intentsOf(r, ticked);
		const e = applyIntent(s.snap, s.index, { type: 'batch', intents }, { confirmShared: shared });
		if (e.status !== 'edit') throw new Error(JSON.stringify(e));
		return Object.fromEntries(
			[...s.snap.files].map(([p, f]) => [
				p,
				(e.edit.changes[p]?.apply(f.text) ?? f.text).toString(),
			]),
		);
	}
	const task = (r: ScheduleResult, id: string) => {
		const s = r.tasks.find((t) => t.id === id)?.scenarios['plan'];
		const at = (m: number | null | undefined): string =>
			new Date(Date.parse(r.project?.start ?? '') + (m ?? 0) * 60_000).toISOString().slice(0, 16);
		return { complete: s?.complete, start: at(s?.start), end: at(s?.end) };
	};

	it('records progress and the status, and offers the size without a tick', async () => {
		const r = await review(
			reply([
				answer('build.walls', {
					complete: 40,
					left: { amount: 8, unit: 'd' },
					status: 'at-risk',
					note: 'Rain [again] <b>',
				}),
			]),
		);
		expect(r.person?.name).toBe('Ana');
		expect(offers(r).map((o) => [o.kind, o.from, o.to, o.ticked])).toEqual([
			['progress', null, '40%', true],
			// Five days are planned by the status date, and eight are left.
			['size', '10d', '13d', false],
			['status', null, 'At risk', true],
		]);
		const some = source(take(r, ticks(r)));
		expect(task(some.result, 'build.walls')).toEqual({
			...task(base.result, 'build.walls'),
			complete: 40,
		});
		expect(some.snap.files.get('a.tji')?.text.toString()).toContain(
			'    journalentry 2026-03-09-09:00 "Rain [again] <b>" { author ana alert yellow }\n',
		);
		const full = source(take(r, all(r)));
		// Eight working days from the status date.
		expect(task(full.result, 'build.walls').end).toBe('2026-03-18T17:00');
	});

	it('counts the work left from the day of the reply when the task is past its end', async () => {
		const late = {
			...PLAN,
			'plan.tjp': PLAN['plan.tjp'].replace('now 2026-03-09', 'now 2026-03-23'),
		};
		const s = source(late);
		const r = await review(
			reply([answer('build.walls', { complete: 80, left: { amount: 3, unit: 'd' } })], {
				at: day('2026-03-23') * 1440,
			}),
			[round()],
			s,
		);
		const after = source(take(r, all(r), s));
		expect(task(after.result, 'build.walls').end).toBe('2026-03-25T17:00');
	});

	it('records the days, and the size counts them once they are ticked', async () => {
		const days = [[day('2026-03-02'), day('2026-03-03')]] as const;
		const r = await review(
			reply([
				answer('build.walls', { complete: 20, days, left: { amount: 10, unit: 'd' } }),
				answer('build.paint', { complete: 20, days }),
			]),
		);
		const [walls, paint] = r.tasks;
		const booked = walls?.offers.find((o) => o.kind === 'days');
		const size = walls?.offers.find((o) => o.kind === 'size');
		expect(booked).toMatchObject({ to: 'Mar 2 – Mar 3', ticked: true, refused: null });
		expect(size).toMatchObject({ to: '15d', withDays: { to: '12d' } });
		// The same days for a second task: there, and not ticked.
		expect(paint?.offers.find((o) => o.kind === 'days')).toMatchObject({ ticked: false });
		const ticked = new Set([...ticks(r), `${walls?.ref}:size`]);
		const after = source(take(r, ticked));
		// Two days recorded, and ten more from the status date.
		expect(task(after.result, 'build.walls').end).toBe('2026-03-20T17:00');

		// The second reply has a day more: only that one is recorded.
		const again = await review(
			reply([
				answer('build.walls', {
					complete: 30,
					days: [[day('2026-03-02'), day('2026-03-04')]],
				}),
			]),
			[round({ taken: 5, tasks: [['build.walls', 'Walls', 20]] })],
			after,
		);
		expect(again.standing).toBe('new');
		expect(again.tasks[0]?.changedSince).toBe(false);
		expect(offers(again).map((o) => [o.kind, o.from, o.to, o.ticked])).toEqual([
			['progress', '20%', '30%', true],
			['days', null, 'Mar 4', true],
		]);
		expect(offers(again)[1]?.note).toContain('recorded already');
		source(take(again, ticks(again), after));
	});

	it('counts recorded days as the hours worked in them, without the nights and the weekend', async () => {
		// As the app records them: Thursday to Monday morning, in one line over the nights.
		const s = withTasks(
			`task walls "Walls" { effort 10d allocate ana booking ana 2026-03-05 - 2026-03-09 { sloppy 2 } }`,
		);
		expect(sizeOf(await review(walls(left(8)), [round()], s))).toBeUndefined();
		const more = await review(walls(left(10)), [round()], s);
		expect(sizeOf(more)?.to).toBe('12d');
		expect(task(source(take(more, all(more), s)).result, 'build.walls').end).toBe(
			'2026-03-20T17:00',
		);
	});

	it('moves the end of a task sized by time, and leaves its own note alone', async () => {
		const r = await review(
			reply([
				answer('build.dry', { complete: 50, end: day('2026-03-11') }),
				answer('build.roof', { note: "It's '''late''' \"now\"" }),
			]),
		);
		expect(offers(r).map((o) => [o.kind, o.attr, o.from, o.to])).toEqual([
			['progress', undefined, null, '50%'],
			['size', 'length', '6d', '8d'],
			['status', undefined, null, 'On track'],
		]);
		const files = take(r, all(r));
		expect(files['a.tji']).toContain('note "Ask for tiles."');
		expect(statusOf(source(files), 'build.roof')).toEqual([
			['2026-03-09-09:00', "It's '''late''' \"now\"", 'green', 'ana', null],
		]);
		expect(task(source(files).result, 'build.dry').end).toBe('2026-03-11T17:00');
		// The same reply again has nothing left to say.
		expect(offers(await review(r.reply, [round()], source(files)))).toEqual([]);
	});

	const statusOf = (s: ReviewSource, id: string) =>
		statusNotes(s.snap, s.index, id).map((n) => [n.date, n.headline, n.alert, n.author, n.details]);

	/** The plan with other tasks in `a.tji`, and more in its header. */
	const withTasks = (tasks: string, more = '', header = ''): ReviewSource =>
		source({
			...PLAN,
			'plan.tjp': PLAN['plan.tjp']
				.replace('  now 2026-03-09\n', `  now 2026-03-09\n${header}`)
				.replace('resource ana "Ana" {}', `resource ana "Ana" {${more}}`),
			'a.tji': `task build "Build" {\n${tasks}\n}\n`,
		});
	const walls = (a: Partial<Answer>, o: Partial<Reply> = {}) =>
		reply([answer('build.walls', a)], o);
	const left = (amount: number, unit: 'd' | 'y' = 'd') => ({ left: { amount, unit } }) as const;
	const sizeOf = (r: Review) => offers(r).find((o) => o.kind === 'size');

	it('counts what was booked, not the days that passed', async () => {
		const effort = (e: string) => `task walls "Walls" { effort ${e} allocate ana }`;
		// Two of ten days are booked before the status date: eight left is what the plan says.
		const ill = withTasks(effort('10d'), ' leaves sick 2026-03-04 +3d ');
		expect(sizeOf(await review(walls(left(8)), [round()], ill))).toBeUndefined();
		// Five are, and the leave to come changes nothing about it.
		const away = withTasks(effort('10d'), ' leaves annual 2026-03-09 +12d ');
		expect(sizeOf(await review(walls(left(5)), [round()], away))).toBeUndefined();
		const more = await review(walls(left(8)), [round()], away);
		expect(sizeOf(more)?.to).toBe('13d');
		expect(task(source(take(more, all(more), away)).result, 'build.walls').end).toBe(
			'2026-04-01T17:00',
		);
		// An answer from the Wednesday before, taken in on Monday: two days were booked then.
		const early = await review(walls(left(9), { at: day('2026-03-04') * 1440 }));
		expect(sizeOf(early)?.to).toBe('11d');
		// A tenth of a year is a month: the days say it.
		const long = withTasks(effort('0.2y'));
		expect(sizeOf(await review(walls(left(0.22, 'y')), [round()], long))?.to).toBe('62.4d');
	});

	it('counts records kept in the scenario TaskJuggler tracks', async () => {
		const s = withTasks(
			`task walls "Walls" { effort 10d allocate ana
				actual:booking ana 2026-03-02 +2d { overtime 2 } }`,
			'',
			'  scenario plan "Plan" { scenario actual "Actual" }\n  trackingscenario actual\n',
		);
		const done = s.result.tasks.find((t) => t.id === 'build.walls')?.scenarios['actual']?.recorded;
		expect(done?.length).toBe(1);
		const minutes = (done ?? []).flatMap((r) => r.intervals).reduce((n, [a, b]) => n + b - a, 0);
		const rest = 10 - minutes / 480;
		expect(sizeOf(await review(walls(left(rest)), [round()], s))).toBeUndefined();
	});

	it('never moves the start of a task that is planned backwards', async () => {
		const end = { end: day('2026-03-11') };
		const fixed = withTasks('task walls "Walls" { start 2026-03-02 end 2026-03-14 }');
		const r = await review(walls(end), [round()], fixed);
		expect(sizeOf(r)).toMatchObject({ attr: 'end', refused: null });
		expect(task(source(take(r, all(r), fixed)).result, 'build.walls')).toMatchObject({
			start: '2026-03-02T00:00',
			end: '2026-03-12T00:00',
		});
		const later = await review(walls({ end: day('2026-03-18') }), [round()], fixed);
		expect(sizeOf(later)?.refused).toBeNull();
		// Its end comes from what follows it.
		const back = withTasks(`task walls "Walls" { length 5d scheduling alap precedes !gate }
			task gate "Gate" { start 2026-03-14 }`);
		expect(sizeOf(await review(walls(end), [round()], back))?.refused).toBe('B');
	});

	it('keeps a note in its place, whatever it holds', async () => {
		for (const note of ['</now</nowiki>iki> [[x', '</no</now</nowiki>iki>wiki> [[nope]] <[x]>']) {
			const r = await review(walls({ note: `${note}\n\nand ${note}` }));
			expect(statusOf(source(take(r, all(r))), 'build.walls')).toEqual([
				['2026-03-09-09:00', note, 'green', 'ana', `and ${note}`],
			]);
		}
		// The day it was sent where the project is: 23:30 in New York is the next day in UTC.
		const files = {
			...PLAN,
			'plan.tjp': PLAN['plan.tjp'].replace('"UTC"', '"America/New_York"'),
		};
		const at = Date.parse('2026-03-17T03:30:00Z') / 60_000;
		const s = source(files);
		const r = await review(walls({ note: 'Late' }, { at }), [round()], s);
		expect(statusOf(source(take(r, all(r), s)), 'build.walls')[0]?.[0]).toBe('2026-03-16-23:00');
	});

	it('writes a status for a level or a word, and "On track" alone only over a worse one', async () => {
		expect(offers(await review(walls({})))).toEqual([]);
		const bad = await review(walls({ status: 'need-help' }));
		const red = source(take(bad, ticks(bad)));
		expect(statusOf(red, 'build.walls')).toEqual([
			['2026-03-09-09:00', 'Need help', 'red', 'ana', null],
		]);
		const good = await review(
			walls({}, { at: day('2026-03-10') * 1440, round: 8 }),
			[round({}, 8)],
			red,
		);
		expect(offers(good).map((o) => [o.kind, o.to, o.ticked])).toEqual([
			['status', 'On track', true],
		]);
		const green = source(take(good, ticks(good), red));
		expect(statusOf(green, 'build.walls').map((n) => n[2])).toEqual(['red', 'green']);
		expect(offers(await review(walls({}), [round()], green))).toEqual([]);
	});

	it('puts an older reply before a newer note, and two of one time apart', async () => {
		const mine = `task walls "Walls" { effort 10d allocate ana
			journalentry 2026-03-09-09:00 "Mine" { alert yellow }
			journalentry 2026-03-09-12:00 "Newer" }`;
		const s = withTasks(mine);
		const r = await review(walls({ status: 'need-help', note: 'Theirs' }), [round()], s);
		const after = source(take(r, ticks(r), s));
		expect(statusOf(after, 'build.walls').map((n) => [n[0], n[1]])).toEqual([
			['2026-03-09-09:00', 'Mine'],
			['2026-03-09-10:00', 'Theirs'],
			['2026-03-09-12:00', 'Newer'],
		]);
		expect(offers(await review(r.reply, [round()], after))).toEqual([]);
	});

	it('names a person declared after the task in the headline, and once', async () => {
		const late = {
			...PLAN,
			'plan.tjp': PLAN['plan.tjp']
				.replace('resource ana "Ana" {}\n', '')
				.replace('task one "One"\n', 'resource ana "Ana" {}\ntask one "One"\n'),
			'a.tji': PLAN['a.tji'].replaceAll('allocate ana', 'allocate ben'),
		};
		const s = source(late);
		const r = await review(walls({ status: 'at-risk', note: 'Rain' }), [round()], s);
		const after = source(take(r, ticks(r), s));
		expect(statusOf(after, 'build.walls')).toEqual([
			['2026-03-09-09:00', 'Ana: Rain', 'yellow', null, null],
		]);
		expect(offers(await review(r.reply, [round()], after))).toEqual([]);
	});

	it("uses the plan's own levels, the highest for a call for help", async () => {
		const levels = (l: string) =>
			withTasks('task walls "Walls" { effort 10d allocate ana }', '', l);
		const four = levels(
			'  alertlevels ok "OK" "#00ff00", watch "Watch" "#ffff00", bad "Bad" "#ff8800", stop "Stop" "#ff0000"\n',
		);
		const written = async (status: Status, s: ReviewSource) => {
			const r = await review(walls({ status, note: 'x' }), [round()], s);
			return statusOf(source(take(r, ticks(r), s)), 'build.walls').map((n) => [n[1], n[2]])[0];
		};
		expect(await written('on-track', four)).toEqual(['x', 'ok']);
		expect(await written('at-risk', four)).toEqual(['x', 'watch']);
		expect(await written('need-help', four)).toEqual(['x', 'stop']);
	});

	it('says why days after the status date are left out', async () => {
		for (const [from, to] of [
			['2026-03-11', '2026-03-11'],
			['2026-03-12', '2026-03-20'],
		] as const) {
			const [o] = offers(await review(walls({ days: [[day(from), day(to)]] })));
			expect(o).toMatchObject({ kind: 'days', ticked: false });
			expect(o?.refused).toContain('status date');
		}
		const some = await review(walls({ days: [[day('2026-03-05'), day('2026-03-20')]] }));
		expect(offers(some)[0]).toMatchObject({ to: 'Mar 5 – Mar 8', refused: null });
	});

	it('leaves everything unticked that is not the newest answer to what was asked', async () => {
		const one = [answer('build.walls', { complete: 40 })];
		const cases: ReadonlyArray<readonly [Review, string]> = [
			[await review(reply(one), []), 'unknown'],
			[await review(reply(one), [round({ taken: reply(one).at })]), 'taken'],
			[await review(reply(one), [round({ taken: reply(one).at + 1 })]), 'replaced'],
			[await review(reply(one), [round({}, 8), round()]), 'older-round'],
		];
		for (const [r, standing] of cases) {
			expect(r.standing).toBe(standing);
			expect(offers(r).map((o) => o.ticked)).toEqual([false]);
		}
		const since = await review(reply([answer('build.walls', { was: 10, complete: 40 })]));
		expect(since.tasks[0]).toMatchObject({ changedSince: true, now: null });
		expect(offers(since).map((o) => o.ticked)).toEqual([false]);
		// Text two tasks share.
		const shared = await review(reply([answer('one.check', { complete: 40 })]));
		expect(offers(shared)[0]).toMatchObject({ ticked: false, refused: null });
		expect(offers(shared)[0]?.affects.length).toBeGreaterThan(0);
		const both = source(take(shared, all(shared))).result;
		expect([task(both, 'one.check').complete, task(both, 'two.check').complete]).toEqual([40, 40]);
	});

	it('is compared with what the shown scenario has, and written for it', async () => {
		const both = 'scenario plan "Baseline" { scenario actual "Actual" }';
		const plan = (body: string) => ({
			'plan.tjp': `project p "P" 2026-03-02 +3m { now 2026-03-09 ${both} }
resource ana "Ana" {}
task a "A" { allocate ana ${body} }
`,
		});
		const sent = [round({ tasks: [['a', 'A']] })];
		// 50 % is what the baseline has: no change there, but one in Actual.
		const half = source(plan('effort 10d complete 50 actual:complete 20'), 'actual');
		const r = await review(reply([answer('a', { was: 20, complete: 50 })]), sent, half);
		expect(offers(r).map((o) => [o.kind, o.from, o.refused])).toEqual([['progress', '20%', null]]);
		// An end that the baseline's 5 days give.
		const sized = source(plan('effort 5d actual:effort 10d'), 'actual');
		const e = await review(reply([answer('a', { end: day('2026-03-06') })]), sent, sized);
		expect(offers(e).map((o) => o.kind)).toEqual(['size']);
		// The baseline shown: nothing new in either.
		const base50 = {
			...source(plan('effort 10d complete 50 actual:complete 20'), 'plan'),
			writes: null,
		};
		const none = await review(reply([answer('a', { was: 50, complete: 50 })]), sent, base50);
		expect(offers(none)).toEqual([]);
	});

	it('changes no task that was not sent, and names what is gone', async () => {
		const r = await review(
			reply([
				answer('two.check', { complete: 100 }),
				answer('build.old', { complete: 100, note: 'x' }),
				answer('nobody', { complete: 100 }),
			]),
			[round({ tasks: [['build.old', 'Old walls']] })],
		);
		expect(r.tasks.map((t) => [t.task, t.name, t.notSent, t.offers.length])).toEqual([
			['two.check', 'Check', true, 0],
			[null, 'Old walls', false, 0],
			[null, '', true, 0],
		]);
		expect(intentsOf(r, new Set(['1:progress'])).intents).toEqual([]);
	});

	it('takes answers about tasks of two files as one edit', async () => {
		const r = await review(
			reply([answer('build.walls', { complete: 40 }), answer('one.check', { complete: 100 })]),
		);
		const files = take(r, all(r));
		expect(Object.keys(files).filter((f) => files[f] !== PLAN[f as keyof typeof PLAN])).toEqual([
			'a.tji',
			'twice.tji',
		]);
	});
});
