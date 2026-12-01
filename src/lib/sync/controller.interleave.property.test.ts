// SPDX-License-Identifier: GPL-2.0-or-later
// The sync model with interleaving (phase-4.md 13.1, 8.1; T7 review): like
// controller.property.test.ts, but a save or a sync may be left running while the plan closes
// (the controller disposed, then the plan opened again from the store) or while the person types.
// Over random runs:
// - no commit the app makes holds a task value the person never committed: every effort in it is
//   the plan's, another device's, or one the workspace held when Commit (`save()`) was asked (H1);
// - another device's change is never lost: a task the person never changed ends with the other
//   device's last value once everything is resolved (taking theirs) and sent (C1);
// - and both sides end byte-equal, with the local store holding the workspace's text.
// FC_SEED picks the seed; SYNC_INTERLEAVE_RUNS the runs (default 60).
import fs from 'node:fs';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { PLAN } from './merge-testing';
import { DIR, remoteTexts, syncRig, type Device, type Judge } from './sync-testing';

const SEED = process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };
const RUNS = Number(process.env['SYNC_INTERLEAVE_RUNS'] ?? 60);

const TASKS = ['x', 't', 'm'] as const;
type Task = (typeof TASKS)[number];
const INITIAL: Record<Task, number> = { x: 3, t: 2, m: 1 };
const judge: Judge = (f) => ({ ok: !Object.values(f).some((t) => t.includes('effort 0d')) });
const fileOf = (t: Task) => (t === 'm' ? 'more.tji' : 'plan.tjp');

/** Task `t`'s effort in days in `files`, or null. */
function effortOf(files: Readonly<Record<string, string>>, t: Task): number | null {
	const m = new RegExp(`task ${t} "[^"]*" \\{[^}]*?effort (\\d+)d`).exec(files[fileOf(t)] ?? '');
	return m ? Number(m[1]) : null;
}

function withEffort(text: string, t: Task, days: number): string {
	const at = text.indexOf(`task ${t} `);
	const e = text.indexOf('effort ', at);
	const end = text.indexOf('\n', e);
	return `${text.slice(0, e)}effort ${days}d${text.slice(end)}`;
}

type Op = 'save' | 'sync';
type Step =
	| { readonly kind: 'edit'; readonly task: Task; readonly days: number }
	/** Offline: an edit committed into the queue (and still offline). */
	| { readonly kind: 'queue'; readonly task: Task; readonly days: number }
	| { readonly kind: 'save' }
	| { readonly kind: 'sync' }
	/**
	 * The catch-up race: a commit queued offline, another device's change, then back online a sync
	 * that the person types into after `ticks` tasks.
	 */
	| { readonly kind: 'race'; readonly task: Task; readonly days: number; readonly ticks: number }
	| { readonly kind: 'offline' }
	| { readonly kind: 'online' }
	| { readonly kind: 'remote'; readonly task: Task; readonly days: number }
	| { readonly kind: 'resolve'; readonly take: 'ours' | 'theirs' }
	| { readonly kind: 'close-during'; readonly op: Op; readonly ticks: number }
	| {
			readonly kind: 'type-during';
			readonly op: Op;
			readonly ticks: number;
			readonly task: Task;
			readonly days: number;
	  };

const task = fc.constantFrom(...TASKS);
const days = fc.integer({ min: 0, max: 9 });
const op = fc.constantFrom<Op>('save', 'sync');
const ticks = fc.integer({ min: 0, max: 8 });
const step: fc.Arbitrary<Step> = fc.oneof(
	{ weight: 4, arbitrary: fc.record({ kind: fc.constant('edit' as const), task, days }) },
	{ weight: 3, arbitrary: fc.constant({ kind: 'save' as const }) },
	{ weight: 2, arbitrary: fc.record({ kind: fc.constant('queue' as const), task, days }) },
	{ weight: 2, arbitrary: fc.record({ kind: fc.constant('race' as const), task, days, ticks }) },
	{ weight: 3, arbitrary: fc.constant({ kind: 'sync' as const }) },
	{ weight: 1, arbitrary: fc.constant({ kind: 'offline' as const }) },
	{ weight: 2, arbitrary: fc.constant({ kind: 'online' as const }) },
	{
		weight: 3,
		arbitrary: fc.record({
			kind: fc.constant('remote' as const),
			task,
			days: fc.integer({ min: 1, max: 9 }),
		}),
	},
	{
		weight: 1,
		arbitrary: fc.record({
			kind: fc.constant('resolve' as const),
			take: fc.constantFrom('ours' as const, 'theirs' as const),
		}),
	},
	{ weight: 3, arbitrary: fc.record({ kind: fc.constant('close-during' as const), op, ticks }) },
	{
		weight: 3,
		arbitrary: fc.record({ kind: fc.constant('type-during' as const), op, ticks, task, days }),
	},
);

