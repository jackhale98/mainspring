// SPDX-License-Identifier: GPL-2.0-or-later
// addBooking and removeBooking against the wasm engine (phase-5.md 5.4), booted in Node by
// engine/golden/run-wasm.mjs:
// - what is written books exactly the person's working time in those days, and nothing else before
//   `now`; the rest of the task is planned from there; removing it gives the first schedule back;
// - every plan the edit refuses for is one TaskJuggler refuses, with the message named: the line is
//   written by hand and scheduled (bookings-testing.ts).
// Needs the built engine (npm run build:engine); skipped without it unless TJP_EDIT_ENGINE=1.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { bootNodeEngine, loadCorpus, planRequest } from '../../../../engine/golden/run-wasm.mjs';
import { normalized } from '../../../../tests/fidelity/p4-compare';
import { ROOT } from '../../../../tests/grammar/corpus';
import type { ScheduleRequest, ScheduleResult } from '../../../engine/protocol';
import { createTimeZoneHost } from '../../../engine/timezone';
import { createWorkspace, type WorkspaceSnapshot } from '../../workspace/workspace';
import { buildIndex, type SymbolIndex } from '../index';
import { applyIntent } from './apply';
import './bookings';
import { HERE, REFUSED, record } from './bookings-testing';
import { textsAfter } from './testing';
import type { EditIntent } from './types';

const ENGINE = path.join(ROOT, 'public/engine/manifest.json');
const REQUIRED = process.env['TJP_EDIT_ENGINE'] === '1';
const ZONES = createTimeZoneHost();

// Whichever test runs first boots the engine.
vi.setConfig({ testTimeout: 120_000 });

type Engine = Awaited<ReturnType<typeof bootNodeEngine>>;
let revision = 0;
let booted: Promise<Engine> | null = null;
const engine = (): Promise<Engine> => (booted ??= bootNodeEngine({ log: () => {} }));

const [any] = loadCorpus();
const blank = any && (planRequest(any.plan, any.golden, 0) as ScheduleRequest);

async function schedule(text: string): Promise<ScheduleResult> {
	if (!blank) throw new Error('no golden plan');
	return (await engine()).schedule({
		...blank,
		entry: 'plan.tjp',
		files: { 'plan.tjp': text },
		revision: ++revision,
	});
}
const errorIds = (r: ScheduleResult): string[] =>
	r.messages.filter((m) => m.level === 'error' || m.level === 'fatal').map((m) => m.id);

function open(text: string): { snap: WorkspaceSnapshot; index: SymbolIndex } {
	const snap = createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': text } }).snapshot();
	return { snap, index: buildIndex(snap, undefined, { cache: null, zones: ZONES }) };
}
function edited(text: string, intent: EditIntent): string {
	const { snap, index } = open(text);
	const r = applyIntent(snap, index, intent);
	if (r.status !== 'edit') throw new Error(`${r.status} ${r.reason}`);
	return textsAfter(snap, r)['plan.tjp'] as string;
}

/** What `task` has booked in a scenario, as local times: '01-05 08:00-12:00'. */
function booked(r: ScheduleResult, zone: string, task = 'a', scenario = 'plan'): string[] {
	const t0 = Date.parse(r.project?.start ?? '');
	const f = new Intl.DateTimeFormat('sv-SE', {
		timeZone: zone,
		dateStyle: 'short',
		timeStyle: 'short',
	});
	const at = (m: number): string => f.format(t0 + m * 60_000).slice(5);
	return r.bookings
		.filter((b) => b.task === task && b.scenario === scenario)
		.flatMap((b) => b.intervals.map(([s, e]) => `${b.resource} ${at(s)}-${at(e).slice(6)}`));
}

const HOURS = '  workinghours mon - fri 8:00 - 12:00, 13:00 - 17:00\n  workinghours sat, sun off\n';
const head = (zone: string, now: string, more = ''): string =>
	`project p "P" 2026-03-02 +3m {\n  timezone "${zone}"\n  now ${now}\n${HOURS}${more}}\n` +
	'resource ana "Ana" { leaves annual 2026-03-04 }\n';
