// SPDX-License-Identifier: GPL-2.0-or-later
// The last-schedule cache's contract (ADR-0015; phase-4.md 35.1, T28a): compile checks of the
// interface (`npm run typecheck` enforces them), the two kinds of key, and the structured-clone
// rule on an entry. The cache's own tests come with T28b (fake-indexeddb), the property test with
// T28c.
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { ScheduleRequest, ScheduleResult, WorkspacePath } from '../../engine/protocol';
import { makeResult } from '../../engine/testing/fake-worker';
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