const TRACE = process.env['TRACE'];
const trace = (line: string) => {
	if (TRACE) fs.appendFileSync(TRACE, `${line}\n`);
};

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

let devices: Device[] = [];
afterEach(() => {
	for (const d of devices) d.dispose();
	devices = [];
});

/** One run of the model (module comment). */
async function model(steps: readonly Step[]): Promise<void> {
	const r = await syncRig(PLAN, 'github');
	const gh = r.gh!.gh;
	const repo = gh.repo('octo/plans');
	let online = true;
	let d = await r.device({ judge, online: () => online });
	devices.push(d);
	/** Values a commit of the app may hold, per task. */
	const allowed = new Map<Task, Set<number>>(TASKS.map((t) => [t, new Set([INITIAL[t]])]));
	/** The last change of each task: the other device's value, or a local one. */
	const last = new Map<Task, number | 'local'>();
	const committing = () => {
		const now = d.texts();
		for (const t of TASKS) {
			const v = effortOf(now, t);
			if (v !== null) allowed.get(t)!.add(v);
		}
	};
	const type = (t: Task, n: number) => {
		const f = fileOf(t);
		const text = d.texts()[f]!;
		const next = withEffort(text, t, n);
		if (next === text) return;
		const from = text.indexOf(`task ${t} `);
		d.type(f, text.slice(from), next.slice(from));
		last.set(t, 'local');
	};
	const run = (o: Op) => {
		if (o === 'save') committing();
		return o === 'save' ? d.c.save() : d.c.sync();
	};
	const mine = new Set<string>();
	const check = () => {
		for (const sha of gh.history('octo/plans')) {
			const c = repo.commit(sha)!;
			if (c.author.name !== 'octo' || mine.has(sha)) continue;
			mine.add(sha);
			const files: Record<string, string> = {};
			for (const [p, ref] of repo.flatten(c.tree)) {
				if (!p.startsWith(`${DIR}/`)) continue;
				files[p.slice(DIR.length + 1)] = new TextDecoder().decode(repo.blob(ref.sha)!.data);
			}
			for (const t of TASKS) {
				const v = effortOf(files, t);
				if (v !== null) expect([...allowed.get(t)!], `${t} in ${sha}`).toContain(v);
			}
		}
	};
	for (const s of steps) {
		switch (s.kind) {
			case 'edit':
				type(s.task, s.days);
				break;
			case 'save':
			case 'sync':
				await run(s.kind);
				break;
			case 'queue':
				online = false;
				type(s.task, s.days);
				await run('save');
				break;
			case 'race': {
				online = false;
				type('m', s.days === 5 ? 6 : 5);
				await run('save');
				const now = remoteTexts(r)['plan.tjp']!;
				const v = effortOf(remoteTexts(r), 't') === 7 ? 8 : 7;
				gh.commit('octo/plans', { files: { [`${DIR}/plan.tjp`]: withEffort(now, 't', v) } });
				allowed.get('t')!.add(v);
				if (last.get('t') !== 'local') last.set('t', v);
				online = true;
				const p = run('sync');
				for (let i = 0; i < s.ticks; i++) await tick();
				type('x', s.days);
				trace(`  race sync: ${JSON.stringify(await p)}`);
				break;
			}
			case 'offline':
				online = false;
				break;
			case 'online':
				online = true;
				break;
			case 'remote': {
				const f = fileOf(s.task);
				const now = remoteTexts(r)[f]!;
				const next = withEffort(now, s.task, s.days);
				if (next === now) break;
				gh.commit('octo/plans', { files: { [`${DIR}/${f}`]: next } });
				allowed.get(s.task)!.add(s.days);
				// Only a task the person never changed is claimed (a merge rightly keeps theirs
				// over a remote value that went back to the base's).
				if (last.get(s.task) !== 'local') last.set(s.task, s.days);
				break;
			}
			case 'resolve': {
				const c = d.c.conflict;
				if (!c) break;
				await d.c.resolve(c.merge.conflicts.map((x) => ({ conflict: x.id, take: s.take })));
				if (s.take === 'ours') for (const t of TASKS) last.set(t, 'local');
				break;
			}
			case 'close-during': {
				const p = run(s.op);
				for (let i = 0; i < s.ticks; i++) await tick();
				d.dispose();
				await p;
				d = await d.reload({ online: () => online });
				devices.push(d);
				break;
			}
			case 'type-during': {
				const p = run(s.op);
				for (let i = 0; i < s.ticks; i++) await tick();
				type(s.task, s.days);
				// A Commit takes the newest checked text (6.5: typing meanwhile is checked first);
				// a sync takes none of it (H1).
				if (s.op === 'save') committing();
				await p;
				break;
			}
		}
		check();
		trace(
			`${JSON.stringify(s)} -> local t=${effortOf(d.texts(), 't')} base=${d.c.core.base.revision.slice(0, 6)} chain=${d.c.core.base.merge?.chain?.slice(0, 6) ?? '-'} auto=${d.c.core.auto} queue=${d.c.queue.map((w) => `${w.base.slice(0, 6)}:t${effortOf(Object.fromEntries(w.files), 't')}`).join(',')} remote t=${effortOf(remoteTexts(r), 't')} head=${gh.head('octo/plans')?.slice(0, 6)} status=${d.c.status.kind}`,
		);
	}
	trace('-- end');
	// The end: online, conflicts taken from theirs, the text fixed so it schedules, sent.
	online = true;
	for (let i = 0; i < 8; i++) {
		const o = await d.c.sync();
		const c = d.c.conflict;
		if (c) {
			await d.c.resolve(c.merge.conflicts.map((x) => ({ conflict: x.id, take: 'theirs' })));
			continue;
		}
		for (const t of TASKS) if (effortOf(d.texts(), t) === 0) type(t, 1);
		committing();
		await d.c.save();
		check();
		if (o.kind === 'synced' && d.c.status.kind === 'saved') break;
	}
	check();
	trace(
		`end: local t=${effortOf(d.texts(), 't')} remote t=${effortOf(remoteTexts(r), 't')} status=${d.c.status.kind}\n====`,
	);
	expect(d.c.status.kind).toBe('saved');
	const end = remoteTexts(r);
	expect(end).toEqual(d.texts());
	for (const [t, v] of last) if (v !== 'local') expect(effortOf(end, t), `${t} lost`).toBe(v);
	await d.c.core.d.flush();
	expect(Object.fromEntries((await d.store.open(d.c.core.d.id))!.files)).toEqual(d.texts());
	for (const x of devices) x.dispose();
	devices = [];
}

