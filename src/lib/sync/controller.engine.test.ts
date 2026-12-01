// SPDX-License-Identifier: GPL-2.0-or-later
// "Needs review" on the real engine (phase-4.md 26; tjp/merge/types.ts G3; the nightly's cases):
// two edits that each schedule, merged cleanly as text, whose merged plan the engine (wasm, booted
// in Node) judges with something new. One side's `end` and the other's `depends` on one task are
// `task_overspecified`: the sync stops, blocked, until the text is fixed. A priority above the
// task's dependency's makes a `priority_inversion` warning: one tap accepts it and the merge
// commit goes. The base and the remote side are scheduled to count. Needs the built engine (npm
// run build:engine); skipped without it unless MERGE_ENGINE=1.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import { bootNodeEngine } from '../../../engine/golden/run-wasm.mjs';
import { ROOT } from '../../../tests/grammar/corpus';
import { edited, PLAN } from './merge-testing';
import { DIR, remoteTexts, syncRig, type Device, type Judge } from './sync-testing';

const ENGINE = path.join(ROOT, 'public/engine/manifest.json');
const REQUIRED = process.env['MERGE_ENGINE'] === '1';

interface Engine {
	schedule(req: {
		files: Record<string, string>;
		entry: string;
		revision: number;
		options: Record<string, never>;
	}): ScheduleResult;
}

let engine: Engine;
let revision = 0;
const judge: Judge = (files, entry) => {
	const r = engine.schedule({ files: { ...files }, entry, revision: ++revision, options: {} });
	return { ok: r.ok, messages: r.messages };
};

const opened: Device[] = [];
afterEach(() => {
	for (const d of opened.splice(0)) d.dispose();
});

async function setup(files: Record<string, string>, online = true) {
	const r = await syncRig(files, 'github');
	let on = online;
	const d = await r.device({ judge, online: () => on });
	opened.push(d);
	const push = (f: Record<string, string>) =>
		r.gh!.gh.commit('octo/plans', {
			files: Object.fromEntries(Object.entries(f).map(([p, t]) => [`${DIR}/${p}`, t])),
		});
	return { r, d, push, goOnline: () => (on = true) };
}

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('needs review on the engine (26)', () => {
	// Every run is a real schedule (about a second each under load): no test's default 5 s.
	vi.setConfig({ testTimeout: 60_000 });
	beforeAll(async () => {
		engine = (await bootNodeEngine({ log: () => {} })) as Engine;
	}, 120_000);

	it("blocks one side's end with the other's depends (task_overspecified) until fixed", async () => {
		const ours = PLAN['plan.tjp'].replace('  effort 3d\n', '  effort 3d\n  end 2027-02-01\n');
		const theirs = edited(PLAN, { type: 'addDepends', task: 'x', target: 't' })['plan.tjp']!;
		for (const side of [PLAN['plan.tjp'], ours, theirs]) {
			expect(judge({ ...PLAN, 'plan.tjp': side }, 'plan.tjp').ok).toBe(true);
		}
		const { r, d, push } = await setup({ ...PLAN });
		d.type('plan.tjp', '  effort 3d\n', '  effort 3d\n  end 2027-02-01\n');
		d.type('more.tji', 'effort 1d', 'effort 2d');
		push({ 'plan.tjp': theirs });
		const o = await d.c.sync();
		expect(o.kind).toBe('blocked');
		expect(d.c.review?.messages.map((m) => m.messageId)).toContain('task_overspecified');
		expect(d.c.status.kind).toBe('blocked');
		expect(d.runner.others).toBe(2);
		expect((await d.c.save({ anyway: true })).kind).toBe('blocked');
		// The person removes the dependency in the text: the commit goes.
		d.type('plan.tjp', '  depends !t\n', '');
		expect(await d.c.save()).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(remoteTexts(r)).toEqual(d.texts());
		expect(judge(remoteTexts(r), 'plan.tjp').ok).toBe(true);
	});

	it('holds a new priority_inversion warning for one tap, then commits the merge', async () => {
		const H = 'project demo "Demo" 2027-01-04 +3m\nresource dev "Dev"\n';
		const T = 'task t "T" {\n  effort 2d\n  allocate dev\n  priority 100\n}\n';
		const Y = 'task y "Y" {\n  effort 3d\n  allocate dev\n  end 2027-01-22\n}\n';
		const X = (extra: string) => `task x "X" {\n  effort 10d\n  allocate dev\n${extra}}\n`;
		const { r, d, push, goOnline } = await setup({ 'plan.tjp': H + T + Y + X('') }, false);
		d.type(
			'plan.tjp',
			'effort 10d\n  allocate dev\n',
			'effort 10d\n  allocate dev\n  priority 900\n',
		);
		expect((await d.c.save({ message: 'Raise X' })).kind).toBe('queued');
		push({ 'plan.tjp': H + T + Y + X('  depends !t\n') });
		goOnline();
		const o = await d.c.sync();
		expect(o.kind).toBe('review');
		if (o.kind !== 'review') return;
		expect(o.review.messages.map((m) => m.messageId)).toEqual(['priority_inversion']);
		expect(o.review.blocks).toBe(false);
		expect(d.c.status).toEqual({ kind: 'review', warnings: 1 });
		const done = await d.c.save({ anyway: true });
		expect(done).toMatchObject({ kind: 'synced', pushed: 1 });
		const repo = r.gh!.gh.repo('octo/plans');
		const merge = repo.commit(r.gh!.gh.head('octo/plans')!)!;
		expect(merge.parents).toHaveLength(2);
		expect(repo.commit(merge.parents[0]!)!.message).toBe('Raise X');
		expect(remoteTexts(r)['plan.tjp']).toBe(H + T + Y + X('  priority 900\n  depends !t\n'));
		expect(d.c.status.kind).toBe('saved');
	});
});
