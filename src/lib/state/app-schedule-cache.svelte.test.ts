// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// The last-schedule cache in the app state (ADR-0015 #2, #8; storage/schedule-cache.ts "Who
// asks"): a sample's start run asks under `sample:<id>` and a hit is shown with nothing sent to the
// engine, a miss sends the run; the sample's text is written from `Keeping.opened`; a stored plan
// reopened asks under its id, and its owner tab writes under its id; the copy a sample's first
// change stores is written under the copy's id. The cache chunk is replaced by a fake that records
// what it is asked.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduleRequest, ScheduleResult } from '../../engine/protocol';
import { createLocalStore } from '../storage/local-store';
import { createAcquire } from '../storage/lock';
import type { CacheKey, ScheduleCache } from '../storage/schedule-cache';
import { fakeLocks } from '../storage/testing/fake-locks';
import { NEW_PLAN_ID, type Sample } from '../workspace/samples';
import { FakeEngineClient, flush, result } from '../workspace/testing/fake-engine-client';
import { AppState } from './app.svelte';
import type { ListedStorage } from './storage';

const fake = vi.hoisted(() => ({
	asked: [] as Array<{ plan: string; request: unknown }>,
	events: [] as string[],
	answer: null as unknown,
}));

vi.mock('../storage/schedule-cache', () => {
	const cache: ScheduleCache = {
		lookup: (plan: CacheKey, request: ScheduleRequest) => {
			fake.asked.push({ plan, request });
			return Promise.resolve(fake.answer as ScheduleResult | null);
		},
		keep: (plan: CacheKey) => {
			fake.events.push(`keep ${plan}`);
			return () => fake.events.push(`stop ${plan}`);
		},
		drop: (plan: CacheKey) => Promise.resolve(void fake.events.push(`drop ${plan}`)),
	};
	// Only `scheduleCache` is used by the app (a factory that awaited the original module could
	// hand a second import made meanwhile the original).
	return { scheduleCache: () => cache };
});

const PLAN = 'project p "P" 2026-01-05 +1m\ntask a "Alpha" { effort 1d }\n';
const ONE: Sample = {
	id: 'one' as Sample['id'],
	label: 'One',
	load: () => Promise.resolve({ entry: 'plan.tjp', files: { 'plan.tjp': PLAN } }),
};

function memory(): ListedStorage & Pick<Storage, 'removeItem'> {
	const data = new Map<string, string>();
	return {
		get length() {
			return data.size;
		},
		key: (i) => [...data.keys()][i] ?? null,
		getItem: (k) => data.get(k) ?? null,
		setItem: (k, v) => void data.set(k, v),
		removeItem: (k) => void data.delete(k),
	};
}

const factory = () => new IDBFactory();
let apps: AppState[];

beforeEach(() => {
	fake.asked = [];
	fake.events = [];
	fake.answer = null;
	apps = [];
});

afterEach(() => {
	for (const a of apps) a.dispose();
});

function browser(samples: readonly Sample[] = [ONE]) {
	const idb = factory();
	const prefs = memory();
	const locks = fakeLocks();
	const tab = () => {
		const client = new FakeEngineClient();
		const app = new AppState({
			client,
			samples,
			confirm: () => true,
			keyTarget: null,
			initial: null,
			prefs,
			store: createLocalStore({ indexedDB: idb, marker: prefs }),
			acquire: createAcquire({ locks, handoverMs: 200 }),
		});
		apps.push(app);
		return { app, client };
	};
	return { tab };
}

async function until(ok: () => boolean): Promise<void> {
	await vi.waitFor(() => expect(ok()).toBe(true));
}

describe('a sample (ADR-0015 #2)', () => {
	it('is answered from the cache under sample:<id>, with nothing sent to the engine', async () => {
		fake.answer = result(5, { tasks: [] });
		const { app, client } = browser().tab();
		await until(() => app.run?.latest !== null && app.run?.latest !== undefined);
		expect(fake.asked).toHaveLength(1);
		expect(fake.asked[0]).toMatchObject({
			plan: 'sample:one',
			request: { entry: 'plan.tjp', files: { 'plan.tjp': PLAN } },
		});
		expect(client.requests).toEqual([]);
		expect(app.run?.latest).toMatchObject({ cached: true, timings: null });
		await until(() => fake.events.includes('keep sample:one'));
	});

	it('sends the start run on a miss', async () => {
		const { app, client } = browser().tab();
		await until(() => client.requests.length === 1);
		expect(fake.asked.map((a) => a.plan)).toEqual(['sample:one']);
		expect(client.requests[0]).toEqual(fake.asked[0]?.request);
		client.done(client.requests[0]!.revision);
		await until(() => app.run?.latest?.cached === undefined && app.run?.latest !== null);
	});

	it('neither asks nor writes for the new-plan id (review, 2026-12-17)', async () => {
		const { app, client } = browser([{ ...ONE, id: NEW_PLAN_ID }]).tab();
		await until(() => client.requests.length === 1);
		client.done(client.requests[0]!.revision);
		await until(() => app.run?.latest !== null && app.run?.latest !== undefined);
		// The chunk's import settles first: the writer would have started by now.
		await import('../storage/schedule-cache');
		await flush();
		expect(fake.asked).toEqual([]);
		expect(fake.events).toEqual([]);
	});
});

describe('a stored plan (ADR-0015 #2, #8)', () => {
	it("asks under its id when reopened, and the owner tab writes under the copy's id", async () => {
		const b = browser();
		const first = b.tab();
		await until(() => first.client.requests.length === 1);
		first.client.done(first.client.requests[0]!.revision);
		await flush();
		// The first change stores the sample's copy; its writer starts under the copy's id.
		first.app.workspace?.commit(
			'plan.tjp',
			first.app.workspace.state('plan.tjp').update({ changes: { from: 0, insert: '# 1\n' } }),
			'typing',
		);
		await until(() => first.app.storedId !== null);
		const id = first.app.storedId!;
		await until(() => fake.events.includes(`keep ${id}`));
		await first.app.flush();
		first.app.dispose();
		apps = apps.filter((a) => a !== first.app);
		expect(fake.events).toContain('stop sample:one');
		expect(fake.events).toContain(`stop ${id}`);

		// A reload opens the stored plan: its start run asks under its id.
		fake.events = [];
		const again = b.tab();
		await until(() => fake.asked.some((a) => a.plan === id));
		await until(() => again.client.requests.length === 1);
		expect(again.client.requests[0]?.files['plan.tjp']).toBe(`# 1\n${PLAN}`);
		await until(() => fake.events.includes(`keep ${id}`));
		expect(fake.events).not.toContain('keep sample:one');
	});
});
