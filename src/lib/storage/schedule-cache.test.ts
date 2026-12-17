// SPDX-License-Identifier: GPL-2.0-or-later
// The last-schedule cache's contract (ADR-0015; phase-4.md 35.1, T28a): compile checks of the
// interface (`npm run typecheck` enforces them), the two kinds of key, and the structured-clone
// rule on an entry; then its rules (T28b): the text key, the clock rule, the day rule in two time
// zones and the off switches. Lookups, writes, limits and quota are in schedule-cache.keep.test.ts,
// the database in schedule-cache-db.test.ts, the property test in schedule-cache.property.test.ts.
import { createHash } from 'node:crypto';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { ScheduleRequest, ScheduleResult, WorkspacePath } from '../../engine/protocol';
import { makeResult } from '../../engine/testing/fake-worker';
import { result } from '../workspace/testing/fake-engine-client';
import type { ScheduleRunner } from '../workspace/run-types';
import type { Workspace } from '../workspace/workspace';
import type {
	CacheIdentity,
	CacheKey,
	CachedSchedule,
	CreateScheduleCacheFn,
	IsClockBoundFn,
	ReusableFn,
	SampleCacheKey,
	ScheduleCache,
	ScheduleCacheOptions,
	SharedScheduleCacheFn,
	TextKeyFn,
} from './schedule-cache';
import { createScheduleCache, isClockBound, reusable, textKey } from './schedule-cache';
import { isWorkspaceId, type WorkspaceId } from './types';

describe('keys (ADR-0015 #2, #7)', () => {
	it('keeps stored plans and samples apart: a sample key is never a WorkspaceId', () => {
		const tutorial: SampleCacheKey = 'sample:upstream-tutorial';
		const keys: CacheKey[] = [tutorial, 'sample:fedora-res', crypto.randomUUID()];
		expect(keys.map(isWorkspaceId)).toEqual([false, false, true]);
		expectTypeOf<WorkspaceId>().toMatchTypeOf<CacheKey>();
		// A plan made in the app is no sample.
		expectTypeOf<'sample:new'>().not.toMatchTypeOf<SampleCacheKey>();
		expectTypeOf<'upstream-tutorial'>().not.toMatchTypeOf<SampleCacheKey>();
	});
});

describe('entries (ADR-0015 #4, #5, #7)', () => {
	it('has exactly the fields of the decision, as plain data', () => {
		const id: CacheIdentity = { build: '3f2a91bc-202612171402', host: 'Mozilla/5.0' };
		const e: CachedSchedule = {
			v: 1,
			text: 'a'.repeat(64),
			...id,
			ranFrom: Date.parse('2026-12-17T08:58:00Z'),
			clock: true,
			result: makeResult(3),
		};
		expect(structuredClone(e)).toEqual(e);
		expectTypeOf<keyof CachedSchedule>().toEqualTypeOf<
			'v' | 'text' | 'build' | 'host' | 'ranFrom' | 'clock' | 'result'
		>();
		expectTypeOf<keyof CacheIdentity>().toEqualTypeOf<'build' | 'host'>();
		expectTypeOf<CachedSchedule['v']>().toEqualTypeOf<1>();
	});
});

