// SPDX-License-Identifier: GPL-2.0-or-later
// Status notes against the wasm engine (ADR-0029), booted in Node by engine/golden/run-wasm.mjs:
// - TaskJuggler reads every odd headline and text without a message, in LF and CRLF files, with every
//   level and an author, and after a change;
// - the date `noteDate` gives is one TaskJuggler takes, also at the ends of the plan and in other zones,
//   and the planner refuses the dates TaskJuggler refuses;
// - a note changes no schedule: on golden plans, results equal apart from source lines and timings.
// What TaskJuggler has and shows for the same words was compared with native tj3 by hand.
// Needs the built engine (npm run build:engine); skipped without it unless TJP_EDIT_ENGINE=1.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { bootNodeEngine, loadCorpus, planRequest } from '../../../../engine/golden/run-wasm.mjs';
import { normalized } from '../../../../tests/fidelity/p4-compare';
import { ROOT } from '../../../../tests/grammar/corpus';
import type { ScheduleRequest, ScheduleResult } from '../../../engine/protocol';
import { createTimeZoneHost } from '../../../engine/timezone';
import { createWorkspace } from '../../workspace/workspace';
import { buildIndex } from '../index';
import { applyIntent } from './apply';
import './status-notes';
import { noteDate, statusNotes } from './status-read';
import { note, ODD } from './status-testing';
import { detailsWords, headlineWords } from './status-text';
import { textsAfter } from './testing';
import type { EditIntent } from './types';

const ENGINE = path.join(ROOT, 'public/engine/manifest.json');
const REQUIRED = process.env['TJP_EDIT_ENGINE'] === '1';
const ZONES = createTimeZoneHost();

// The first test boots the engine, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 120_000 });

type Engine = Awaited<ReturnType<typeof bootNodeEngine>>;
let revision = 0;
let booted: Promise<Engine> | null = null;
const engine = (): Promise<Engine> => (booted ??= bootNodeEngine({ log: () => {} }));
const schedule = (e: Engine, req: ScheduleRequest): ScheduleResult =>
	e.schedule({ ...req, revision: ++revision });

function read(req: ScheduleRequest) {
	const snap = createWorkspace({ entry: req.entry, files: req.files }).snapshot();
	return { snap, index: buildIndex(snap, undefined, { cache: null, zones: ZONES }) };
}

function edited(req: ScheduleRequest, intent: EditIntent): ScheduleRequest | string {
	const { snap, index } = read(req);
	const r = applyIntent(snap, index, intent);
	return r.status === 'edit' ? { ...req, files: textsAfter(snap, r) } : r.reason;
}

function must(req: ScheduleRequest, intent: EditIntent): ScheduleRequest {
	const r = edited(req, intent);
	if (typeof r === 'string') throw new Error(`${r}: ${JSON.stringify(intent)}`);
	return r;
}

