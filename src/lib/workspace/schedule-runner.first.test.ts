// SPDX-License-Identifier: GPL-2.0-or-later
// The start run's answer from the last-schedule cache (ADR-0015 #8; run-types.ts
// `ScheduleRunnerOptions.first`, T28b): a hit is shown as an engine result and recorded `cached`
// with no timings, never reaching the client; a miss, a rejection, a throw or no answer within
// FIRST_WAIT_MS of the engine being ready sends the very request `first` saw (it waits while the
// engine boots); an edit while it waits makes a miss
// `superseded` and a hit an older result; a disposed runner sends nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduleRequest, ScheduleResult } from '../../engine/protocol';
import { createScheduleRunner, FIRST_WAIT_MS, type ScheduleRunner } from './schedule-runner';
import { FakeEngineClient, flush, message, result } from './testing/fake-engine-client';
import { IdleQueue } from './testing/idle-queue';
import { applyEdit, PLAN, sliceOf, TASKS, typeInto } from './testing/runner-fixture';
import { createWorkspace, type Workspace } from './workspace';

let ws: Workspace;
let client: FakeEngineClient;
let runner: ScheduleRunner | null;
let idle: IdleQueue;
/** What `first` was asked, in order. */
let asked: ScheduleRequest[];
/** Settles the pending `first` call. */
let answer: (r: ScheduleResult | null) => void;
let fail: (e: unknown) => void;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
	vi.setSystemTime(Date.parse('2026-12-17T09:15:00Z'));
	ws = createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': PLAN } });
	client = new FakeEngineClient();
	idle = new IdleQueue();
	asked = [];
	runner = null;
});

afterEach(() => {
	runner?.dispose();
	vi.useRealTimers();
});

/** `first` that waits for the test's `answer` or `fail`. */
function first(request: ScheduleRequest): Promise<ScheduleResult | null> {
	asked.push(request);
	return new Promise((resolve, reject) => {
		answer = resolve;
		fail = reject;
	});
}

function start(f: typeof first | undefined = first, runAtStart?: boolean): ScheduleRunner {
	const r = createScheduleRunner({
		workspace: ws,
		client,
		timers: idle.timers,
		...(f && { first: f }),
		...(runAtStart !== undefined && { runAtStart }),
	});
	runner = r;
	return r;
}

/** An earlier run's result for `PLAN`, as the cache keeps it: another revision, its own timings. */
function stored(over: Partial<ScheduleResult> = {}): ScheduleResult {
	return result(41, {
		ok: false,
		tasks: TASKS,
		messages: [message('error', 7, 'Bad effort')],
		timings: { writeFsMs: 9, parseMs: 9, scheduleMs: 9, serializeMs: 9, totalMs: 36 },
		...over,
	});
}

/** Lets the answer settle and shows what waits. */
async function shown(): Promise<void> {
	await flush();
	idle.run();
}

const textOf = (d: { from: number; to: number } | undefined): string =>
	sliceOf(ws, d ?? { from: 0, to: 0 });