describe('the functions T28b implements', () => {
	it('fixes their signatures', () => {
		expectTypeOf<TextKeyFn>().toEqualTypeOf<
			(request: Pick<ScheduleRequest, 'files' | 'entry'>) => Promise<string>
		>();
		// A whole request fits: the key reads only its text.
		expectTypeOf<ScheduleRequest>().toMatchTypeOf<Parameters<TextKeyFn>[0]>();
		expectTypeOf<IsClockBoundFn>().toEqualTypeOf<
			(
				result: ScheduleResult,
				files: Readonly<Record<WorkspacePath, string>>,
				ranFrom: number,
				seenAt: number,
			) => boolean
		>();
		expectTypeOf<ReusableFn>().toEqualTypeOf<
			(e: CachedSchedule, id: CacheIdentity, text: string, now: number) => boolean
		>();
		expectTypeOf<CreateScheduleCacheFn>().toEqualTypeOf<
			(o?: ScheduleCacheOptions) => ScheduleCache
		>();
		expectTypeOf<SharedScheduleCacheFn>().toEqualTypeOf<() => ScheduleCache>();
		expectTypeOf<keyof ScheduleCacheOptions>().toEqualTypeOf<
			'factory' | 'identity' | 'now' | 'estimate' | 'timeoutMs' | 'maxEntries'
		>();
	});

	it('fixes the cache: read, keep, drop, each by key', () => {
		expectTypeOf<keyof ScheduleCache>().toEqualTypeOf<'lookup' | 'keep' | 'drop'>();
		expectTypeOf<ScheduleCache['lookup']>().toEqualTypeOf<
			(plan: CacheKey, request: ScheduleRequest) => Promise<ScheduleResult | null>
		>();
		expectTypeOf<ScheduleCache['keep']>().toEqualTypeOf<
			(plan: CacheKey, ws: Workspace, runner: ScheduleRunner) => () => void
		>();
		expectTypeOf<ScheduleCache['drop']>().toEqualTypeOf<(plan: CacheKey) => Promise<void>>();
	});
});

// ---------------------------------------------------------------------------------------------
// T28b: the rules (ADR-0015 #3 to #5, #13). The database and the writer are in
// schedule-cache-db.test.ts and schedule-cache.keep.test.ts.

const ID: CacheIdentity = { build: '3f2a91bc-202612171402', host: 'Mozilla/5.0 Test' };
const PLAN = 'project p "P" 2026-01-05 +1m\ntask t "T" { effort 1d }\n';
const REQ = { entry: 'plan.tjp', files: { 'plan.tjp': PLAN, 'lib/a.tji': 'task a "A"\n' } };

function sha256(s: string): string {
	return createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');
}

