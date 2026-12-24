// SPDX-License-Identifier: GPL-2.0-or-later
// moveToFile against the wasm engine (phase-4.md 38, "Move to file…"), booted in Node by
// engine/golden/run-wasm.mjs. On the golden plans, with every edit checked for no new error:
// - a declaration at the top level moved into a new file: the include stands in its place, so the
//   whole result is as it was (apart from source files, lines and timings);
// - any declaration moved into a new file, then a second one into the same file: the result is as it
//   was when the reading order of the tasks and people did not change; when it did, TaskJuggler may
//   level tasks that compete for a person in another order, so only what the declarations say
//   (`said`) is compared: nothing may be inherited differently.
// Needs the built engine (npm run build:engine); skipped without it unless TJP_EDIT_ENGINE=1.
// FC_SEED fixes the fast-check seed; FILE_MOVE_ENGINE_RUNS sizes the property (default 40).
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
import { buildIndex, type PropertyKind, type SymbolIndex } from '../index';
import { applyIntent } from './apply';
import { textsAfter } from './testing';

const ENGINE = path.join(ROOT, 'public/engine/manifest.json');
const REQUIRED = process.env['TJP_EDIT_ENGINE'] === '1';
const SEED = process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };
const RUNS = Number(process.env['FILE_MOVE_ENGINE_RUNS'] ?? 40);
const ZONES = createTimeZoneHost();

type Engine = Awaited<ReturnType<typeof bootNodeEngine>>;
let revision = 0;
let booted: Promise<Engine> | null = null;
const engine = (): Promise<Engine> => (booted ??= bootNodeEngine({ log: () => {} }));
const schedule = (e: Engine, req: ScheduleRequest): ScheduleResult =>
	e.schedule({ ...req, revision: ++revision });

const CORPUS: Array<{ readonly id: string; readonly req: ScheduleRequest }> = [];
for (const { plan, golden } of loadCorpus()) {
	// The 1,000-task plan takes 15 s a run and says nothing the others do not.
	if (plan.id === 'syn-20-scale-1000') continue;
	CORPUS.push({ id: plan.id as string, req: planRequest(plan, golden, 0) as ScheduleRequest });
}
const dirOf = (p: string): string => (p.includes('/') ? `${p.slice(0, p.lastIndexOf('/'))}/` : '');
const indexOf = (req: ScheduleRequest): SymbolIndex =>
	buildIndex(createWorkspace({ entry: req.entry, files: req.files }).snapshot(), undefined, {
		cache: null,
		zones: ZONES,
	});

/** The request after the move, the file added first when it is not there; or the refusal. */
function moved(
	req: ScheduleRequest,
	kind: PropertyKind,
	id: string,
	file: string,
): ScheduleRequest | string {
	const ws = createWorkspace({ entry: req.entry, files: req.files });
	if (!(file in req.files)) ws.addFile(file, '');
	const snap = ws.snapshot();
	const index = buildIndex(snap, undefined, { cache: null, zones: ZONES });
	const r = applyIntent(snap, index, { type: 'moveToFile', kind, id, file });
	return r.status === 'edit' ? { ...req, files: textsAfter(snap, r) } : r.reason;
}

/**
 * TaskJuggler numbers the tasks and people without an id by how many it has read (`_Task_12`), so a
 * move renumbers them, and no text names them. `name` gives each number its stand-in.
 */
const AUTO = /_(Task|Resource)_(\d+)/g;
function steady(r: ScheduleResult, name: (id: string, rank: number) => string): ScheduleResult {
	const json = JSON.stringify(r);
	const numbers = [...new Set([...json.matchAll(AUTO)].map((m) => Number(m[2])))].sort(
		(a, b) => a - b,
	);
	return JSON.parse(
		json.replace(AUTO, (id, _kind: string, n: string) => name(id, numbers.indexOf(Number(n)))),
	) as ScheduleResult;
}

/** The result without its source places (a message says which file it is in). */
const read = (r: ScheduleResult): string => {
	const s = steady(r, (_id, rank) => `_auto_${String(rank).padStart(4, '0')}`);
	return sourceless({ ...s, messages: s.messages.map((m) => ({ ...m, file: null })) });
};
const sourceless = (r: ScheduleResult): string =>
	normalized(
		{
			...r,
			tasks: r.tasks.map((t) => ({ ...t, source: null })),
			resources: r.resources.map((x) => ({ ...x, source: null })),
			...(r.journal && {
				journal: { ...r.journal, entries: r.journal.entries.map((e) => ({ ...e, source: null })) },
			}),
		},
		false,
	);

const errors = (r: ScheduleResult): string[] =>
	r.messages.filter((m) => m.level === 'error' || m.level === 'fatal').map((m) => m.id);

