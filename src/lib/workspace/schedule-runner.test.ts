// SPDX-License-Identifier: GPL-2.0-or-later
// Schedule runner (phase-1.md 6.8) against a fake EngineClient with fake timers: debounce and
// immediate runs, results and lastGood on errors, latest-wins interplay, stale mapping and hints
// on untouched lines only. Engine states and the store contract are in
// schedule-runner.states.test.ts, latest-wins through the real client in
// schedule-runner.client.test.ts, the real engine in schedule-runner.engine.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScheduleRunner, TYPING_PAUSE_MS, type ScheduleRunner } from './schedule-runner';
import type { ScheduleResult } from '../../engine/protocol';
import { FakeEngineClient, flush, message, result, task } from './testing/fake-engine-client';
import { IdleQueue } from './testing/idle-queue';
import { applyEdit, PLAN, sliceOf, TASKS, typeInto, type TypeAt } from './testing/runner-fixture';
import { createWorkspace, type Workspace } from './workspace';

let ws: Workspace;
let client: FakeEngineClient;
let runner: ScheduleRunner;
let idleTasks: IdleQueue;

function start(opts: { debounceMs?: number; runAtStart?: boolean } = {}): void {
	runner = createScheduleRunner({ workspace: ws, client, timers: idleTasks.timers, ...opts });
}

const type = (insert: string, at?: TypeAt): void => typeInto(ws, insert, at);
const apply = (intent: string, find: string, insert: string): void =>
	applyEdit(ws, intent, find, insert);
const textOf = (d: { from: number; to: number }): string => sliceOf(ws, d);
/** Lets the typing pause pass and the runner's idle tasks run. */
const idle = (): void => {
	vi.advanceTimersByTime(TYPING_PAUSE_MS);
	idleTasks.run();
};
/** Delivers settled outcomes, then runs the idle tasks that show them. */
const shown = async (): Promise<void> => {
	await flush();
	idleTasks.run();
};

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	ws = createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': PLAN } });
	client = new FakeEngineClient();
	idleTasks = new IdleQueue();
});

afterEach(() => {
	runner.dispose();
	vi.useRealTimers();
});

describe('runs', () => {
	it('schedules at start, then waits for 300 ms of quiet after typing', () => {
		start();
		expect(client.requests.map((r) => r.revision)).toEqual([1]);
		expect(runner.state).toMatchObject({ status: 'scheduling', pending: true, engine: 'idle' });
		type('# a\n');
		vi.advanceTimersByTime(299);
		type('# b\n');
		vi.advanceTimersByTime(299);
		expect(client.requests).toHaveLength(1);
		vi.advanceTimersByTime(1);
		expect(client.requests).toHaveLength(2);
		const r = client.lastRequest;
		expect(r).toEqual({
			files: { 'plan.tjp': `# b\n# a\n${PLAN}` },
			entry: 'plan.tjp',
			revision: 2,
		});
		expect('options' in r).toBe(false);
	});

	it('schedules format and intent edits at once, replacing a waiting debounce', () => {
		start({ runAtStart: false });
		expect(runner.state.status).toBe('idle');
		type('# a\n');
		apply('format', '  effort 1d', '\teffort 1d');
		expect(client.requests.map((r) => r.revision)).toEqual([1]);
		expect(client.lastRequest.files['plan.tjp']).toContain('\teffort 1d');
		vi.advanceTimersByTime(1000);
		expect(client.requests).toHaveLength(1);
		apply('setAttr', 'effort 2d', 'effort 3d');
		expect(client.requests).toHaveLength(2);
	});

	it('answers the text of the last answer itself: a baseline set', async () => {
		ws.addFile('plan.baselines.tji', '');
		start();
		expect(client.lastRequest.files).toEqual({ 'plan.tjp': PLAN });
		client.done(1, { tasks: TASKS });
		await shown();
		const { result: before } = runner.state.lastGood ?? {};
		const path = 'plan.baselines.tji';
		ws.apply({
			id: 'e1',
			intent: { type: 'setBaseline' },
			base: { [path]: ws.snapshot().files.get(path)?.version ?? 0 },
			changes: { [path]: ws.state(path).changes({ from: 0, insert: '# x\n' }) },
		});
		await shown();
		expect(client.requests).toHaveLength(1);
		expect(runner.state).toMatchObject({ status: 'ok', pending: false, version: 2 });
		expect(runner.state.lastGood?.result).toEqual({ ...before, revision: expect.any(Number) });
		type('# a\n');
		vi.advanceTimersByTime(300);
		expect(client.requests).toHaveLength(2);
	});

	it('makes no run for an empty file that nothing reads yet', async () => {
		start();
		client.done(1, { tasks: TASKS });
		await shown();
		ws.addFile('plan-bookings.tji', '');
		await shown();
		expect(client.requests).toHaveLength(1);
		expect(runner.state).toMatchObject({ status: 'ok', pending: false, version: 1 });
	});

	it('honours debounceMs and sends a version only once while it is open', () => {
		start({ debounceMs: 50 });
		runner.changed('now');
		expect(client.requests).toHaveLength(1);
		type('# a\n');
		vi.advanceTimersByTime(50);
		expect(client.requests).toHaveLength(2);
		runner.changed('typing');
		vi.advanceTimersByTime(50);
		expect(client.requests).toHaveLength(2);
	});

	it('continues the revisions of an earlier runner on the same client', async () => {
		start();
		client.done(1);
		await shown();
		runner.dispose();
		start();
		expect(client.requests.map((r) => r.revision)).toEqual([1, 2]);
	});

	it('reports a refused request as a failure', async () => {
		start({ runAtStart: false });
		// Someone else used a higher revision on this client.
		client.schedule({ files: {}, entry: 'x.tjp', revision: 99 }).catch(() => {});
		runner.changed('now');
		await flush();
		expect(runner.state.status).toBe('failed');
		expect(runner.state.failure?.error.kind).toBe('internal');
	});
});