describe('textKey (ADR-0015 #3)', () => {
	it('is the SHA-256 of [entry, pairs sorted by path in code-unit order], as lowercase hex', async () => {
		const files = { 'b.tji': 'b', 'B.tji': 'B', 'a.tjp': 'a', 'é.tji': 'e' };
		const pairs = [
			['B.tji', 'B'],
			['a.tjp', 'a'],
			['b.tji', 'b'],
			['é.tji', 'e'],
		];
		const key = await textKey({ entry: 'a.tjp', files });
		expect(key).toMatch(/^[0-9a-f]{64}$/);
		expect(key).toBe(sha256(JSON.stringify(['a.tjp', pairs])));
	});

	it("ignores the files' key order and the revision", async () => {
		const reordered = { 'lib/a.tji': REQ.files['lib/a.tji'], 'plan.tjp': PLAN };
		const a = await textKey(REQ);
		expect(await textKey({ ...REQ, files: reordered })).toBe(a);
		const full: ScheduleRequest = { ...REQ, revision: 7 };
		expect(await textKey(full)).toBe(a);
	});

	it('changes with every input the engine receives (A2)', async () => {
		const base = await textKey(REQ);
		const variants: Array<Pick<ScheduleRequest, 'entry' | 'files'>> = [
			// A character in the entry, and in a file the entry does not include.
			{ ...REQ, files: { ...REQ.files, 'plan.tjp': PLAN.replace('1d', '2d') } },
			{ ...REQ, files: { ...REQ.files, 'lib/a.tji': 'task a "B"\n' } },
			// CRLF against LF, a BOM, a lone surrogate against its replacement character.
			{ ...REQ, files: { ...REQ.files, 'plan.tjp': PLAN.replaceAll('\n', '\r\n') } },
			{ ...REQ, files: { ...REQ.files, 'plan.tjp': `\uFEFF${PLAN}` } },
			{ ...REQ, files: { ...REQ.files, 'lib/a.tji': 'task a "\uD800"\n' } },
			{ ...REQ, files: { ...REQ.files, 'lib/a.tji': 'task a "\uFFFD"\n' } },
			// A renamed file, an added one, another entry.
			{ entry: 'plan.tjp', files: { 'plan.tjp': PLAN, 'lib/b.tji': REQ.files['lib/a.tji'] } },
			{ ...REQ, files: { ...REQ.files, 'notes.tji': '' } },
			{ entry: 'lib/a.tji', files: REQ.files },
		];
		const keys = await Promise.all(variants.map((v) => textKey(v)));
		expect(new Set([base, ...keys]).size).toBe(variants.length + 1);
	});

	it('rejects without crypto.subtle', async () => {
		vi.stubGlobal('crypto', {});
		try {
			await expect(textKey(REQ)).rejects.toThrow();
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

describe('isClockBound (ADR-0015 #5)', () => {
	const at = (iso: string) => Date.parse(iso);
	const withNow = (now: string) => result(1, { project: { ...result(1).project!, now } });

	it('is day-bound when `now` lies between floorHour(ranFrom) and floorHour(seenAt + 60 s)', () => {
		const ranFrom = at('2026-12-17T09:58:00Z');
		const seenAt = at('2026-12-17T10:59:30Z');
		const files = REQ.files;
		// The window is 09:00 to 11:00, both included: seenAt + 60 s is 11:00:30.
		expect(isClockBound(withNow('2026-12-17T08:00:00Z'), files, ranFrom, seenAt)).toBe(false);
		expect(isClockBound(withNow('2026-12-17T09:00:00Z'), files, ranFrom, seenAt)).toBe(true);
		expect(isClockBound(withNow('2026-12-17T10:00:00Z'), files, ranFrom, seenAt)).toBe(true);
		expect(isClockBound(withNow('2026-12-17T11:00:00Z'), files, ranFrom, seenAt)).toBe(true);
		expect(isClockBound(withNow('2026-12-17T12:00:00Z'), files, ranFrom, seenAt)).toBe(false);
		// Without the pad, 10:59:30 would end the window at 10:00.
		expect(isClockBound(withNow('2026-12-17T11:00:00Z'), files, ranFrom, ranFrom)).toBe(false);
	});

	it('is day-bound with no project, and with an unreadable `now` (the safe side)', () => {
		const t = at('2026-12-17T09:00:00Z');
		expect(isClockBound(result(1, { project: null }), REQ.files, t, t)).toBe(true);
		expect(isClockBound(withNow('not a date'), REQ.files, t, t)).toBe(true);
	});

	it('is day-bound when any file refers to ${now} or ${today}, even with a fixed `now`', () => {
		const t = at('2026-12-17T09:00:00Z');
		const fixed = withNow('2026-01-05T00:00:00Z');
		const said = (text: string) => ({ ...REQ.files, 'lib/a.tji': text });
		expect(isClockBound(fixed, REQ.files, t, t)).toBe(false);
		expect(isClockBound(fixed, said('task a "A" { start ${now} }\n'), t, t)).toBe(true);
		expect(isClockBound(fixed, said('# ${ today }\n'), t, t)).toBe(true);
		// The optional call (`${?name}`, ProjectFileScanner.rb) reads the clock too (review, 2026-12-17).
		expect(
			isClockBound(fixed, said('project p "P" 2026-01-05 +1m { now ${?today} }\n'), t, t),
		).toBe(true);
		expect(isClockBound(fixed, said('task a "A" { start ${ ?now} }\n'), t, t)).toBe(true);
		expect(isClockBound(fixed, said('macro nowhere [x]\n${nowhere}\n'), t, t)).toBe(false);
	});
});

describe('reusable (ADR-0015 #4, #5)', () => {
	const text = 'a'.repeat(64);
	const ranFrom = Date.parse('2026-12-17T08:58:00Z');
	const entry = (over: Partial<CachedSchedule> = {}): CachedSchedule => ({
		v: 1,
		text,
		...ID,
		ranFrom,
		clock: false,
		result: result(1),
		...over,
	});
	const tz = process.env.TZ;
	afterEach(() => {
		if (tz === undefined) delete process.env.TZ;
		else process.env.TZ = tz;
	});

	it('needs the same text, build, host and format', () => {
		const later = ranFrom + 400 * 86_400_000;
		expect(reusable(entry(), ID, text, later)).toBe(true);
		expect(reusable(entry(), ID, 'b'.repeat(64), later)).toBe(false);
		expect(reusable(entry(), { ...ID, build: 'other' }, text, later)).toBe(false);
		expect(reusable(entry(), { ...ID, host: 'Mozilla/6.0' }, text, later)).toBe(false);
		expect(reusable({ ...entry(), v: 2 } as unknown as CachedSchedule, ID, text, later)).toBe(
			false,
		);
		// A damaged `clock` is never reused.
		expect(
			reusable({ ...entry(), clock: 'no' } as unknown as CachedSchedule, ID, text, ranFrom),
		).toBe(false);
	});

	it('keeps a day-bound entry to the local day of ranFrom, the clock not set back (A2, A3)', () => {
		process.env.TZ = 'UTC';
		const e = entry({ clock: true });
		expect(reusable(e, ID, text, ranFrom + 3 * 3_600_000)).toBe(true);
		expect(reusable(e, ID, text, Date.parse('2026-12-17T23:59:59Z'))).toBe(true);
		expect(reusable(e, ID, text, Date.parse('2026-12-18T00:00:00Z'))).toBe(false);
		expect(reusable(e, ID, text, ranFrom - 1)).toBe(false);
	});

	it("reads the day in the device's time zone now", () => {
		// 08:58 UTC is 00:58 on the 17th in Los Angeles and 17:58 in Tokyo.
		const e = entry({ clock: true });
		const now = Date.parse('2026-12-17T16:30:00Z');
		process.env.TZ = 'America/Los_Angeles';
		expect(reusable(e, ID, text, now)).toBe(true);
		process.env.TZ = 'Asia/Tokyo';
		// 01:30 on the 18th in Tokyo: a new local day.
		expect(reusable(e, ID, text, now)).toBe(false);
	});
});

describe('the off switches (ADR-0015 #13)', () => {
	const request: ScheduleRequest = { ...REQ, revision: 1 };
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	async function answersAsEmpty(cache: ScheduleCache): Promise<void> {
		expect(await cache.lookup('sample:poc-sample', request)).toBeNull();
		await expect(cache.drop('sample:poc-sample')).resolves.toBeUndefined();
	}

	it('is off under astro dev, without IndexedDB, without crypto.subtle, and with ?schedule-cache=off', async () => {
		const factory = new IDBFactory();
		const open = vi.spyOn(factory, 'open');
		await answersAsEmpty(createScheduleCache({ factory, identity: { ...ID, build: 'dev' } }));
		vi.stubGlobal('indexedDB', undefined);
		await answersAsEmpty(createScheduleCache({ identity: ID }));
		vi.unstubAllGlobals();
		vi.stubGlobal('crypto', {});
		await answersAsEmpty(createScheduleCache({ factory, identity: ID }));
		vi.unstubAllGlobals();
		vi.stubGlobal('location', { search: '?mode=text&schedule-cache=off' });
		await answersAsEmpty(createScheduleCache({ factory, identity: ID }));
		expect(open).not.toHaveBeenCalled();
	});

	it('is on otherwise, opens its database at once, and refuses a request with options, retain or fast unread', async () => {
		const factory = new IDBFactory();
		const open = vi.spyOn(factory, 'open');
		const get = vi.spyOn(IDBObjectStore.prototype, 'get');
		const cache = createScheduleCache({ factory, identity: ID });
		// Warmed when made, so that the first lookup finds the connection (WebKit, ADR-0015 #8).
		expect(open).toHaveBeenCalledTimes(1);
		expect(await cache.lookup('sample:poc-sample', { ...request, retain: true })).toBeNull();
		expect(
			await cache.lookup('sample:poc-sample', {
				...request,
				options: { now: '2026-01-05T09:00:00Z' },
			}),
		).toBeNull();
		expect(get).not.toHaveBeenCalled();
		expect(await cache.lookup('sample:poc-sample', request)).toBeNull();
		expect(get).toHaveBeenCalledTimes(1);
		expect(open).toHaveBeenCalledTimes(1);
	});
});
