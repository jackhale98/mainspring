// SPDX-License-Identifier: GPL-2.0-or-later
// addInclude against the wasm engine (phase-4.md 21), booted in Node by engine/golden/run-wasm.mjs:
// - an empty file added with `Workspace.addFile` and included by the intent leaves the schedule as
//   it was (results equal apart from source lines and timings): on every golden plan, one kind each
//   (alternating), and fast-check over plans, kinds and folders;
// - why the place matters: a people file declaring a resource that a task in the entry allocates
//   schedules, with the person booked, only when included in the "People and settings" place;
//   included at the end ('tasks'), or not at all, the allocation names an undeclared resource.
// Needs the built engine (npm run build:engine); skipped without it unless TJP_EDIT_ENGINE=1.
// FC_SEED fixes the fast-check seed; INCLUDE_ENGINE_RUNS sizes the property (default 12).
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { bootNodeEngine, loadCorpus, planRequest } from '../../../../engine/golden/run-wasm.mjs';
import { normalized } from '../../../../tests/fidelity/p4-compare';
import { ROOT } from '../../../../tests/grammar/corpus';
import type { ScheduleRequest, ScheduleResult } from '../../../engine/protocol';
import { createTimeZoneHost } from '../../../engine/timezone';
import { createWorkspace } from '../../workspace/workspace';
import { buildIndex } from '../index';
import { applyIntent } from './apply';
import { textsAfter } from './testing';
import type { IncludeKind } from './types';

const ENGINE = path.join(ROOT, 'public/engine/manifest.json');
const REQUIRED = process.env['TJP_EDIT_ENGINE'] === '1';
const SEED = process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };
const RUNS = Number(process.env['INCLUDE_ENGINE_RUNS'] ?? 12);
const ZONES = createTimeZoneHost();

type Engine = Awaited<ReturnType<typeof bootNodeEngine>>;
let revision = 0;
let booted: Promise<Engine> | null = null;
const engine = (): Promise<Engine> => (booted ??= bootNodeEngine({ log: () => {} }));

const schedule = (e: Engine, req: ScheduleRequest): ScheduleResult =>
	e.schedule({ ...req, revision: ++revision });

/**
 * The request with `file` added (as `Workspace.addFile` adds it) and included from the entry by
 * `addInclude`, or the reason it was not.
 */
function included(
	req: ScheduleRequest,
	file: string,
	text: string,
	kind: IncludeKind,
): ScheduleRequest | string {
	const ws = createWorkspace({ entry: req.entry, files: req.files });
	const added = ws.addFile(file, text);
	if (added !== 'added') return added;
	const snap = ws.snapshot();
	const index = buildIndex(snap, undefined, { cache: null, zones: ZONES });
	const r = applyIntent(snap, index, { type: 'addInclude', file, kind });
	if (r.status !== 'edit') return r.reason;
	return { ...req, files: textsAfter(snap, r) };
}

