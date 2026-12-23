// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// One import's course (import-state.svelte.ts). The file to the open plan is tests/e2e/import-project.spec.ts.
import { afterEach, expect, it, vi } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import type { ImportResult } from '../../lib/import/msproject/client';
import type { Imported } from '../../lib/import/msproject/types';
import { ImportState, type ImportHost } from './import-state.svelte';

const plan = {
	name: 'Office move',
	entry: 'plan.tjp',
	files: new Map([
		['plan.tjp', 'project p'],
		['plan.baselines.tji', '# b'],
	]),
	notes: [
		{ kind: 'lead', count: 1, names: ['A > B'] },
		{ kind: 'split', count: 2, names: ['A'] },
		{ kind: 'start-to-finish', count: 1, names: ['B > C'] },
	],
	tasks: 3,
	people: 1,
	dates: [],
} as unknown as Imported;
const file = { size: 1, arrayBuffer: async () => new ArrayBuffer(1) };
const scheduled = {
	ok: true,
	project: { start: '2026-03-02-00:00-+0000', workingTime: [], scenarios: [] },
	tasks: [],
} as unknown as ScheduleResult;

function rig(result: ScheduleResult | null = scheduled) {
	const host = {
		scheduleOther: vi.fn(async () => result),
		openFiles: vi.fn(async () => true),
	} satisfies ImportHost;
	const im = new ImportState(host);
	stop = () => im.stop();
	return { host, im };
}
let stop = (): void => undefined;
afterEach(() => stop());
const read = (r: ImportResult | null) => async () => r;

it('reads, schedules beside the open plan, and lists the notes in the order of the report', async () => {
	const { host, im } = rig();
	await im.read(file, null, read({ ok: true, plan }));
	expect(im.phase).toEqual({ kind: 'ready', plan });
	expect(host.scheduleOther.mock.calls[0]?.slice(0, 2)).toEqual([
		{ 'plan.tjp': 'project p', 'plan.baselines.tji': '# b' },
		'plan.tjp',
	]);
	expect(im.dates).toEqual([]);
	expect(im.left.map((n) => n.kind)).toEqual(['start-to-finish', 'split']);
	expect(im.changed.map((n) => n.kind)).toEqual(['lead']);
	expect(host.openFiles).not.toHaveBeenCalled();
});

it('says so when the engine has no schedule for the plan', async () => {
	for (const r of [null, { ...scheduled, ok: false }]) {
		const { im } = rig(r);
		await im.read(file, null, read({ ok: true, plan }));
		expect(im.dates).toBe('unscheduled');
	}
});

it('keeps the reason of a file that is no plan, and opens nothing', async () => {
	const { host, im } = rig();
	await im.read(file, null, read({ ok: false, reason: 'mpp' }));
	expect(im.phase).toEqual({ kind: 'failed', reason: 'mpp' });
	expect(await im.open()).toBe(false);
	expect(host.openFiles).not.toHaveBeenCalled();
});

it('drops a file that another one replaced', async () => {
	const { im } = rig();
	let answer = (_: ImportResult): void => undefined;
	const first = im.read(file, null, () => new Promise((r) => (answer = r)));
	await im.read(file, null, read({ ok: true, plan }));
	answer({ ok: false, reason: 'empty' });
	await first;
	expect(im.phase.kind).toBe('ready');
});

it("opens the plan's files under the project's name, once", async () => {
	const { host, im } = rig();
	await im.read(file, null, read({ ok: true, plan }));
	const [a, b] = await Promise.all([im.open(), im.open()]);
	expect([a, b]).toEqual([true, false]);
	expect(host.openFiles).toHaveBeenCalledTimes(1);
	const [files, o] = host.openFiles.mock.calls[0] as unknown as [File[], { name: string }];
	expect(files.map((f) => f.name)).toEqual(['plan.tjp', 'plan.baselines.tji']);
	expect(o).toEqual({ name: 'Office move' });
});
