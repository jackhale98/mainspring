// SPDX-License-Identifier: GPL-2.0-or-later
// The summary and the generated commit message (phase-4.md 6.5, 13.1; sync/types.ts): tasks added,
// removed and moved, people added and removed, the finish before and after, booked time, dates in
// the plan's zone, no finish line without a base summary, deterministic.
import { describe, expect, it } from 'vitest';
import type { TaskResult } from '../../engine/protocol';
import { buildIndex } from '../tjp/index';
import { result } from '../workspace/testing/fake-engine-client';
import { createWorkspace } from '../workspace/workspace';
import { commitMessage, messageText, summarize } from './commit-message';
import type { ScheduleSummary, TaskSummary } from './types';

const DAY = 1440;
const snap = createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': '' } }).snapshot();
const index = buildIndex(snap);

function task(
	id: string,
	start: number,
	end: number,
	allocated: string[] = [],
	parent: string | null = null,
): TaskResult {
	return {
		id,
		name: id.toUpperCase(),
		parent,
		source: null,
		milestone: false,
		scenarios: {
			plan: {
				scheduled: true,
				start,
				end,
				allocated,
				criticalness: 0,
				pathCriticalness: 0,
				direction: 'asap',
				complete: null,
				depends: [],
				precedes: [],
				allocate: [],
				expectedComplete: 0,
				gauge: 'on',
				recorded: [],
				limits: [],
			},
		},
	};
}

function summary(
	tasks: Record<string, Partial<TaskSummary> & { start: number; end: number }>,
	o: Partial<ScheduleSummary> = {},
): ScheduleSummary {
	const map = new Map<string, TaskSummary>();
	for (const [id, t] of Object.entries(tasks)) {
		map.set(id, {
			name: t.name ?? id,
			parent: t.parent ?? null,
			allocated: t.allocated ?? [],
			start: t.start,
			end: t.end,
			...(t.written ? { written: t.written } : {}),
		});
	}
	const ends = [...map.values()].map((t) => t.end ?? 0);
	return {
		finish: ends.length ? Math.max(...ends) : null,
		start: '2027-03-01T00:00:00Z',
		zone: null,
		tasks: map,
		booked: new Map(),
		names: new Map([
			['ana', 'Ana'],
			['ben', 'Ben'],
		]),
		...o,
	};
}

describe('summarize (6.5)', () => {
	it('reads the first active scenario, the people booked, booked minutes and names', () => {
		const r = result(1, {
			tasks: [task('a', 0, 2 * DAY, ['ana']), task('a.b', DAY, 2 * DAY, ['ana'], 'a')],
			resources: [
				{ id: 'ana', name: 'Ana', parent: null, source: null, group: false, scenarios: {} },
			],
			bookings: [
				{
					scenario: 'plan',
					resource: 'ana',
					task: 'a.b',
					intervals: [
						[0, 480],
						[1440, 1920],
					],
				},
				{ scenario: 'other', resource: 'ana', task: 'a.b', intervals: [[0, 99]] },
			],
		});
		const s = summarize(r, index, snap.files);
		expect(s.finish).toBe(2 * DAY);
		expect(s.start).toBe('2026-01-05T00:00:00Z');
		expect(s.tasks.get('a.b')).toEqual({
			name: 'A.B',
			parent: 'a',
			start: DAY,
			end: 2 * DAY,
			allocated: ['ana'],
			written: {},
		});
		expect(s.booked.get('ana')).toBe(960);
		expect(s.names.get('ana')).toBe('Ana');
	});
	it('reads the names of the baselines beside the plan', () => {
		const file = '# baseline b1 "Approved" 2026-03-02T14:30Z\n# end\n';
		const ws = createWorkspace({
			entry: 'plan.tjp',
			files: { 'plan.tjp': '', 'plan.baselines.tji': file },
		});
		const s = summarize(result(1, {}), index, ws.snapshot().files);
		expect(s.versions?.get('baseline:b1')).toBe('Approved');
		// The plan's own scenario, which the first what-if declares: it is not added then.
		expect(s.versions?.get('scenario:plan')).toBe('Plan');
	});
});