const PLAN = `project p "P" 2026-01-05 +2m {
  timezone "America/New_York"
}
macro name [ replaced ]
resource bob "Bob"
task a "A" {
  priority 5
  task k "K" { duration 5d }
}
task b "B"
`;

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('status notes on the engine', () => {
	const [any] = loadCorpus();
	const blank = any && (planRequest(any.plan, any.golden, 0) as ScheduleRequest);
	const plan = (text: string): ScheduleRequest => {
		if (!blank) throw new Error('no golden plan');
		return { ...blank, entry: 'plan.tjp', files: { 'plan.tjp': text } };
	};

	it.each([
		['LF', '\n'],
		['CRLF', '\r\n'],
	])('odd words are accepted and read back, %s', async (_, eol) => {
		const e = await engine();
		let req = plan(PLAN.replace(/\n/g, eol));
		const day = (i: number): string => `2026-01-${String(5 + (i % 25)).padStart(2, '0')}`;
		const wanted = ODD.map((headline, i) =>
			note(`${day(i)}-0${1 + (i % 9)}:00`, headline, {
				alert: ['green', 'yellow', 'red', null][i % 4] ?? null,
				author: i % 2 ? 'bob' : null,
				details: i % 3 ? `x${eol}${ODD.at(-i)}${eol}${eol}\t${headline}` : null,
			}),
		);
		for (const n of wanted) req = must(req, { type: 'addStatusNote', task: 'a', note: n });
		const r = schedule(e, req);
		expect(r.messages).toEqual([]);
		expect(r.ok).toBe(true);
		const { snap, index } = read(req);
		const have = statusNotes(snap, index, 'a');
		expect(have).toHaveLength(wanted.length);
		for (const n of wanted)
			expect(have).toContainEqual(
				expect.objectContaining({
					...n,
					headline: headlineWords(n.headline),
					details: detailsWords(n.details),
				}),
			);

		// Change every one of them to the words of another.
		for (let i = 0; i < wanted.length; i++) {
			const now = read(req);
			const old = statusNotes(now.snap, now.index, 'a')[i];
			if (!old) throw new Error('gone');
			const to = wanted[(i + 7) % wanted.length]!;
			const target = { task: 'a', at: old.at, basedOn: now.index.version };
			const next = edited(req, {
				type: 'setStatusNote',
				...target,
				note: { ...to, date: old.date },
			});
			if (typeof next !== 'string') req = next;
			else expect(next).toBe('already-set');
		}
		const again = schedule(e, req);
		expect(again.messages).toEqual([]);
		expect(again.ok).toBe(true);
	});

	/** The plan with a `journalentry` of this date on task b, written by hand. */
	const by = (text: string, date: string): ScheduleRequest =>
		plan(text.replace('task b "B"', `task b "B" { journalentry ${date} "x" }`));

	it.each(['Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'Pacific/Auckland', null])(
		"dates at the plan's ends, zone %s: what is given is taken, what is refused is an error",
		async (zone) => {
			const e = await engine();
			const text = PLAN.replace(
				'  timezone "America/New_York"\n',
				zone ? `  timezone "${zone}"\n` : '',
			);
			const first = schedule(e, plan(text)).project;
			if (!first) throw new Error('no project');
			for (const now of ['2025-01-01T00:00:00Z', '2026-01-20T10:20:30Z', '2027-01-01T00:00:00Z']) {
				let req = plan(text);
				for (let i = 0; i < 3; i++) {
					const { snap, index } = read(req);
					const epoch = Date.parse(now) / 1000;
					const d = noteDate(first, statusNotes(snap, index, 'b'), epoch, ZONES);
					if (!d) throw new Error('no date');
					req = must(req, { type: 'addStatusNote', task: 'b', note: note(d.date, `n${i}`) });
				}
				const { snap, index } = read(req);
				const have = statusNotes(snap, index, 'b').map((n) => n.headline);
				expect(have).toEqual(['n0', 'n1', 'n2']);
				const r = schedule(e, req);
				expect(r.messages).toEqual([]);
				expect(r.ok).toBe(true);
			}
			// Every hour around both ends: the planner and TaskJuggler say the same.
			const said: string[] = [];
			for (const day of ['2026-01-04', '2026-01-05', '2026-03-04', '2026-03-05'])
				for (const time of ['', '-01:00', '-05:00', '-05:30', '-13:00', '-19:00', '-23:00']) {
					const n = note(day + time, 'x');
					const mine = edited(plan(text), { type: 'addStatusNote', task: 'b', note: n });
					const ok = schedule(e, by(text, day + time)).ok;
					said.push(`${day}${time} ${ok}`);
					expect(typeof mine !== 'string', said.at(-1)).toBe(ok);
				}
			expect(new Set(said.map((s) => s.split(' ')[1]))).toEqual(new Set(['true', 'false']));
		},
	);

	it('refuses nothing it is not sure of when macros write the settings', async () => {
		const e = await engine();
		const text = PLAN.replace(
			/^[^]*?\n\}\n/,
			(head) =>
				`macro d [2026-01-05]\nmacro r [15min]\n${head.replace('2026-01-05', '${d}').replace('\n}', '\n  timingresolution ${r}\n}')}`,
		);
		for (const date of ['2026-01-20-10:15', '2026-01-20']) {
			const n = note(date, 'x');
			const req = must(plan(text), { type: 'addStatusNote', task: 'b', note: n });
			expect(schedule(e, req).messages).toEqual([]);
		}
	});

	it('a note changes no schedule (golden plans)', async () => {
		// The journal holds the new note; everything else is as before.
		const schedules = ({ journal: _journal, ...r }: ScheduleResult) => normalized(r, false);
		const e = await engine();
		let edits = 0;
		for (const [n, { plan: p, golden }] of loadCorpus().entries()) {
			if (!p.id.startsWith('syn-') || n % 3 !== 0) continue;
			const req = planRequest(p, golden, 0) as ScheduleRequest;
			const { index } = read(req);
			const task = [...index.tasks.keys()].at(-1 - (n % 4));
			const before = schedule(e, req);
			const d = task && before.project ? noteDate(before.project, [], 0, ZONES) : null;
			if (task === undefined || !d) continue;
			const author = [...index.resources.keys()].at(-1) ?? null;
			const more = { author, alert: 'red', details: `a\n\n${ODD[n % ODD.length]}` };
			const after = edited(req, {
				type: 'addStatusNote',
				task,
				note: note(d.date, 'Waiting for "parts"', more),
			});
			if (typeof after === 'string') continue;
			edits++;
			expect(schedules(schedule(e, after)), p.id).toEqual(schedules(before));
		}
		expect(edits).toBeGreaterThan(3);
	});
});
