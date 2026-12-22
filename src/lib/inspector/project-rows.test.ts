// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { WeekReading } from '../resources/hours';
import type { ProjectDetails } from './project';
import { PROJECT_MAIN, PROJECT_OTHER, projectRows, type ProjectRowInput } from './project-rows';

const unset = { kind: 'unset' } as const;
const own = (text: string) => ({ kind: 'own', text }) as unknown as ProjectDetails['now'];
const project = (over: Partial<ProjectDetails> = {}): ProjectDetails => ({
	name: 'Plan',
	start: '2026-03-02',
	end: '+17w',
	frameAt: unset,
	now: unset,
	timezone: unset,
	dailyHours: unset,
	timeformat: unset,
	currency: unset,
	weekStartsMonday: true,
	...over,
});
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const week = (isOwn: boolean, on: string[]) =>
	({
		kind: 'week',
		own: isOwn,
		days: DAYS.map((day) => ({ day, ranges: on.includes(day) ? [[540, 1020]] : [] })),
	}) as unknown as WeekReading;
const rows = (d: Partial<ProjectDetails> = {}, over: Partial<ProjectRowInput> = {}) => {
	const r = projectRows({ d: project(d), week: null, move: null, ...over });
	return Object.fromEntries([...r.main, ...r.other].map((x) => [x.key, [x.value, x.unset]]));
};

describe('projectRows', () => {
	it('has a row or an offer for every setting, each with a label', () => {
		const r = projectRows({ d: project(), week: null, move: null });
		expect(r.main.map((x) => x.key)).toEqual([...PROJECT_MAIN]);
		expect(r.other.map((x) => x.key)).toEqual([...PROJECT_OTHER]);
		for (const x of [...r.main, ...r.other]) expect(x.label).toMatch(/^[A-Z]/);
	});

	it('says what a plan without settings has, as defaults', () => {
		const r = rows({}, { week: week(false, DAYS.slice(0, 5)) });
		expect(r).toMatchObject({
			now: ['Today', true],
			hours: ['Mon – Fri', true],
			daily: ['8 h', true],
			move: ['Ask each time', true],
			week: ['Monday', true],
			currency: ['Not set', true],
		});
	});

	it('says what the plan writes', () => {
		const r = rows(
			{ now: own('2026-03-09-09:00'), dailyHours: own('7.5'), weekStartsMonday: false },
			{ week: week(true, ['mon', 'tue', 'thu']), move: 'gap' },
		);
		expect(r['now']![0]).toMatch(/2026.*09:00/);
		expect(r).toMatchObject({
			hours: ['Mon, Tue, Thu', false],
			daily: ['7.5 h', false],
			move: ['Add a gap', false],
			week: ['Sunday', false],
		});
		expect(rows({}, { week: week(true, []) })['hours']).toEqual(['No working days', false]);
	});

	it('shows a length as one, two dates as a range, and an unreadable frame as text', () => {
		expect(rows()['dates']![0]).toMatch(/2026, 17w$/);
		expect(rows({ end: '2026-06-30' })['dates']![0]).toMatch(/2026 – .*2026$/);
		expect(rows({ start: null })['dates']).toEqual(['Written in the text', false]);
	});
});
