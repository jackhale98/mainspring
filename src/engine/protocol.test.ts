// SPDX-License-Identifier: GPL-2.0-or-later
// Result schema v3 (phase-3.md 6.1), v4 (phase-5.md 5.3, ADR-0023) and v5 types (phase-5.md, releases
// 9 to 11): compile checks, which `npm run typecheck` enforces. The engine writes every field, so all
// are required, but for v5's two keys: a plan without status notes or costs has none.
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { LeaveType as EditLeaveType } from '../lib/tjp/edit/types';
import type { LeaveType as ValueLeaveType } from '../lib/tjp/values/leave';
import type {
	AllocateItem,
	AllocateSelect,
	Amount,
	CostsResult,
	EngineLeaveType,
	JournalResult,
	LimitResult,
	Minutes,
	ProjectInfo,
	ProjectLeave,
	RecordedWork,
	ResourceLeaves,
	ResourceResult,
	ResourceScenarioResult,
	ScenarioCosts,
	ScheduleResult,
	TaskGauge,
	TaskScenarioResult,
} from './protocol';

const v2Project: Omit<ProjectInfo, 'weekStartsMonday' | 'leaves' | 'trackingScenario'> = {
	id: 'p',
	name: 'P',
	version: null,
	start: '2026-01-05T00:00:00Z',
	end: '2026-02-05T00:00:00Z',
	now: '2026-01-05T00:00:00Z',
	timezone: null,
	timingResolutionMin: 60,
	scenarios: [{ id: 'plan', name: 'Plan', parent: null, active: true }],
	dailyWorkingHours: 8,
	weeklyWorkingDays: 5,
	monthlyWorkingDays: 21,
	yearlyWorkingDays: 260.714,
	workingTime: [[540, 1020]],
};
type V4Task = 'expectedComplete' | 'gauge' | 'recorded' | 'limits';
const v2Task: Omit<TaskScenarioResult, 'allocate' | V4Task> = {
	scheduled: true,
	start: 540,
	end: 1020,
	allocated: ['dev1'],
	criticalness: 0,
	pathCriticalness: 0,
	direction: 'asap',
	complete: null,
	depends: [],
	precedes: [],
};
const v3Project = { ...v2Project, weekStartsMonday: true, leaves: [] };
const v4Project: ProjectInfo = { ...v3Project, trackingScenario: null };
const item = (...candidates: string[]): AllocateItem => ({
	candidates,
	select: 'minallocated',
	persistent: false,
	mandatory: false,
});
const v4Task: TaskScenarioResult = {
	...v2Task,
	allocate: [item('dev1')],
	expectedComplete: 0,
	gauge: 'on',
	recorded: [],
	limits: [],
};
const v4Result: ScheduleResult = {
	revision: 1,
	ok: true,
	project: v4Project,
	tasks: [
		{
			id: 't',
			name: 'T',
			parent: null,
			source: null,
			milestone: false,
			scenarios: { plan: v4Task },
		},
	],
	resources: [
		{
			id: 'dev1',
			name: 'Dev 1',
			parent: null,
			source: null,
			group: false,
			// null: the same working time as the project (T6 review ruling).
			scenarios: { plan: { efficiency: 1, workingTime: null, leaves: [], limits: [] } },
		},
	],
	bookings: [{ scenario: 'plan', resource: 'dev1', task: 't', intervals: [[540, 1020]] }],
	messages: [],
	timings: { writeFsMs: 0, parseMs: 0, scheduleMs: 0, serializeMs: 0, totalMs: 0 },
};

describe('schema v3 types (6.1)', () => {
	it('requires every v3 field (T6)', () => {
		expect(v4Result.project?.weekStartsMonday).toBe(true);
		expectTypeOf<Pick<ProjectInfo, 'weekStartsMonday' | 'leaves'>>().toEqualTypeOf<{
			weekStartsMonday: boolean;
			leaves: ProjectLeave[];
		}>();
		expectTypeOf<Pick<ResourceScenarioResult, 'workingTime' | 'leaves'>>().toEqualTypeOf<{
			workingTime: Array<[Minutes, Minutes]> | null;
			leaves: ResourceLeaves[];
		}>();
		expectTypeOf<Pick<TaskScenarioResult, 'allocate'>>().toEqualTypeOf<{
			allocate: AllocateItem[];
		}>();
		// @ts-expect-error a v2 project lacks weekStartsMonday and leaves
		const v2: ProjectInfo = v2Project;
		expect(v2).toBe(v2Project);
	});

	it('takes a v3 result with every field', () => {
		const project: ProjectInfo = {
			...v4Project,
			weekStartsMonday: false,
			leaves: [
				{ type: 'holiday', name: 'New Year', interval: [-7200, -5760] },
				{ type: 'holiday', name: null, interval: [8640, 10080] },
			],
		};
		const task: TaskScenarioResult = {
			...v4Task,
			allocate: [item('dev1', 'dev2'), item('team')],
		};
		const scenario: ResourceScenarioResult = {
			efficiency: 0.8,
			workingTime: [
				[540, 1020],
				[1980, 2460],
			],
			leaves: [{ type: 'annual', intervals: [[2880, 4320]] }],
			limits: [],
		};
		const result: ScheduleResult = {
			...v4Result,
			project,
			tasks: v4Result.tasks.map((t) => ({ ...t, scenarios: { plan: task } })),
			resources: v4Result.resources.map((r) => ({ ...r, scenarios: { plan: scenario } })),
		};
		expect(result.resources[0]?.scenarios['plan']?.leaves[0]?.type).toBe('annual');
	});

	it("matches TaskJuggler's leave types, which the edit API writes without `project`", () => {
		expectTypeOf<EngineLeaveType>().toEqualTypeOf<ValueLeaveType>();
		expectTypeOf<EditLeaveType>().toEqualTypeOf<Exclude<EngineLeaveType, 'project'>>();
		expectTypeOf<ResourceResult['scenarios'][string]>().toEqualTypeOf<ResourceScenarioResult>();
	});
});

