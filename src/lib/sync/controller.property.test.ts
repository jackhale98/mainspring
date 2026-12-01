// SPDX-License-Identifier: GPL-2.0-or-later
// The sync model test (phase-4.md 13.1 "`sync/queue`, controller"): random runs of edit, save,
// offline, online, a push from another device, sync, resolve and reload against the fake GitHub,
// checking the invariants of 8.1 after every step:
// - the workspace's text is in the local store once autosave has run (8.1 #1);
// - nothing reaches the remote without a passing check: every commit the app made is a text the
//   engine (here a judge) schedules, since the model never says "Commit anyway";
// - the branch only moves forward, never forced (8.1 #4), and the app deletes no file (8.1 #5);
// and at the end, once everything is resolved and sent, both sides hold the same bytes.
// FC_SEED picks the seed (CI runs three).
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { PLAN } from './merge-testing';
import { DIR, remoteTexts, syncRig, type Device, type Judge } from './sync-testing';

const SEED = process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };
const RUNS = Number(process.env['SYNC_MODEL_RUNS'] ?? 100);

const TASKS = ['x', 't', 'm'] as const;
type Task = (typeof TASKS)[number];
/** Effort 0d does not schedule (the judge's rule). */
const judge: Judge = (f) => ({ ok: !Object.values(f).some((t) => t.includes('effort 0d')) });

type Step =
	| { readonly kind: 'edit'; readonly task: Task; readonly days: number }
	| { readonly kind: 'save' }
	| { readonly kind: 'offline' }
	| { readonly kind: 'online' }
	| { readonly kind: 'remote'; readonly task: Task; readonly days: number }
	| { readonly kind: 'sync' }
	| { readonly kind: 'resolve'; readonly take: 'ours' | 'theirs' }
	| { readonly kind: 'reload' };

const task = fc.constantFrom(...TASKS);
const step: fc.Arbitrary<Step> = fc.oneof(
	{
		weight: 4,
		arbitrary: fc.record({
			kind: fc.constant('edit' as const),
			task,
			days: fc.integer({ min: 0, max: 9 }),
		}),
	},
	{ weight: 3, arbitrary: fc.constant({ kind: 'save' as const }) },
	{ weight: 1, arbitrary: fc.constant({ kind: 'offline' as const }) },
	{ weight: 2, arbitrary: fc.constant({ kind: 'online' as const }) },
	{
		weight: 2,
		arbitrary: fc.record({
			kind: fc.constant('remote' as const),
			task,
			days: fc.integer({ min: 1, max: 9 }),
		}),
	},
	{ weight: 3, arbitrary: fc.constant({ kind: 'sync' as const }) },
	{
		weight: 2,
		arbitrary: fc.record({
			kind: fc.constant('resolve' as const),
			take: fc.constantFrom('ours' as const, 'theirs' as const),
		}),
	},
	{ weight: 1, arbitrary: fc.constant({ kind: 'reload' as const }) },
);

const fileOf = (t: Task) => (t === 'm' ? 'more.tji' : 'plan.tjp');

/** `text` with task `t`'s effort set to `days` (the first `effort` after its header). */
function withEffort(text: string, t: Task, days: number): string {
	const at = text.indexOf(`task ${t} `);
	const e = text.indexOf('effort ', at);
	const end = text.indexOf('\n', e);
	return `${text.slice(0, e)}effort ${days}d${text.slice(end)}`;
}

let devices: Device[] = [];
afterEach(() => {
	for (const d of devices) d.dispose();
	devices = [];
});

describe('the sync model (13.1, 8.1)', () => {
	it('keeps the invariants of 8.1 over random runs, and ends with both sides equal', async () => {
		await fc.assert(
			fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 14 }), async (steps) => {
				const r = await syncRig(PLAN, 'github');
				const gh = r.gh!.gh;
				let online = true;
				let d = await r.device({ judge, online: () => online });
				devices.push(d);
				const repo = gh.repo('octo/plans');
				const mine = new Set<string>();
				const check = async () => {
					// 8.1 #1: the text is in the store once autosave has run.
					await d.c.core.d.flush();
					const stored = await d.store.open(d.c.core.d.id);
					expect(Object.fromEntries(stored!.files)).toEqual(d.texts());
					// Every commit the app made on the branch schedules; nothing was forced.
					for (const sha of gh.history('octo/plans')) {
						const c = repo.commit(sha)!;
						if (c.author.name !== 'octo' || mine.has(sha)) continue;
						mine.add(sha);
						const files: Record<string, string> = {};
						for (const [p, ref] of repo.flatten(c.tree)) {
							if (!p.startsWith(`${DIR}/`)) continue;
							files[p.slice(DIR.length + 1)] = new TextDecoder().decode(repo.blob(ref.sha)!.data);
						}
						expect(judge(files, 'plan.tjp').ok, sha).toBe(true);
					}
					for (const q of gh.requestsOf('updateRef'))
						expect((q.body as { force: boolean }).force).toBe(false);
				};
				for (const s of steps) {
					switch (s.kind) {
						case 'edit': {
							const f = fileOf(s.task);
							const text = d.texts()[f]!;
							const next = withEffort(text, s.task, s.days);
							if (next !== text)
								d.type(
									f,
									text.slice(text.indexOf(`task ${s.task} `)),
									next.slice(next.indexOf(`task ${s.task} `)),
								);
							break;
						}
						case 'save':
							await d.c.save();
							break;
						case 'offline':
							online = false;
							break;
						case 'online':
							online = true;
							break;
						case 'remote': {
							const f = fileOf(s.task);
							const now = remoteTexts(r)[f]!;
							gh.commit('octo/plans', {
								files: { [`${DIR}/${f}`]: withEffort(now, s.task, s.days) },
							});
							break;
						}
						case 'sync':
							await d.c.sync();
							break;
						case 'resolve': {
							const c = d.c.conflict;
							if (c)
								await d.c.resolve(c.merge.conflicts.map((x) => ({ conflict: x.id, take: s.take })));
							break;
						}
						case 'reload':
							d = await d.reload({ online: () => online });
							devices.push(d);
							break;
					}
					await check();
				}
				// The end: online, conflicts taken from theirs, the text fixed so it schedules, sent.
				online = true;
				for (let i = 0; i < 6; i++) {
					const o = await d.c.sync();
					const c = d.c.conflict;
					if (c) {
						await d.c.resolve(c.merge.conflicts.map((x) => ({ conflict: x.id, take: 'theirs' })));
						continue;
					}
					for (const t of TASKS) {
						const f = fileOf(t);
						const text = d.texts()[f]!;
						if (
							text.includes(`task ${t} `) &&
							withEffort(text, t, 1) !== text &&
							/effort 0d/.test(text)
						) {
							d.type(
								f,
								text.slice(text.indexOf(`task ${t} `)),
								withEffort(text, t, 1).slice(text.indexOf(`task ${t} `)),
							);
						}
					}
					await d.c.save();
					if (o.kind === 'synced' && d.c.status.kind === 'saved') break;
				}
				await check();
				expect(d.c.status.kind).toBe('saved');
				expect(remoteTexts(r)).toEqual(d.texts());
				for (const d2 of devices) d2.dispose();
				devices = [];
			}),
			{ numRuns: RUNS, ...SEED },
		);
	}, 120_000);
});