describe('the sync model, interleaved (13.1, 8.1; T7 review C1, H1)', () => {
	it('never commits text the person did not commit, never loses the other side', async () => {
		await fc.assert(fc.asyncProperty(fc.array(step, { minLength: 2, maxLength: 12 }), model), {
			numRuns: RUNS,
			...SEED,
		});
	}, 300_000);

	it('replays the runs that failed', async () => {
		for (let i = 0; i < Number(process.env['REPLAY'] ?? 1); i++) {
			for (const steps of FAILED) await model(steps);
		}
	}, 60_000);
});

/** Runs the property found failing, kept as regressions. */
const FAILED: readonly (readonly Step[])[] = [
	[
		{ kind: 'sync' },
		{ kind: 'close-during', op: 'sync', ticks: 0 },
		{ kind: 'race', task: 't', days: 1, ticks: 4 },
		{ kind: 'race', task: 't', days: 4, ticks: 3 },
		{ kind: 'race', task: 'm', days: 8, ticks: 6 },
		{ kind: 'close-during', op: 'sync', ticks: 2 },
	],
	[
		{ kind: 'queue', task: 'm', days: 5 },
		{ kind: 'close-during', op: 'save', ticks: 1 },
		{ kind: 'edit', task: 'm', days: 3 },
		{ kind: 'resolve', take: 'ours' },
		{ kind: 'queue', task: 'm', days: 9 },
		{ kind: 'sync' },
		{ kind: 'close-during', op: 'sync', ticks: 4 },
		{ kind: 'race', task: 't', days: 0, ticks: 4 },
		{ kind: 'race', task: 't', days: 4, ticks: 4 },
		{ kind: 'race', task: 'm', days: 8, ticks: 6 },
		{ kind: 'close-during', op: 'sync', ticks: 2 },
	],
];