describe('results', () => {
	it('publishes diagnostics, counts, hints, finish and timings', async () => {
		start();
		client.done(1, { ok: false, tasks: TASKS, messages: [message('error', 7, 'Bad effort')] });
		await shown();
		const s = runner.state;
		expect(s).toMatchObject({ status: 'errors', pending: false, outdated: false, version: 0 });
		expect(s.latest).toMatchObject({ revision: 1, workspaceVersion: 0, latest: true });
		expect(s.lastGood).toBeNull();
		expect(s.counts).toEqual({ errors: 1, warnings: 0, infos: 0 });
		const [d] = s.diagnostics;
		expect(d).toMatchObject({ source: 'engine', line: 7, revision: 1, stale: false });
		expect(textOf(d ?? { from: 0, to: 0 })).toBe('effort 2d');
		expect(s.hints.tasks.map((h) => [h.id, h.line])).toEqual([
			['t1', 3],
			['b', 6],
		]);
		expect(s.index.tasks.get('t1')?.idSource).toBe('engine');
		expect(s.finish).toBeNull();
		expect(s.timings?.engine.totalMs).toBe(7);
		expect(s.timings?.roundTripMs).toBeGreaterThanOrEqual(0);
		expect(s.timings?.processMs).toBeGreaterThanOrEqual(0);
		expect(s.timings?.longestTaskMs).toBeGreaterThanOrEqual(0);
		expect(s.timings?.shownMs).toBeGreaterThanOrEqual(0);
	});

	it('publishes the finish of a good result with the delta against the previous one', async () => {
		start();
		client.done(1, { tasks: TASKS });
		await shown();
		expect(runner.state).toMatchObject({ status: 'ok', outdated: false });
		expect(runner.state.finish).toMatchObject({
			minutes: 1500,
			date: '2026-01-06T01:00:00Z',
			delta: null,
			revision: 1,
		});
		apply('setAttr', 'effort 2d', 'effort 3d');
		client.done(2, { tasks: [task('t1', 3, 600), task('b', 6, 1980)] });
		await shown();
		expect(runner.state.finish).toMatchObject({ minutes: 1980, delta: 480, revision: 2 });
	});

	it('keeps the last good run on errors and failures, and marks it outdated', async () => {
		start();
		client.done(1, { tasks: TASKS });
		await shown();
		const good = runner.state.lastGood;
		apply('setAttr', 'effort 2d', 'effort x');
		client.done(2, { ok: false, messages: [message('error', 7)] });
		await shown();
		expect(runner.state).toMatchObject({ status: 'errors', outdated: true, lastGood: good });
		expect(runner.state.finish?.revision).toBe(1);
		expect(runner.state.latest?.revision).toBe(2);
		// Parsing stopped, so the result names no ids: the hints of run 1 stay.
		expect(runner.state.index.tasks.get('t1')?.idSource).toBe('engine');
		apply('setAttr', 'effort x', 'effort 2d');
		client.fail(3, { kind: 'timeout', message: 'slow' });
		await flush();
		expect(runner.state).toMatchObject({ status: 'failed', outdated: true, lastGood: good });
		expect(runner.state.failure).toMatchObject({
			revision: 3,
			error: { kind: 'timeout', message: 'slow' },
		});
	});
});

