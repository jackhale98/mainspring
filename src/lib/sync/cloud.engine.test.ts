// SPDX-License-Identifier: GPL-2.0-or-later
// What a cloud plan holds back, on the real engine (phase-5.md "What holds a save back"; hold.ts): text
// that does not schedule stays here until it is fixed or the person sends it anyway; a plan that has the
// same error at the service already still saves itself; and a merge of two edits that each schedule, but
// not together, is never sent. Needs the built engine (npm run build:engine); skipped without it unless
// TJP_EDIT_ENGINE=1.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import { bootNodeEngine } from '../../../engine/golden/run-wasm.mjs';
import { ROOT } from '../../../tests/grammar/corpus';
import { FakeCloud } from './cloud-testing';
import { edited, PLAN } from './merge-testing';
import type { Device, Judge } from './sync-testing';

const ENGINE = path.join(ROOT, 'public/engine/manifest.json');
const REQUIRED = process.env['TJP_EDIT_ENGINE'] === '1';
const MAIN = 'plan.tjp';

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

async function rig(files: Record<string, string>) {
	const cloud = new FakeCloud(files);
	const { d } = await cloud.device('me', { judge });
	opened.push(d);
	return { cloud, d, itself: () => d.c.core.cloud!.saveItself() };
}

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('what is held back, on the engine', () => {
	vi.setConfig({ testTimeout: 60_000 });
	beforeAll(async () => {
		engine = (await bootNodeEngine({ log: () => {} })) as Engine;
	}, 120_000);

	it('half-typed text stays here until it is fixed', async () => {
		const { cloud, d, itself } = await rig({ ...PLAN });
		d.type(MAIN, '  effort 3d\n', '  effort 3d\n  depends !nob\n');
		expect((await itself()).kind).toBe('blocked');
		expect(d.c.status).toMatchObject({ kind: 'blocked' });
		expect(cloud.uploads).toEqual([]);
		d.type(MAIN, '  depends !nob\n', '');
		d.type(MAIN, '  effort 3d\n', '  effort 4d\n');
		expect((await itself()).kind).toBe('synced');
		expect(cloud.texts()).toEqual(d.texts());
	});

	it('the person can send it anyway, and from then on the plan saves itself with that error', async () => {
		const { cloud, d, itself } = await rig({ ...PLAN });
		d.type(MAIN, '  effort 3d\n', '  effort 3d\n  depends !nob\n');
		expect((await d.c.save()).kind).toBe('confirm');
		expect((await d.c.save({ anyway: true })).kind).toBe('synced');
		d.type('more.tji', 'effort 1d', 'effort 2d');
		expect((await itself()).kind).toBe('synced');
		expect(cloud.texts()).toEqual(d.texts());
	});

	it('a plan that is broken at the service already still saves itself', async () => {
		const broken = PLAN[MAIN].replace('  effort 3d\n', '  effort 3d\n  depends !nob\n');
		const { cloud, d, itself } = await rig({ ...PLAN, [MAIN]: broken });
		d.type('more.tji', 'effort 1d', 'effort 2d');
		expect((await itself()).kind).toBe('synced');
		expect(cloud.texts()['more.tji']).toContain('effort 2d');
	});

	it.each([
		['a task that is not there', '  depends !nob\n', '\n  depends !zzz'],
		['a syntax error', '  effo\n', '\n  effo'],
	])(
		'text that is held stays here when the text at the service breaks too: %s',
		async (_, mine, theirs) => {
			const { cloud, d, itself } = await rig({ ...PLAN });
			d.type(MAIN, '  effort 3d\n', `  effort 3d\n${mine}`);
			expect((await itself()).kind).toBe('blocked');
			cloud.put('more.tji', PLAN['more.tji'].replace('effort 1d', `effort 1d${theirs}`));
			expect((await d.c.sync()).kind).toBe('blocked');
			expect((await itself()).kind).toBe('blocked');
			expect(cloud.uploads).toEqual([]);
		},
	);

	it('a merge that does not schedule is never sent (task_overspecified)', async () => {
		const { cloud, d, itself } = await rig({ ...PLAN });
		d.type(MAIN, '  effort 3d\n', '  effort 3d\n  end 2027-02-01\n');
		cloud.put(MAIN, edited(PLAN, { type: 'addDepends', task: 'x', target: 't' })[MAIN]!);
		expect((await d.c.sync()).kind).toBe('blocked');
		expect((await itself()).kind).toBe('blocked');
		expect((await d.c.save({ anyway: true })).kind).toBe('blocked');
		expect(cloud.uploads).toEqual([]);
		d.type(MAIN, '  end 2027-02-01\n', '');
		d.type('more.tji', 'effort 1d', 'effort 2d');
		expect((await itself()).kind).toBe('synced');
		expect(cloud.texts()).toEqual(d.texts());
	});
});
