// SPDX-License-Identifier: GPL-2.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FromWorker } from './protocol';
import { DISPOSED_ERROR } from './queue';
import { createReportsClient, type ReportsClient } from './reports-client';
import type { ReportMade, ReportsOpened } from './reports-protocol';
import { FakeWorker, FakeWorkerFactory, VERSIONS } from './testing/fake-worker';

const plan = { files: { 'plan.tjp': 'x' }, entry: 'plan.tjp' };
const opened: ReportsOpened = { ok: true, reports: [], names: [], messages: [], ms: 1 };
const made: ReportMade = { files: [], messages: [], ms: 1 };

let factory: FakeWorkerFactory;
let client: ReportsClient;
const worker = (): FakeWorker => factory.current;
const say = (message: FromWorker): void => worker().emit(message);
const ready = (): void => say({ type: 'ready', versions: VERSIONS, bootMs: 1 });

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	factory = new FakeWorkerFactory();
	client = createReportsClient({ transport: factory.create, timeoutMs: 1_000, bootTimeoutMs: 5_000 });
});
afterEach(() => {
	client.dispose();
	vi.useRealTimers();
});

describe('createReportsClient', () => {
	it('asks at once, also before the worker is ready, and answers each request by its id', async () => {
		const open = client.open(plan);
		const one = client.make({ report: 'a' });
		expect(worker().posted).toEqual([
			{ type: 'reports', id: 1, request: plan },
			{ type: 'report', id: 2, request: { report: 'a' } },
		]);
		ready();
		say({ type: 'reports', id: 1, result: opened });
		say({ type: 'report', id: 2, result: made });
		expect(await open).toBe(opened);
		expect(await one).toBe(made);
	});

	it('fails one request and keeps the worker', async () => {
		ready();
		const bad = client.make({ report: 'gone' });
		const error = { kind: 'invalid-request', message: 'no report gone' } as const;
		say({ type: 'failed', id: 1, error });
		await expect(bad).rejects.toMatchObject({ error });
		expect(client.ended).toBe(false);
		const next = client.make({ report: 'a' });
		say({ type: 'report', id: 2, result: made });
		expect(await next).toBe(made);
	});

	it('fails every open request and ends when the engine breaks', async () => {
		ready();
		const both = Promise.allSettled([client.open(plan), client.make({ report: 'a' })]);
		say({ type: 'failed', id: 1, error: { kind: 'crash', message: 'out of memory' } });
		expect((await both).map((r) => r.status === 'rejected' && r.reason.error.kind)).toEqual(['crash', 'crash']);
		expect(worker().terminated).toBe(true);
		expect(client.ended).toBe(true);
		await expect(client.open(plan)).rejects.toMatchObject({ error: { kind: 'crash' } });
	});

	it('waits as long as the worker shows progress, and no longer than the limit without', async () => {
		ready();
		const slow = client.make({ report: 'a' });
		for (let i = 0; i < 5; i++) {
			vi.advanceTimersByTime(900);
			say({ type: 'progress' });
		}
		expect(client.ended).toBe(false);
		vi.advanceTimersByTime(1_001);
		await expect(slow).rejects.toMatchObject({ error: { kind: 'timeout' } });
	});

	it('does not count idle time, nor the start of the worker, against a report', () => {
		void client.open(plan).catch(() => {});
		vi.advanceTimersByTime(4_000);
		expect(client.ended).toBe(false);
		ready();
		say({ type: 'reports', id: 1, result: opened });
		vi.advanceTimersByTime(60_000);
		expect(client.ended).toBe(false);
	});

	it('gives up when the worker does not start', async () => {
		const open = client.open(plan);
		vi.advanceTimersByTime(5_001);
		await expect(open).rejects.toMatchObject({ error: { kind: 'boot' } });
	});

	it('dispose ends the worker: cancelling a report is this and a new client', async () => {
		ready();
		const open = client.open(plan);
		client.dispose();
		expect(worker().terminated).toBe(true);
		await expect(open).rejects.toMatchObject({ error: DISPOSED_ERROR });
	});

	it('a worker that cannot be created rejects instead of throwing', async () => {
		const broken = createReportsClient({
			transport: () => {
				throw new Error('blocked');
			},
		});
		await expect(broken.open(plan)).rejects.toMatchObject({ error: { kind: 'boot', detail: 'Error: blocked' } });
	});
});
