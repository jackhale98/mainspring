// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import {
	amountFrom,
	answered,
	changed,
	dayFrom,
	dayText,
	EMPTY,
	formOf,
	isUpcoming,
	leftAt,
	problemsOf,
	readForm,
	replyOf,
	writeForm,
	type TaskForm,
} from './form';
import type { Ask, AskTask } from './types';

const day = (s: string): number => dayFrom(s) as number;
const task = (over: Partial<AskTask> = {}): AskTask => ({
	ref: 1,
	name: 'Survey',
	group: 'Discovery',
	start: day('2026-03-02'),
	end: day('2026-03-06'),
	complete: 40,
	expected: 80,
	effort: { amount: 5, unit: 'd' },
	milestone: false,
	...over,
});
const survey = task();
const review = task({ ref: 2, name: 'Review', effort: null, complete: null });
const later = task({ ref: 3, name: 'Later', start: day('2026-03-20'), end: day('2026-03-21') });
const ask: Ask = {
	round: 5,
	person: 6,
	day: day('2026-03-16'),
	planName: 'P',
	personName: 'Dee',
	replyTo: '',
	tasks: [survey, review, later],
};
const one = (t: AskTask, to: Partial<TaskForm>) =>
	replyOf(ask, changed(EMPTY, t, to), 30_000_000).answers[0];

describe('the form', () => {
	it('starts with the plan’s values, and sends nothing about a task nobody said anything about', () => {
		expect(formOf(EMPTY, survey)).toMatchObject({
			progress: 40,
			status: 'on-track',
			answered: false,
		});
		expect(formOf(EMPTY, review).progress).toBe(0);
		expect(replyOf(ask, EMPTY, 1)).toEqual({ round: 5, person: 6, at: 1, note: '', answers: [] });
		const f = changed(EMPTY, survey, { progress: 60 });
		expect(answered(ask, f)).toEqual([survey]);
		expect(ask.tasks.filter((t) => isUpcoming(ask, t))).toEqual([later]);
	});

	it('sends what was said: the progress only when it changed, the rest only when it was filled in', () => {
		expect(one(survey, {})).toEqual({
			ref: 1,
			was: 40,
			complete: null,
			left: null,
			end: null,
			status: 'on-track',
			note: '',
			days: [],
		});
		expect(one(review, { progress: 0 })).toMatchObject({ was: null, complete: 0 });
		// A note alone says nothing about the progress.
		expect(one(review, { note: 'Waiting' })).toMatchObject({ was: null, complete: null });
		expect(one(survey, { progress: 60, left: ' 1,5 ', note: ' Two are missing\n' })).toMatchObject({
			complete: 60,
			left: { amount: 1.5, unit: 'd' },
			note: 'Two are missing',
		});
		expect(one(review, { end: '2026-03-25', left: '3' })).toMatchObject({
			left: null,
			end: day('2026-03-25'),
		});
		// Nothing is left of what is done.
		expect(one(survey, { progress: 100, left: '2' })?.left).toBeNull();
		expect(one(review, { progress: 100, end: '2026-03-25' })?.end).toBeNull();
	});

	it('puts the days worked in order and joins those that meet; one day needs no end', () => {
		const days = [
			['2026-03-10', '2026-03-11'],
			['2026-03-03', ''],
			['', ''],
			['2026-03-12', '2026-03-13'],
		] as const;
		expect(one(survey, { days })?.days).toEqual([
			[day('2026-03-03'), day('2026-03-03')],
			[day('2026-03-10'), day('2026-03-13')],
		]);
	});

	it('says what cannot be sent', () => {
		const said = (t: AskTask, to: Partial<TaskForm>) =>
			problemsOf(ask, t, formOf(changed(EMPTY, t, to), t));
		expect(said(survey, { left: '' })).toEqual([]);
		expect(said(survey, { left: 'two' })).toEqual(['left']);
		expect(said(survey, { days: [['2026-03-05', '2026-03-04']] })).toEqual(['days']);
		expect(said(survey, { days: [['', '2026-03-04']] })).toEqual(['days']);
		expect(said(review, { end: '2026-02-01' })).toEqual(['end']);
		expect(said(review, { end: '2026-03-02' })).toEqual([]);
		// A slip in the year.
		expect(said(review, { end: '9999-12-31' })).toEqual(['end']);
		expect(said(survey, { days: [['0026-03-05', '']] })).toEqual(['days']);
		expect(said(survey, { days: [['2026-03-05', '2626-03-05']] })).toEqual(['days']);
		const apart = Array.from({ length: 61 }, (_, i) => [dayText(ask.day - 3 * i), ''] as const);
		expect(said(survey, { days: apart })).toEqual(['days']);
		expect(said(survey, { days: apart.slice(1) })).toEqual([]);
	});

	it('knows the work left that goes with the progress', () => {
		expect([leftAt(survey, 40), leftAt(survey, 33), leftAt(review, 40)]).toEqual([3, 3.35, null]);
		expect(['2', '.5', '1,25', '1.999', '-1', '1e3', ''].map(amountFrom)).toEqual([
			2,
			0.5,
			1.25,
			2,
			null,
			null,
			null,
		]);
	});

	it('reads days back, and no day that does not exist', () => {
		expect(dayText(day('2028-02-29'))).toBe('2028-02-29');
		expect([dayFrom('2026-02-30'), dayFrom('soon'), dayFrom('')]).toEqual([null, null, null]);
	});
});

describe('the answers kept in the browser', () => {
	const map = new Map<string, string>();
	const storage = {
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => void map.set(k, v),
	};
	it('come back for the same link, and for no other', () => {
		const f = {
			...changed(EMPTY, survey, { progress: 60, days: [['2026-03-03', '']] }),
			note: 'Away',
		};
		writeForm(storage, ask, f);
		expect(readForm(storage, ask)).toEqual(f);
		expect(readForm(storage, { ...ask, round: 6 })).toEqual(EMPTY);
		expect(readForm(null, ask)).toEqual(EMPTY);
	});
	it('are an empty form when they are something else', () => {
		const [key] = [...map.keys()];
		for (const text of ['{', '7', '{"tasks":{"1":{"progress":400}},"note":3}', '{"tasks":[]}']) {
			map.set(key as string, text);
			expect(readForm(storage, ask)).toEqual(EMPTY);
		}
	});
});
