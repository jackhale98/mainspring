// SPDX-License-Identifier: GPL-2.0-or-later
// The runner's checks (run-types.ts `ScheduleChecker`, `OtherScheduler`; phase-4.md 6.5, 26; T7):
// `checked` answers with the run that covers a version and the exact snapshot it sent, waits for
// typing's debounce rather than sending, answers a failure or an engine that gave up, never
// rejects; `scheduleOther` never runs beside the runner's own work, is replaced and sent again
// when a workspace run comes while it waits, and never shows.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScheduleRunner, type ScheduleRunner } from './schedule-runner';
import { FakeEngineClient, flush, message } from './testing/fake-engine-client';
import { IdleQueue } from './testing/idle-queue';
import { applyEdit, PLAN, TASKS, typeInto } from './testing/runner-fixture';
import { createWorkspace, type Workspace } from './workspace';

let ws: Workspace;
let client: FakeEngineClient;
let runner: ScheduleRunner;
let idle: IdleQueue;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	ws = createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': PLAN } });
	client = new FakeEngineClient();
	idle = new IdleQueue();
	runner = createScheduleRunner({
		workspace: ws,
		client,
		timers: { ...idle.timers, now: () => 0 },
	});
});

afterEach(() => {
	runner.dispose();
	vi.useRealTimers();
});

/** Delivers `revision` and shows it (the result is shown in an idle task). */
async function deliver(revision: number, over: Parameters<FakeEngineClient['done']>[1] = {}) {
	client.done(revision, { tasks: TASKS, ...over });
	await flush();
	idle.run();
}

describe('checked (6.5)', () => {
	it('answers at once with the result that covers the version, and the snapshot it sent', async () => {
		await deliver(1);
		const c = await runner.checked(0);
		expect(c?.version).toBe(0);
		expect(c?.ok).toBe(true);
		expect(c?.snapshot.files.get('plan.tjp')?.text.toString()).toBe(PLAN);
		expect(c?.record?.revision).toBe(1);
		expect(client.requests).toHaveLength(1);
	});

	it('waits for the run of a newer version, never sending one of its own', async () => {
		await deliver(1);
		typeInto(ws, '# a\n');
		let got: Awaited<ReturnType<ScheduleRunner['checked']>> | undefined;
		void runner.checked(ws.snapshot().version).then((c) => (got = c));
		await flush();
		expect(got).toBeUndefined();
		// Typing waits for its debounce: still the one request.
		expect(client.requests).toHaveLength(1);
		vi.advanceTimersByTime(300);
		expect(client.requests).toHaveLength(2);
		await deliver(2);
		await flush();
		expect(got?.version).toBe(1);
		expect(got?.snapshot.files.get('plan.tjp')?.text.toString()).toBe(`# a\n${PLAN}`);
	});

	it('answers with a later version when the user typed meanwhile (the newer text is checked)', async () => {
		await deliver(1);
		applyEdit(ws, 'setAttr', '1d', '2d');
		const asked = ws.snapshot().version;
		const p = runner.checked(asked);
		applyEdit(ws, 'setAttr', '2d', '3d');
		client.supersede(2, 3);
		await deliver(3);
		const c = await p;
		expect(c?.version).toBe(asked + 1);
		expect(c?.snapshot.files.get('plan.tjp')?.text.toString()).toContain('effort 3d');
	});

	it('is not ok with an engine error, which it lists in the sent text', async () => {
		await deliver(1, { ok: false, messages: [message('error', 4, 'bad effort')] });
		const c = await runner.checked(0);
		expect(c?.ok).toBe(false);
		expect(c?.errors.map((d) => d.message)).toEqual(['bad effort']);
	});

	it('answers a failed run that covers the version, and an engine that gave up', async () => {
		client.fail(1);
		await flush();
		const c = await runner.checked(0);
		expect(c?.ok).toBe(false);
		expect(c?.record).toBeNull();
		expect(c?.failure?.kind).toBe('crash');
		typeInto(ws, '# b\n');
		const p = runner.checked(ws.snapshot().version);
		client.setState('failed');
		expect((await p)?.failure?.kind).toBe('internal');
	});

	it('answers null when aborted or disposed, and never rejects', async () => {
		const a = new AbortController();
		const p = runner.checked(0, a.signal);
		a.abort();
		expect(await p).toBeNull();
		const q = runner.checked(0);
		runner.dispose();
		expect(await q).toBeNull();
		expect(await runner.checked(0)).toBeNull();
	});
});

describe('scheduleOther (26)', () => {
	const OTHER = { 'plan.tjp': 'project q "Q" 2026-01-05 +1m\n' };

	it('waits while the runner has a run open, then sends one and gives its result unshown', async () => {
		const p = runner.scheduleOther(OTHER, 'plan.tjp');
		expect(client.requests).toHaveLength(1);
		await deliver(1);
		expect(client.requests).toHaveLength(2);
		expect(client.lastRequest.files).toEqual(OTHER);
		client.done(2, { messages: [message('warning', 1, 'w')] });
		const r = await p;
		expect(r?.messages.map((m) => m.text)).toEqual(['w']);
		expect(runner.state.latest?.revision).toBe(1);
	});

	it('is replaced by a workspace run while it waits, and sent again afterwards', async () => {
		await deliver(1);
		const p = runner.scheduleOther(OTHER, 'plan.tjp');
		expect(client.requests.map((r) => r.revision)).toEqual([1, 2]);
		applyEdit(ws, 'setAttr', '1d', '2d');
		client.supersede(2, 3);
		await flush();
		await deliver(3);
		expect(client.requests.map((r) => r.revision)).toEqual([1, 2, 3, 4]);
		client.done(4);
		expect((await p)?.revision).toBe(4);
		expect(runner.state.latest?.revision).toBe(3);
	});

	it('runs one at a time, oldest first; null on failure or abort', async () => {
		await deliver(1);
		const a = new AbortController();
		const p1 = runner.scheduleOther(OTHER, 'plan.tjp');
		const p2 = runner.scheduleOther(OTHER, 'plan.tjp', a.signal);
		const p3 = runner.scheduleOther(OTHER, 'plan.tjp');
		expect(client.open).toEqual([2]);
		a.abort();
		client.fail(2);
		expect(await p1).toBeNull();
		await flush();
		expect(await p2).toBeNull();
		expect(client.open).toEqual([3]);
		client.done(3);
		expect((await p3)?.revision).toBe(3);
	});
});
