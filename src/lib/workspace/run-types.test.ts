// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { EngineError, ScheduleRequest, ScheduleResult } from '../../engine/protocol';
import type { TjpDiagnostic } from '../tjp/diagnostics-types';
import {
	FIRST_WAIT_MS,
	type RunnerState,
	type RunRecord,
	type RunTimings,
	type ScheduleCheck,
	type ScheduleChecker,
	type ScheduleRunnerOptions,
} from './run-types';
import type { WorkspaceSnapshot } from './workspace';

describe('the schedule check of a commit (phase-4.md 6.5)', () => {
	it('fixes `checked`, which T7 adds to the runner (`npm run typecheck` enforces it)', () => {
		expectTypeOf<ScheduleChecker['checked']>().toEqualTypeOf<
			(version: number, signal?: AbortSignal) => Promise<ScheduleCheck | null>
		>();
		expectTypeOf<ScheduleCheck['snapshot']>().toEqualTypeOf<WorkspaceSnapshot>();
		expectTypeOf<ScheduleCheck['errors']>().toEqualTypeOf<readonly TjpDiagnostic[]>();
		expectTypeOf<ScheduleCheck['record']>().toEqualTypeOf<RunRecord | null>();
		expectTypeOf<ScheduleCheck['failure']>().toEqualTypeOf<EngineError | null>();
		expectTypeOf<keyof ScheduleCheck>().toEqualTypeOf<
			'version' | 'snapshot' | 'ok' | 'errors' | 'record' | 'failure'
		>();
	});
});

describe('the last schedule of an unchanged plan (ADR-0015 #8, phase-4.md 35.1)', () => {
	it('fixes `first` and the cached record, which T28b adds to the runner', () => {
		expectTypeOf<ScheduleRunnerOptions['first']>().toEqualTypeOf<
			((request: ScheduleRequest) => Promise<ScheduleResult | null>) | undefined
		>();
		expectTypeOf<RunRecord['cached']>().toEqualTypeOf<true | undefined>();
		// Null exactly for a cached record: nothing ran for it in this session.
		expectTypeOf<RunRecord['timings']>().toEqualTypeOf<RunTimings | null>();
		expectTypeOf<RunnerState['timings']>().toEqualTypeOf<RunTimings | null>();
		expect(FIRST_WAIT_MS).toBe(500);
	});
});