/** What the declarations say of each task and person, inherited values included; no dates. */
function said(result: ScheduleResult): string {
	const names = new Map(
		[...result.tasks, ...result.resources].map((x) => [x.id.split('.').at(-1), x.name]),
	);
	const r = steady(result, (id) => `_auto_${JSON.stringify(names.get(id) ?? '').slice(1, -1)}`);
	const drop =
		/^(start|end|critical|pathCritical|gauge|status|complete|expectedComplete|cost|revenue|alert)/i;
	const keep = (o: object): object =>
		Object.fromEntries(
			Object.entries(o)
				.filter(([k]) => !drop.test(k) && !['source', 'index', 'seq', 'wbs'].includes(k))
				.map(([k, v]) => [
					k,
					// The booked people and the recorded work are listed in the order they are declared in.
					k === 'allocated'
						? [...(v as string[])].sort()
						: k === 'recorded'
							? (v as object[]).map((x) => JSON.stringify(x)).sort()
							: k === 'scenarios'
								? Object.fromEntries(Object.entries(v as object).map(([s, x]) => [s, keep(x)]))
								: v,
				]),
		);
	const list = (xs: ReadonlyArray<{ id: string }>): object[] =>
		[...xs].sort((a, b) => (a.id < b.id ? -1 : 1)).map(keep);
	return JSON.stringify({ tasks: list(r.tasks), resources: list(r.resources) }, null, 1);
}

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('moveToFile on the engine', () => {
	const bases = new Map<string, ScheduleResult>();
	const base = (e: Engine, c: (typeof CORPUS)[number]): ScheduleResult => {
		const known = bases.get(c.id);
		if (known) return known;
		const r = schedule(e, c.req);
		bases.set(c.id, r);
		return r;
	};
	const tally = (n: Map<string, number>, k: string): void => void n.set(k, (n.get(k) ?? 0) + 1);

	it('a declaration at the top level, in a new file, changes nothing', async () => {
		const e = await engine();
		const answers = new Map<string, number>();
		for (const c of CORPUS) {
			const index = indexOf(c.req);
			const file = `${dirOf(c.req.entry)}parts/moved.tji`;
			for (const [kind, id] of [
				['task', index.taskRoots.at(-1)],
				['resource', index.resourceRoots.at(-1)],
			] as const) {
				if (id === undefined) continue;
				const req = moved(c.req, kind, id, file);
				tally(answers, typeof req === 'string' ? `${kind} ${req}` : `${kind} edit`);
				if (typeof req === 'string') continue;
				expect(read(schedule(e, req)), `${c.id} ${kind} ${id}`).toBe(read(base(e, c)));
			}
		}
		console.info(`moveToFile, top level: ${JSON.stringify(Object.fromEntries(answers))}`);
		expect(answers.get('task edit') ?? 0).toBeGreaterThan(CORPUS.length / 2);
		expect(answers.get('resource edit') ?? 0).toBeGreaterThan(CORPUS.length / 4);
	}, 900_000);

	it('fast-check: two moves in a row bring no error and inherit nothing else', async () => {
		const e = await engine();
		const answers = new Map<string, number>();
		fc.assert(
			fc.property(
				fc.integer({ min: 0, max: CORPUS.length - 1 }),
				fc.array(fc.tuple(fc.boolean(), fc.nat()), { minLength: 2, maxLength: 2 }),
				(i, moves) => {
					const c = CORPUS[i];
					if (!c) return;
					let req = c.req;
					let edits = 0;
					for (const [task, n] of moves) {
						const index = indexOf(req);
						const ids = [...(task ? index.tasks : index.resources).keys()];
						const id = ids[n % Math.max(1, ids.length)];
						if (id === undefined) continue;
						const next = moved(req, task ? 'task' : 'resource', id, `${dirOf(req.entry)}moved.tji`);
						tally(answers, typeof next === 'string' ? next : 'edit');
						if (typeof next === 'string') continue;
						req = next;
						edits++;
					}
					if (edits === 0) return;
					const was = base(e, c);
					const now = schedule(e, req);
					const where = `${c.id} ${JSON.stringify(moves)}`;
					expect(errors(now), where).toEqual(errors(was));
					// Not the dates: a block of a group is read later in its new file, though its place in the
					// tree is the same, and TaskJuggler plans two equally critical tasks in reading order.
					expect(said(now), where).toBe(said(was));
				},
			),
			{ numRuns: RUNS, ...SEED },
		);
		console.info(`moveToFile, two moves: ${JSON.stringify(Object.fromEntries(answers))}`);
	}, 900_000);
});