describe('a hit', () => {
	it('is shown as an engine result and recorded cached, with no timings, never sent', async () => {
		const r = start();
		expect(asked).toHaveLength(1);
		expect(asked[0]).toMatchObject({ revision: 1, entry: 'plan.tjp', files: { 'plan.tjp': PLAN } });
		expect(r.state).toMatchObject({ pending: true, status: 'scheduling', latest: null });
		answer(stored());
		await shown();
		expect(client.requests).toEqual([]);
		const s = r.state;
		expect(s).toMatchObject({ pending: false, status: 'errors', version: 0, timings: null });
		expect(s.latest).toMatchObject({
			revision: 1,
			workspaceVersion: 0,
			latest: true,
			cached: true,
		});
		expect(s.latest?.timings).toBeNull();
		// The revision mapping: the start run's revision, never the stored one.
		expect(s.latest?.result.revision).toBe(1);
		expect(s.diagnostics).toHaveLength(1);
		expect(textOf(s.diagnostics[0])).toBe('effort 2d');
	});

	it('takes its revision from the client sequence, and the next edit sends the next one', async () => {
		const other = createScheduleRunner({ workspace: ws, client, timers: idle.timers });
		other.dispose();
		const r = start();
		expect(asked[0]?.revision).toBe(2);
		answer(stored());
		await shown();
		expect(r.state.latest?.revision).toBe(2);
		applyEdit(ws, 'setAttr', 'effort 2d', 'effort 3d');
		expect(client.requests.map((q) => q.revision)).toEqual([1, 3]);
		expect(client.lastRequest.files['plan.tjp']).toContain('effort 3d');
		// The engine's result brings the timings back.
		client.done(3, { tasks: TASKS });
		await shown();
		expect(r.state.latest).toMatchObject({ revision: 3, latest: true });
		expect(r.state.latest?.cached).toBeUndefined();
		expect(r.state.timings).toMatchObject({ engine: { totalMs: 7 }, sentAt: Date.now() });
	});

	it('lands in the snapshot that was hashed, mapped through typing done meanwhile', async () => {
		const r = start();
		typeInto(ws, '# typed while the cache answered\n');
		answer(stored());
		await shown();
		const [d] = r.state.diagnostics;
		expect(d).toMatchObject({ line: 8, stale: true, revision: 1 });
		expect(textOf(d)).toBe('effort 2d');
		// Typing still debounces its own run.
		expect(client.requests).toEqual([]);
		vi.advanceTimersByTime(300);
		expect(client.requests.map((q) => q.revision)).toEqual([2]);
	});

	it('is an older result (latest false) when an edit sent a newer run meanwhile', async () => {
		const r = start();
		applyEdit(ws, 'setAttr', 'effort 2d', 'effort 3d');
		expect(client.requests.map((q) => q.revision)).toEqual([2]);
		answer(stored());
		await shown();
		expect(r.state.latest).toMatchObject({ revision: 1, latest: false, cached: true });
		expect(r.state).toMatchObject({ pending: true, status: 'scheduling' });
		client.done(2, { tasks: TASKS });
		await shown();
		expect(r.state.latest).toMatchObject({ revision: 2, latest: true });
		expect(r.state.status).toBe('ok');
	});

	it('is ignored when it comes after a newer result', async () => {
		const r = start();
		applyEdit(ws, 'setAttr', 'effort 2d', 'effort 3d');
		client.done(2, { tasks: TASKS });
		await shown();
		answer(stored());
		await shown();
		expect(r.state.latest).toMatchObject({ revision: 2 });
		expect(r.state.latest?.cached).toBeUndefined();
	});

	it("answers `checked` for the version it was asked for, with that snapshot's text", async () => {
		const r = start();
		const check = r.checked(0);
		answer(stored({ ok: true, messages: [] }));
		await shown();
		const c = await check;
		expect(c).toMatchObject({ version: 0, ok: true, failure: null });
		expect(c?.record?.cached).toBe(true);
		expect(c?.snapshot.files.get('plan.tjp')?.text.toString()).toBe(PLAN);
		expect(client.requests).toEqual([]);
	});
});

