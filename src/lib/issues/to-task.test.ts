// SPDX-License-Identifier: GPL-2.0-or-later
// An issue made into a task (to-task.ts): the places, the proposals, and the text the edit writes.
import { describe, expect, it } from 'vitest';
import { applyIntent } from '../tjp/edit/apply';
import { setup, textsAfter } from '../tjp/edit/testing';
import {
	already,
	days,
	mayStart,
	nameFits,
	personFor,
	places,
	sizeOf,
	taskEdit,
	tooSmall,
} from './to-task';
import type { Issue } from './types';

const issue: Issue = {
	ref: { host: 'github', repo: 'acme/app', number: 12 },
	url: 'https://github.com/acme/app/issues/12',
	title: 'Fix "the" login page',
	body: '',
	status: 'todo',
	assignees: [{ login: 'nobody' }, { login: 'ANA-dev' }],
	updatedAt: '2026-03-01T00:00:00Z',
};
const PLAN = `project p "P" 2026-01-05 +6m {
  extend resource { text GitHub "GitHub" }
}
resource team "Team" {
  resource ana "Ana" { GitHub "ana-dev" }
}
task app "App" {
  task ui "UI" { task x "X" { duration 1d } }
  task api "API" { duration 1d }
}
task late "Late" { depends !app task y "Y" { duration 1d } }
task due "Due" { end 2026-05-01 task z "Z" { duration 1d } }
task soon "Soon" { start 2026-04-01 task w "W" { duration 1d } }
task old "Old" { start 2026-01-05 task v "V" { duration 1d } }
`;
const s = setup(PLAN);
const form = {
	name: issue.title,
	size: '1.5',
	unit: 'd',
	parent: 'app',
	person: 'ana',
	from: null,
} as const;
function written(more: object): string {
	const e = taskEdit(s.index, issue, { ...form, ...more });
	if (!e) return 'nothing';
	const r = applyIntent(s.snap, s.index, e.intent);
	return r.status === 'edit' ? (textsAfter(s.snap, r)['plan.tjp'] as string) : r.reason;
}

describe('an issue made into a task', () => {
	it('is one edit: the link declared, the link, the size and the person', () => {
		const text = written({});
		expect(text).toContain('  extend task { reference Issue "Issue" }\n');
		expect(text).toContain(`  task api "API" { duration 1d }
  task fix_the_login_page "Fix \\"the\\" login page" {
    Issue "https://github.com/acme/app/issues/12" { label "#12" }
    effort 1.5d
    allocate ana
  }
}`);
	});

	it('takes working time, not effort, while nobody does it, and the day it may start', () => {
		const text = written({ parent: null, person: null, from: '2026-03-02' });
		expect(text.slice(text.lastIndexOf('task fix')))
			.toBe(`task fix_the_login_page "Fix \\"the\\" login page" {
  Issue "https://github.com/acme/app/issues/12" { label "#12" }
  start 2026-03-02
  length 1.5d
}
`);
	});

	it('needs a size above nothing', () => {
		expect(sizeOf({ size: '1,5', unit: 'w' })).toBe('1.5w');
		for (const size of ['', '0', '-1', 'two', '1d']) {
			expect(sizeOf({ size, unit: 'd' }), size).toBeNull();
			expect(written({ size }), size).toBe('nothing');
		}
	});

	it('proposes the assignee the plan knows, and offers the groups only', () => {
		expect(personFor(s.index, issue)).toBe('ana');
		expect(personFor(s.index, { assignees: [{ login: 'ben' }] })).toBeNull();
		expect(places(s.index).map((p) => [p.id, p.level])).toEqual([
			['app', 0],
			['app.ui', 1],
			['late', 0],
			['due', 0],
			['soon', 0],
			['old', 0],
		]);
	});

	it('says who the group puts on its tasks, and gives those an effort without anybody chosen', () => {
		const g = setup(`project p "P" 2026-01-05 +6m
resource ana "Ana"
resource ben "Ben"
task app "App" {
  allocate ana
  task ui "UI" { task x "X" { effort 1d } allocate ben }
}
`);
		const who = (id: string | null) => already(g.index, id).map((a) => `${a.name}/${a.group}`);
		// Ben's line is under the group's tasks: it does not reach them.
		expect([null, 'app', 'app.ui'].map(who)).toEqual([[], ['Ana/App'], ['Ana/App']]);
		const e = taskEdit(g.index, issue, { ...form, parent: 'app.ui', person: null })!;
		const r = applyIntent(g.snap, g.index, e.intent);
		expect(r.status === 'edit' && textsAfter(g.snap, r)['plan.tjp']).toContain('effort 1.5d');
	});

	it('knows a size the plan would round to nothing', () => {
		const p = { timingResolutionMin: 60, dailyWorkingHours: 8 };
		expect(tooSmall({ size: '0.25', unit: 'h' }, p)).toBe(true);
		expect(tooSmall({ size: '0,5', unit: 'h' }, p)).toBe(false);
		expect(tooSmall({ size: '0.05', unit: 'd' }, p)).toBe(true);
		expect(tooSmall({ size: '0.25', unit: 'h' }, { ...p, timingResolutionMin: 15 })).toBe(false);
	});

	it('knows a title that would call a macro', () => {
		expect(nameFits('It costs $5 {now}')).toBe(true);
		for (const bad of ['Show ${total}', 'Run $(HOME)']) expect(nameFits(bad), bad).toBe(false);
	});

	it('starts today in a project under way, where the group does not say when', () => {
		const p = { start: '2026-01-05T00:00:00Z', end: '2026-07-01T00:00:00Z', timezone: null };
		const today = (x: Parameters<typeof days>[0]) => days(x).today;
		expect(today({ ...p, now: '2026-03-02T09:00:00Z' })).toBe('2026-03-02');
		expect(today({ ...p, now: '2026-03-02T23:30:00Z', timezone: 'Europe/Berlin' })).toBe(
			'2026-03-03',
		);
		expect(today({ ...p, now: '2026-01-05T09:00:00Z' })).toBeNull();
		expect(today({ ...p, now: '2026-09-01T09:00:00Z' })).toBeNull();
		const may = (id: string | null) => mayStart(s.index, id, '2026-03-02');
		expect([null, 'app', 'app.ui', 'old'].map(may)).toEqual([true, true, true, true]);
		expect(['late', 'due', 'soon'].map(may)).toEqual([false, false, false]);
	});
});