describe('schema v4 types (phase-5 5.3)', () => {
	it('requires every v4 field', () => {
		expectTypeOf<Pick<ProjectInfo, 'trackingScenario'>>().toEqualTypeOf<{
			trackingScenario: string | null;
		}>();
		expectTypeOf<Pick<TaskScenarioResult, V4Task>>().toEqualTypeOf<{
			expectedComplete: number | null;
			gauge: 'ahead' | 'on' | 'behind' | 'unknown';
			recorded: Array<{ resource: string; intervals: Array<[Minutes, Minutes]> }>;
			limits: LimitResult[];
		}>();
		expectTypeOf<Pick<ResourceScenarioResult, 'limits'>>().toEqualTypeOf<{
			limits: LimitResult[];
		}>();
		expectTypeOf<Omit<AllocateItem, 'candidates'>>().toEqualTypeOf<{
			select: 'maxloaded' | 'minloaded' | 'minallocated' | 'order' | 'random';
			persistent: boolean;
			mandatory: boolean;
		}>();
		expectTypeOf<LimitResult>().toEqualTypeOf<{
			kind: string;
			minutes: number;
			interval: [Minutes, Minutes];
			resource: string | null;
		}>();
		// @ts-expect-error a v3 project lacks trackingScenario
		const v3: ProjectInfo = v3Project;
		expect(v3).toBe(v3Project);
	});

	it('takes a v4 result with every field', () => {
		const gauge: TaskGauge = 'behind';
		const select: AllocateSelect = 'order';
		const recorded: RecordedWork = { resource: 'dev1', intervals: [[540, 1020]] };
		const weekly: LimitResult = {
			kind: 'weeklymax',
			minutes: 960,
			interval: [-1440, 8640],
			resource: 'dev1',
		};
		const task: TaskScenarioResult = {
			...v4Task,
			complete: 40,
			allocate: [{ ...item('dev1', 'dev2'), select, persistent: true, mandatory: true }],
			expectedComplete: 55.5,
			gauge,
			recorded: [recorded],
			limits: [weekly, { ...weekly, kind: 'maximum', resource: null }],
		};
		const result: ScheduleResult = {
			...v4Result,
			project: { ...v4Project, trackingScenario: 'actual' },
			tasks: v4Result.tasks.map((t) => ({ ...t, scenarios: { actual: task } })),
		};
		expect(result.tasks[0]?.scenarios['actual']?.recorded[0]?.intervals).toEqual([[540, 1020]]);
	});
});

describe('schema v5 types (phase-5, releases 9 to 11)', () => {
	it('has two keys that a plan without notes and costs lacks', () => {
		expect(v4Result).not.toHaveProperty('journal');
		expectTypeOf<Pick<ScheduleResult, 'journal' | 'costs'>>().toEqualTypeOf<{
			journal?: JournalResult;
			costs?: CostsResult;
		}>();
		expectTypeOf<Amount>().toEqualTypeOf<{ total: number; toDate: number }>();
		expectTypeOf<ScenarioCosts>().toEqualTypeOf<{
			tasks: Record<string, { cost: Amount; revenue: Amount }>;
			people: Record<string, Amount>;
			accounts: Record<string, Amount & { byMonth: number[] }>;
			withoutAccount: string[];
		}>();
	});

	it('takes a v5 result with both', () => {
		const amount: Amount = { total: 800, toDate: 400 };
		const zero: Amount = { total: 0, toDate: 0 };
		const result: ScheduleResult = {
			...v4Result,
			journal: {
				levels: [{ id: 'green', name: 'Green', color: '#008000' }],
				entries: [
					{
						of: { kind: 'task', id: 't' },
						date: 540,
						headline: 'Started',
						alert: 'green',
						author: 'dev1',
						summary: null,
						details: null,
						flags: [],
						source: { file: 'plan.tjp', line: 3 },
					},
				],
				alerts: {},
			},
			costs: {
				currency: 'EUR',
				costAccount: 'cost',
				revenueAccount: 'rev',
				accounts: [
					{ id: 'cost', name: 'Cost', parent: null },
					{ id: 'rev', name: 'Revenue', parent: null },
				],
				months: [0, 27 * 1440],
				scenarios: {
					plan: {
						tasks: { t: { cost: amount, revenue: zero } },
						people: { dev1: amount },
						accounts: {
							cost: { ...amount, byMonth: [800, 0] },
							rev: { ...zero, byMonth: [0, 0] },
						},
						withoutAccount: [],
					},
				},
			},
		};
		expect(result.costs?.scenarios['plan']?.tasks['t']?.cost.toDate).toBe(400);
	});
});