describe('a miss', () => {
	it('sends the very request `first` saw, its round trip starting then', async () => {
		const r = start();
		vi.advanceTimersByTime(120);
		answer(null);
		await flush();
		expect(client.requests).toEqual(asked);
		client.done(1, { tasks: TASKS });
		await shown();
		expect(r.state.latest?.cached).toBeUndefined();
		expect(r.state.timings?.sentAt).toBe(Date.now());
	});

	it('sends on a rejection, on a throw, and after FIRST_WAIT_MS with no answer', async () => {
		start();
		fail(new Error('database hangs'));
		await flush();
		expect(client.requests.map((q) => q.revision)).toEqual([1]);
		runner?.dispose();

		start(() => {
			throw new Error('no chunk');
		});
		await flush();
		expect(client.requests.map((q) => q.revision)).toEqual([1, 2]);
		runner?.dispose();

		const r = start();
		await flush();
		vi.advanceTimersByTime(FIRST_WAIT_MS - 1);
		await flush();
		expect(client.requests.map((q) => q.revision)).toEqual([1, 2]);
		vi.advanceTimersByTime(1);
		await flush();
		expect(client.requests.map((q) => q.revision)).toEqual([1, 2, 3]);
		// A late answer is dropped.
		answer(stored());
		await shown();
		expect(r.state.latest).toBeNull();
		expect(r.state.pending).toBe(true);
	});

	it('waits while the engine boots, then FIRST_WAIT_MS; a boot failure counts as ready', async () => {
		const versions = await client.ready();
		let booted: () => void = () => undefined;
		client.ready = () => new Promise((resolve) => (booted = () => resolve(versions)));
		const r = start();
		vi.advanceTimersByTime(FIRST_WAIT_MS * 20);
		await flush();
		expect(client.requests).toEqual([]);
		// An answer while it boots is used, however late.
		answer(stored());
		await shown();
		expect(r.state.latest).toMatchObject({ revision: 1, cached: true });
		runner?.dispose();

		start();
		vi.advanceTimersByTime(FIRST_WAIT_MS * 20);
		booted();
		await flush();
		vi.advanceTimersByTime(FIRST_WAIT_MS - 1);
		await flush();
		expect(client.requests).toEqual([]);
		vi.advanceTimersByTime(1);
		await flush();
		expect(client.requests.map((q) => q.revision)).toEqual([2]);
		runner?.dispose();

		client.ready = () => Promise.reject(new Error('cannot boot'));
		start();
		await flush();
		vi.advanceTimersByTime(FIRST_WAIT_MS);
		await flush();
		expect(client.requests.map((q) => q.revision)).toEqual([2, 3]);
	});

	it('arms no wait once answered: a hit before the engine is ready sends nothing after it', async () => {
		const versions = await client.ready();
		let booted: () => void = () => undefined;
		client.ready = () => new Promise((resolve) => (booted = () => resolve(versions)));
		const r = start();
		answer(stored());
		await shown();
		booted();
		await flush();
		vi.advanceTimersByTime(FIRST_WAIT_MS * 2);
		await flush();
		expect(client.requests).toEqual([]);
		expect(r.state.latest).toMatchObject({ revision: 1, cached: true });
	});

	it('counts a ready() that throws as ready: a miss after FIRST_WAIT_MS', async () => {
		client.ready = () => {
			throw new Error('no worker');
		};
		start();
		vi.advanceTimersByTime(FIRST_WAIT_MS - 1);
		await flush();
		expect(client.requests).toEqual([]);
		vi.advanceTimersByTime(1);
		await flush();
		expect(client.requests.map((q) => q.revision)).toEqual([1]);
	});

	it('settles superseded, never sent, when an edit sent a newer run meanwhile', async () => {
		const r = start();
		applyEdit(ws, 'setAttr', 'effort 2d', 'effort 3d');
		answer(null);
		await flush();
		expect(client.requests.map((q) => q.revision)).toEqual([2]);
		client.done(2, { tasks: TASKS });
		await shown();
		expect(r.state).toMatchObject({ pending: false, status: 'ok' });
		expect(r.state.latest).toMatchObject({ revision: 2, workspaceVersion: 1 });
	});
});

describe('while it waits', () => {
	it('counts as open: pending, `changed` sends nothing at the same version, others wait', async () => {
		const r = start();
		expect(r.state.pending).toBe(true);
		r.changed('now');
		expect(client.requests).toEqual([]);
		let other: ScheduleResult | null | undefined;
		void r.scheduleOther({ 'plan.tjp': PLAN }, 'plan.tjp').then((x) => (other = x));
		await flush();
		expect(client.requests).toEqual([]);
		answer(stored());
		await shown();
		// The start run settled: the other text goes now.
		expect(client.requests.map((q) => q.revision)).toEqual([2]);
		client.done(2);
		await flush();
		expect(other?.revision).toBe(2);
	});

	it('drops the answer and sends nothing once disposed', async () => {
		const r = start();
		const seen: unknown[] = [];
		r.subscribe((s) => seen.push(s));
		r.dispose();
		runner = null;
		answer(null);
		await flush();
		vi.advanceTimersByTime(FIRST_WAIT_MS);
		await flush();
		expect(client.requests).toEqual([]);
		expect(seen).toHaveLength(1);
	});
});

describe('only the start run asks', () => {
	it('never without runAtStart, and never for a later run', async () => {
		start(first, false);
		expect(asked).toEqual([]);
		runner?.changed('now');
		expect(asked).toEqual([]);
		expect(client.requests.map((q) => q.revision)).toEqual([1]);
	});
});