const TASK = 'task a "A" {\n  effort 5d\n  allocate ana\n}\n';
const full = (days: readonly string[]): string[] =>
	days.flatMap((d) => [`ana ${d} 08:00-12:00`, `ana ${d} 13:00-17:00`]);

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('bookings on the engine', () => {
	it.each([
		['two days', '2026-03-02', '2026-03-04', ['03-02', '03-03'], ['03-16', '03-17', '03-18']],
		['"2 days"', '2026-03-02', '+2d', ['03-02', '03-03'], ['03-16', '03-17', '03-18']],
		// Wednesday is leave, and a weekend lies in it.
		['over leave', '2026-03-03', '2026-03-06', ['03-03', '03-05'], ['03-16', '03-17', '03-18']],
		['over a weekend', '2026-03-06', '2026-03-10', ['03-06', '03-09'], ['03-16', '03-17', '03-18']],
	])('%s: exactly those, the rest after the status date', async (_n, start, end, done, rest) => {
		const base = head('Europe/Berlin', '2026-03-14') + TASK;
		const text = edited(base, record({ start, end }));
		expect(text.match(/booking /g)).toHaveLength(1);
		const r = await schedule(text);
		expect(errorIds(r)).toEqual([]);
		expect(booked(r, 'Europe/Berlin')).toEqual(full([...done, ...rest]));

		const { index } = open(text);
		const site = index.bookings[0];
		if (!site) throw new Error('no booking');
		const back = edited(text, {
			type: 'removeBooking',
			task: 'a',
			booking: site.statement,
			basedOn: index.version,
		});
		expect(back).toBe(base);
	});

	it('some hours of a day, and days added one by one across the change of the clock', async () => {
		// Berlin's clock goes forward on 29 March: `+2d` from the 28th would end at 01:00 on the 30th.
		let text = head('Europe/Berlin', '2026-04-04') + TASK.replace('5d', '4d');
		for (const [start, end] of [
			['2026-03-27', '+1d'],
			['2026-03-28', '+2d'],
			['2026-03-30', '+1d'],
			['2026-04-01-10:00', '2026-04-01-15:00'],
		] as const)
			text = edited(text, record({ start, end }));
		expect(text.match(/booking .*/g)).toEqual([
			'booking ana 2026-03-27 - 2026-03-31 { sloppy 2 }',
			'booking ana 2026-04-01-10:00 - 2026-04-01-15:00 { sloppy 2 }',
		]);
		const r = await schedule(text);
		expect(errorIds(r)).toEqual([]);
		expect(booked(r, 'Europe/Berlin').slice(0, 6)).toEqual([
			...full(['03-27', '03-30']),
			'ana 04-01 10:00-12:00',
			'ana 04-01 13:00-15:00',
		]);
		expect(booked(r, 'Europe/Berlin')[6]).toBe('ana 04-06 08:00-12:00');
	});

	it('work in another scenario leaves the top one as it was', async () => {
		const scenarios = '  scenario plan "Plan" { scenario actual "Actual" }\n';
		const base = head('UTC', '2026-03-14', scenarios) + TASK;
		const r = await schedule(
			edited(base, record({ start: '2026-03-02', end: '2026-03-04', scenario: 'actual' })),
		);
		const before = await schedule(base);
		expect(errorIds(r)).toEqual([]);
		expect(booked(r, 'UTC')).toEqual(booked(before, 'UTC'));
		expect(booked(r, 'UTC', 'a', 'actual').slice(0, 5)).toEqual([
			...full(['03-02', '03-03']),
			'ana 03-16 08:00-12:00',
		]);
	});

	it('only the last scenarios below the tracking one inherit the record', async () => {
		const scenarios =
			'  scenario plan "P" { scenario mid "M" { scenario deep "D" } scenario leaf "L" }\n  trackingscenario plan\n';
		const base = head('UTC', '2026-03-14', scenarios) + TASK;
		const r = await schedule(edited(base, record({ start: '2026-03-02', end: '2026-03-04' })));
		expect(errorIds(r)).toEqual([]);
		const of = r.tasks[0]?.scenarios ?? {};
		const has = Object.entries(of).map(([id, s]) => `${id} ${s.recorded.length}`);
		expect(has.sort()).toEqual(['deep 0', 'leaf 1', 'mid 0', 'plan 1']);
	});

	it('someone who is not allocated to the task can have worked on it', async () => {
		const base = `${head('UTC', '2026-03-14')}resource bob "Bob"\n${TASK}`;
		const r = await schedule(
			edited(base, record({ resource: 'bob', start: '2026-03-02', end: '2026-03-03' })),
		);
		expect(errorIds(r)).toEqual([]);
		expect(booked(r, 'UTC').filter((b) => b.startsWith('bob'))).toEqual([
			'bob 03-02 08:00-12:00',
			'bob 03-02 13:00-17:00',
		]);
	});

	it('a task planned from its end can have work when its dates are all it has', async () => {
		const base = `${head('UTC', '2026-03-14')}task a "A" {\n  start 2026-03-02\n  end 2026-03-20\n}\n`;
		const r = await schedule(edited(base, record({ start: '2026-03-05', end: '2026-03-06' })));
		expect(errorIds(r)).toEqual([]);
		expect(booked(r, 'UTC')).toEqual(full(['03-05']));
	});

	it('a removed booking gives the schedule there was', async () => {
		const base = head('UTC', '2026-03-14') + TASK;
		const text = edited(base, record({ start: '2026-03-02', end: '2026-03-04' }));
		const two = edited(text, record({ start: '2026-03-05', end: '2026-03-06' }));
		const { index } = open(two);
		const last = index.bookings[1]?.intervals?.[0]?.at;
		if (!last) throw new Error('no booking');
		const back = edited(two, {
			type: 'removeBooking',
			task: 'a',
			booking: last,
			basedOn: index.version,
		});
		expect(back).toBe(text);
		expect(normalized(await schedule(back), false)).toEqual(
			normalized(await schedule(text), false),
		);
	});

	it.each(REFUSED.map((c) => [c.name, c] as const))(
		'refused by the engine too: %s',
		async (_n, c) => {
			const { resource, start, end, scenario } = record(c.intent ?? {});
			const iv = end.startsWith('+') ? `${start} ${end}` : `${start} - ${end}`;
			const line = `${scenario ? `${scenario}:` : ''}booking ${resource} ${iv} { sloppy 2 }`;
			const at = c.files.replace(HERE, line);
			expect(at).toContain(line);
			const ids = errorIds(await schedule(at));
			if (c.says === null) expect(ids).toEqual([]);
			else expect(ids).toContain(c.says);
		},
	);
});