describe('the shown scenario (phase-5.md 5.5)', () => {
	const project = {
		...result(1).project!,
		scenarios: [
			{ id: 'plan', name: 'Plan', parent: null, active: true },
			{ id: 'actual', name: 'Actual', parent: 'plan', active: true },
		],
	};
	/** `b` ends at `plan` in the plan and at `actual` in the other. */
	const tasks = (plan: number, actual: number) => {
		const b = task('b', 6, plan);
		return [
			{ ...b, scenarios: { ...b.scenarios, actual: { ...b.scenarios['plan']!, end: actual } } },
		];
	};
	const good = async (n: number, of: Partial<ScheduleResult>): Promise<void> => {
		client.done(n, { project, ...of });
		await shown();
	};

	it('changes the results on show and those to come, and says no "later" for a switch', async () => {
		start();
		await good(1, { tasks: tasks(600, 900) });
		const before = runner.state;
		runner.show('actual');
		const s = runner.state;
		expect(s.finish).toMatchObject({ scenario: 'actual', minutes: 900, delta: null });
		// Another object, for whatever is kept per result.
		expect(s.lastGood?.result).not.toBe(before.lastGood?.result);
		expect(s.latest).toBe(s.lastGood);
		expect(client.open).toEqual([]);
		runner.show('actual');
		expect(runner.state).toBe(s);

		apply('setAttr', 'effort 2d', 'effort 3d');
		await good(2, { tasks: tasks(700, 1000) });
		expect(runner.state.finish).toMatchObject({ scenario: 'actual', minutes: 1000, delta: 100 });
		runner.show(null);
		expect(runner.state.finish).toMatchObject({ scenario: 'plan', minutes: 700, delta: null });
		expect(runner.state.lastGood?.result).not.toHaveProperty('shown');
	});

	it('keeps the choice while the scenario is gone, and over errors', async () => {
		start();
		runner.show('actual');
		await good(1, { tasks: tasks(600, 900) });
		apply('setAttr', 'effort 2d', 'effort 3d');
		await good(2, { project: { ...project, scenarios: project.scenarios.slice(0, 1) } });
		expect(runner.state.finish?.scenario ?? 'plan').toBe('plan');
		apply('setAttr', 'effort 3d', 'effort 4d');
		await good(3, { tasks: tasks(600, 950) });
		expect(runner.state.finish).toMatchObject({ scenario: 'actual', minutes: 950, delta: null });
		apply('setAttr', 'effort 4d', 'effort x');
		client.done(4, { ok: false, project, messages: [message('error', 7)] });
		await shown();
		expect(runner.state.latest).not.toBe(runner.state.lastGood);
		runner.show(null);
		expect(runner.state.finish).toMatchObject({ scenario: 'plan', minutes: 600 });
	});
});

describe('latest-wins interplay', () => {
	it('shows a result that arrives with latest false but stays scheduling', async () => {
		start();
		type('# a\n');
		vi.advanceTimersByTime(300);
		expect(client.open).toEqual([1, 2]);
		client.done(1, { tasks: TASKS, messages: [message('warning', 7)] });
		await shown();
		expect(runner.state).toMatchObject({ status: 'scheduling', pending: true });
		expect(runner.state.latest).toMatchObject({ revision: 1, latest: false });
		expect(runner.state.lastGood?.revision).toBe(1);
		expect(runner.state.diagnostics.map((d) => [d.line, d.stale])).toEqual([[8, true]]);
		client.done(2, { tasks: [task('t1', 4, 600), task('b', 7, 1500)] });
		await shown();
		expect(runner.state).toMatchObject({ status: 'ok', pending: false });
		expect(runner.state.diagnostics).toEqual([]);
	});

	it('ignores superseded runs and outcomes older than a handled result', async () => {
		start();
		type('# a\n');
		vi.advanceTimersByTime(300);
		type('# b\n');
		vi.advanceTimersByTime(300);
		client.supersede(2, 3);
		await shown();
		expect(runner.state.status).toBe('scheduling');
		client.done(3, { tasks: TASKS });
		await shown();
		client.done(1, { ok: false, messages: [message('error', 1)] });
		await shown();
		expect(runner.state.latest?.revision).toBe(3);
		expect(runner.state.status).toBe('ok');
	});

	it('stays scheduling when typing continues after the newest result', async () => {
		start();
		type('# a\n');
		client.done(1, { tasks: TASKS });
		await shown();
		expect(runner.state).toMatchObject({ status: 'scheduling', pending: true });
		vi.advanceTimersByTime(300);
		client.done(2, { tasks: TASKS });
		await shown();
		expect(runner.state.status).toBe('ok');
	});
});