describe('commitMessage (6.5)', () => {
	it('names baselines and scenarios first', () => {
		const at = (versions: [string, string][]) => summary({}, { versions: new Map(versions) });
		const before = at([
			['baseline:b1', 'First'],
			['scenario:late', 'Late'],
		]);
		const after = at([
			['baseline:b1', 'Approved'],
			['baseline:b2', 'Second'],
		]);
		expect(commitMessage(before, after, ['plan.baselines.tji']).subject).toBe(
			"Rename 'First' to 'Approved'; set baseline 'Second'; delete scenario 'Late'",
		);
		expect(commitMessage(summary({}), after, ['a.tji']).subject).toBe('Edit a.tji');
	});
	it('says what moved, by how much, with the dates and the finish in the body', () => {
		const before = summary({
			build: { name: 'Build', start: 0, end: 2 * DAY },
			test: { name: 'Test', start: 2 * DAY, end: 3 * DAY },
		});
		const after = summary({
			build: { name: 'Build', start: 2 * DAY, end: 4 * DAY },
			test: { name: 'Test', start: 4 * DAY, end: 5 * DAY, allocated: ['ana'] },
		});
		const m = commitMessage(before, after, ['plan.tjp']);
		expect(m.subject).toBe(
			"Move 'Build' 2 days later; move 'Test' 2 days later; add Ana to 'Test'",
		);
		expect(m.body).toBe(
			[
				"- Move 'Build' 2 days later (1 Mar -> 3 Mar 2027)",
				"- Move 'Test' 2 days later (3 Mar -> 5 Mar 2027)",
				"- Add Ana to 'Test'",
				'Finish: 4 Mar -> 6 Mar 2027',
				'Files: plan.tjp',
			].join('\n'),
		);
	});

	it('names added and removed tasks once per subtree, people removed, and more than three clauses', () => {
		const before = summary({
			a: { start: 0, end: DAY, allocated: ['ben'] },
			old: { name: 'Old', start: 0, end: DAY },
			'old.kid': { start: 0, end: DAY, parent: 'old' },
		});
		const after = summary({
			a: { start: 0, end: DAY },
			n: { name: 'New', start: 0, end: DAY },
			'n.k': { name: 'Kid', start: 0, end: DAY, parent: 'n' },
			m: { name: 'Other', start: 0, end: DAY },
		});
		const m = commitMessage(before, after, ['b.tji', 'a.tji']);
		expect(m.subject).toBe("Add 'New'; add 'Other'; remove 'Old'; and 1 more change");
		expect(m.body).toContain("- Remove Ben from 'a'");
		expect(m.body).toContain('Files: a.tji, b.tji');
	});

	it('says an end that moved when the start did not; hours under a day', () => {
		const before = summary({ t: { name: 'T', start: 0, end: 480 } });
		const after = summary({ t: { name: 'T', start: 0, end: 600 } });
		expect(commitMessage(before, after, ['plan.tjp']).subject).toBe("End 'T' 2 hours later");
	});

	it('compares instants when the project start moved', () => {
		const before = summary({ t: { name: 'T', start: DAY, end: 2 * DAY } });
		const after = summary(
			{ t: { name: 'T', start: 0, end: DAY } },
			{ start: '2027-03-02T00:00:00Z' },
		);
		expect(commitMessage(before, after, ['plan.tjp']).subject).toBe('Edit plan.tjp');
	});

	it('shows dates in the plan zone', () => {
		const before = summary({ t: { name: 'T', start: 0, end: DAY } }, { zone: 'Pacific/Auckland' });
		const after = summary(
			{ t: { name: 'T', start: DAY, end: 2 * DAY } },
			{ zone: 'Pacific/Auckland' },
		);
		// Midnight UTC is 13:00 the same day in Auckland (NZDT, UTC+13).
		expect(commitMessage(before, after, []).body).toContain('(1 Mar -> 2 Mar 2027)');
	});

	it('lists booked time that changed', () => {
		const before = summary(
			{},
			{
				booked: new Map([
					['ana', 960],
					['ben', 480],
				]),
			},
		);
		const after = summary(
			{},
			{
				booked: new Map([
					['ana', 1440],
					['ben', 480],
				]),
			},
		);
		expect(commitMessage(before, after, ['plan.tjp']).body).toContain('Booked time: Ana +8 h');
	});

	it('names the files, with no finish line, without a base summary; and is deterministic', () => {
		const after = summary({ t: { start: 0, end: DAY } });
		const m = commitMessage(null, after, ['b.tji', 'a.tji']);
		expect(m).toEqual({ subject: 'Edit 2 files', body: 'Files: a.tji, b.tji' });
		expect(commitMessage(null, after, ['b.tji', 'a.tji'])).toEqual(m);
		expect(messageText(m)).toBe('Edit 2 files\n\nFiles: a.tji, b.tji');
		expect(messageText({ subject: 'S', body: '' })).toBe('S');
	});
});

describe('changes the schedule does not show', () => {
	it('names progress, a rename and new people, in the subject and the body', () => {
		const t = { name: 'Build', start: 0, end: DAY };
		const before = summary({ b: { ...t, written: { complete: 'complete 10' } } });
		const after = summary(
			{ b: { ...t, name: 'Make', written: { complete: 'complete 40' } } },
			{ names: new Map([...before.names, ['cy', 'Cy']]) },
		);
		const m = commitMessage(before, after, ['plan.tjp']);
		expect(m.subject).toBe(
			"Rename 'Build' to 'Make'; set 'Make' to 40 % complete; add Cy to the people",
		);
		expect(m.body).toContain("- Set 'Make' to 40 % complete");
	});

	it('says nothing about settings against a summary stored without them', () => {
		const t = { name: 'Build', start: 0, end: DAY };
		const after = summary({ b: { ...t, written: { complete: 'complete 40' } } });
		expect(commitMessage(summary({ b: t }), after, ['plan.tjp']).subject).toBe('Edit plan.tjp');
	});
});

describe('names that GitHub would act on', () => {
	it('close no issue and call nobody', () => {
		const names = ['Fix #12 on phones', 'Closes #5: retry', 'Ask @octocat', 'fixes GH-7'];
		names.push('resolves https://github.com/o/r/issues/9');
		const after = summary(
			Object.fromEntries(names.map((name, i) => [`t${i}`, { name, start: 0, end: DAY }])),
		);
		const text = messageText(commitMessage(summary({}), after, ['plan.tjp']));
		expect(text).toContain('Fix #\u200b12 on phones');
		expect(text).not.toMatch(/#\d|@\w|GH-\d|issues\/\d/);
	});
});