/** The golden plans: id and request. */
const CORPUS: Array<{ readonly id: string; readonly req: ScheduleRequest }> = [];
for (const { plan, golden } of loadCorpus()) {
	CORPUS.push({ id: plan.id as string, req: planRequest(plan, golden, 0) as ScheduleRequest });
}
const dirOf = (p: string): string => (p.includes('/') ? `${p.slice(0, p.lastIndexOf('/'))}/` : '');

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('addInclude on the engine', () => {
	const bases = new Map<string, ScheduleResult>();
	const base = (e: Engine, c: (typeof CORPUS)[number]): ScheduleResult => {
		let r = bases.get(c.id);
		if (!r) {
			r = schedule(e, c.req);
			bases.set(c.id, r);
		}
		return r;
	};

	it('an empty included file leaves every golden plan scheduling as it did', async () => {
		const e = await engine();
		const failures: string[] = [];
		const answers = new Map<string, number>();
		CORPUS.forEach((c, i) => {
			const kind: IncludeKind = i % 2 === 0 ? 'people' : 'tasks';
			const req = included(c.req, `${dirOf(c.req.entry)}parts/mainspring-new.tji`, '', kind);
			const key = typeof req === 'string' ? req : 'edit';
			answers.set(key, (answers.get(key) ?? 0) + 1);
			if (typeof req === 'string') {
				// The one plan with a syntax error, where the error is next to the new line.
				if (c.id !== 'bridge-parse-failure') failures.push(`${c.id} (${kind}): ${req}`);
				return;
			}
			const before = normalized(base(e, c), false);
			const after = normalized(schedule(e, req), false);
			if (before !== after) failures.push(`${c.id} (${kind})`);
		});
		console.log(`addInclude on the goldens: ${JSON.stringify(Object.fromEntries(answers))}`);
		expect(failures).toEqual([]);
		// Every golden entry has its own header, so every other plan takes the include.
		expect(answers.get('edit') ?? 0).toBeGreaterThanOrEqual(CORPUS.length - 1);
	}, 900_000);

	it('fast-check: any plan, kind and folder still schedules the same', async () => {
		const e = await engine();
		let edits = 0;
		fc.assert(
			fc.property(
				fc.integer({ min: 0, max: CORPUS.length - 1 }),
				fc.constantFrom<IncludeKind>('people', 'tasks'),
				fc.constantFrom('', 'parts/', 'a b/', '../up/'),
				fc.constantFrom('', '\n', '# nothing here\n'),
				(i, kind, folder, text) => {
					const c = CORPUS[i];
					if (!c) return;
					const dir = dirOf(c.req.entry);
					const where =
						folder === '../up/' ? (dir === '' ? 'up/' : `${dir}../up/`) : `${dir}${folder}`;
					const file = path.posix.normalize(`${where}new file.tji`);
					const req = included(c.req, file, text, kind);
					if (typeof req === 'string') return;
					edits++;
					expect(normalized(schedule(e, req), false), `${c.id} ${kind} ${file}`).toBe(
						normalized(base(e, c), false),
					);
				},
			),
			{ numRuns: RUNS, ...SEED },
		);
		expect(edits).toBeGreaterThan(0);
	}, 900_000);

	it('refuses a file a macro-named include already reads (review L1)', async () => {
		const e = await engine();
		const req: ScheduleRequest = {
			files: {
				'plan.tjp': 'macro f [tasks.tji]\nproject p "P" 2026-01-05 +1m\ninclude "${f}"\n',
				'tasks.tji': 'task t "T" { duration 1d }\n',
			},
			entry: 'plan.tjp',
			revision: 0,
			options: { now: '2026-01-05T00:00:00Z' },
		};
		// The engine reads tasks.tji through the macro, which the include graph cannot see.
		const r = schedule(e, req);
		expect(r.ok).toBe(true);
		expect(r.tasks.map((t) => t.id)).toEqual(['t']);
		const ws = createWorkspace({ entry: req.entry, files: req.files });
		const snap = ws.snapshot();
		const index = buildIndex(snap, undefined, { cache: null, zones: ZONES });
		const answer = applyIntent(snap, index, {
			type: 'addInclude',
			file: 'tasks.tji',
			kind: 'tasks',
		});
		expect(answer).toMatchObject({ status: 'refused', reason: 'text-only' });
		// Written by hand, the second include declares the task twice.
		const twice = { ...req.files, 'plan.tjp': `${req.files['plan.tjp']}include "tasks.tji"\n` };
		const dup = schedule(e, { ...req, files: twice });
		expect(dup.ok).toBe(false);
		expect(dup.messages.map((m) => m.id)).toContain('task_exists');
	}, 120_000);

	describe('why the place matters: a people file read after the tasks that allocate', () => {
		const plan =
			'project p "P" 2026-01-05 +1m\n\ntask build "Build" {\n  effort 2d\n  allocate dev\n}\n';
		const req: ScheduleRequest = {
			files: { 'plan.tjp': plan },
			entry: 'plan.tjp',
			revision: 0,
			options: { now: '2026-01-05T00:00:00Z' },
		};
		const people = 'resource dev "Developer"\n';

		it('schedules, with the person booked, when included as "People and settings"', async () => {
			const e = await engine();
			const req2 = included(req, 'people.tji', people, 'people');
			if (typeof req2 === 'string') throw new Error(req2);
			expect(req2.files['plan.tjp']).toBe(
				'project p "P" 2026-01-05 +1m\ninclude "people.tji"\n\ntask build "Build" {\n  effort 2d\n  allocate dev\n}\n',
			);
			const r = schedule(e, req2);
			expect(r.ok).toBe(true);
			expect(r.messages.filter((m) => m.level === 'error' || m.level === 'fatal')).toEqual([]);
			expect(r.resources.map((x) => x.id)).toEqual(['dev']);
			expect(new Set(r.bookings.map((b) => `${b.task}:${b.resource}`))).toEqual(
				new Set(['build:dev']),
			);
		});

		it('does not, included at the end as "Tasks", or not included', async () => {
			const e = await engine();
			const late = included(req, 'people.tji', people, 'tasks');
			if (typeof late === 'string') throw new Error(late);
			expect(late.files['plan.tjp']).toBe(`${plan}\ninclude "people.tji"\n`);
			const none = { ...req, files: { ...req.files, 'people.tji': people } };
			for (const r of [schedule(e, late), schedule(e, none)]) {
				expect(r.ok).toBe(false);
				const errors = r.messages.filter((m) => m.level === 'error' || m.level === 'fatal');
				expect(errors.map((m) => m.id)).toContain('resource_id_expected');
				expect(r.bookings).toEqual([]);
			}
		});
	});
});