describe('mapping through later edits', () => {
	it('maps engine diagnostics as stale until the next result replaces them', async () => {
		start();
		client.done(1, { ok: false, tasks: TASKS, messages: [message('error', 7)] });
		await shown();
		type('# new first line\n');
		const [d] = runner.state.diagnostics;
		expect(d).toMatchObject({ line: 8, stale: true, revision: 1 });
		expect(textOf(d ?? { from: 0, to: 0 })).toBe('effort 2d');
		expect(runner.state.status).toBe('scheduling');
		vi.advanceTimersByTime(300);
		client.done(2, { tasks: [task('t1', 4, 600), task('b', 7, 1500)] });
		await shown();
		expect(runner.state.diagnostics).toEqual([]);
	});

	it('places diagnostics in the sent text when edits happen during the run', async () => {
		start();
		type('# during the run\n');
		client.done(1, { ok: false, tasks: TASKS, messages: [message('error', 7)] });
		await shown();
		const [d] = runner.state.diagnostics;
		expect(d).toMatchObject({ line: 8, stale: true });
		expect(textOf(d ?? { from: 0, to: 0 })).toBe('effort 2d');
	});

	it('applies hints to untouched lines only, shifted by the edits since the run', async () => {
		start();
		client.done(1, { tasks: TASKS });
		await shown();
		type('# shift\n');
		// The index follows the text in an idle task.
		expect(runner.state).toMatchObject({ version: 1, indexVersion: 0 });
		idle();
		expect(runner.state).toMatchObject({ version: 1, indexVersion: 1 });
		expect(runner.state.hints.tasks.map((h) => [h.id, h.line])).toEqual([
			['t1', 4],
			['b', 7],
		]);
		expect(runner.state.index.tasks.get('t1')?.idSource).toBe('engine');
		// Enter at the end of the header line leaves the header as it was.
		type('\n  # note', { after: '"Macro task" {' });
		idle();
		expect(runner.state.index.tasks.get('t1')?.idSource).toBe('engine');
		type(' renamed', { after: '"Macro task' });
		idle();
		expect(runner.state.hints.tasks.map((h) => h.id)).toEqual(['b']);
		expect(runner.state.index.tasks.has('t1')).toBe(false);
		expect(runner.state.index.unresolved.length).toBeGreaterThan(0);
	});

	it('drops every hint once a macro definition changed', async () => {
		start();
		client.done(1, { tasks: TASKS });
		await shown();
		// `task ${tid}` reads as before, but now declares zz.
		type('z', { after: '[t1' });
		idle();
		expect(runner.state.hints).toEqual({ tasks: [], resources: [] });
		expect(runner.state.index.tasks.has('t1')).toBe(false);
		apply('setAttr', '[t1z]', '[zz]');
		idleTasks.run();
		expect(runner.state.indexVersion).toBe(runner.state.version);
		expect(runner.state.hints).toEqual({ tasks: [], resources: [] });
		expect(runner.state.index.tasks.has('t1')).toBe(false);
		expect(runner.state.index.tasks.get('b')?.idSource).toBe('text');
	});

	it('includes local syntax diagnostics at once, before any result', () => {
		start();
		type('task c "C" {\n', { line: 9 });
		expect(runner.state.counts.errors).toBeGreaterThan(0);
		expect(runner.state.diagnostics.every((d) => d.source !== 'engine')).toBe(true);
	});
});
