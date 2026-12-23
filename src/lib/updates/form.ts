// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a person has filled in on the update page (ADR-0024, "What the form asks"), and the answers made of
 * it. Every task starts with the plan's own values and nothing of it is sent until the person says
 * something about it: a task left alone is not in the reply, and so changes nothing.
 *
 * The answers are kept in the person's browser until they come back to them, one entry per link
 * (`readForm`, `writeForm`); storage that is blocked or holds something else means an empty form.
 */
import { readPref, writePref, type PrefStorage } from '../state/storage';
import {
	MAX_EFFORT,
	MAX_RANGES,
	STATUSES,
	type Answer,
	type Ask,
	type AskTask,
	type Day,
	type Reply,
	type Status,
} from './types';

export interface TaskForm {
	/** In percent; the plan's, or 0 without one, until the person moves it. */
	readonly progress: number;
	/** Work left in the unit of the task's effort, as typed; '' while it follows the progress. */
	readonly left: string;
	/** The expected last day, `2026-03-16`, for a task without an effort; '' for the plan's. */
	readonly end: string;
	readonly status: Status;
	readonly note: string;
	/** Days worked, first and last, as the date fields have them. */
	readonly days: ReadonlyArray<readonly [string, string]>;
	/** The progress was set: 0 % is an answer too, and a note alone is none about the progress. */
	readonly moved: boolean;
	/** The person said something about it. */
	readonly answered: boolean;
}

export interface Form {
	/** By `AskTask.ref`. */
	readonly tasks: Readonly<Record<number, TaskForm>>;
	readonly note: string;
}

export const blank = (t: AskTask): TaskForm => ({
	progress: t.complete ?? 0,
	left: '',
	end: '',
	status: 'on-track',
	note: '',
	days: [],
	moved: false,
	answered: false,
});

export const EMPTY: Form = { tasks: {}, note: '' };
export const formOf = (f: Form, t: AskTask): TaskForm => f.tasks[t.ref] ?? blank(t);

/** The form with something said about `t`. */
export const changed = (f: Form, t: AskTask, to: Partial<TaskForm>): Form => ({
	...f,
	tasks: {
		...f.tasks,
		[t.ref]: {
			...formOf(f, t),
			answered: true,
			...('progress' in to ? { moved: true } : {}),
			...to,
		},
	},
});

/** The tasks that start after the status date: listed for a look, not asked about. */
export const isUpcoming = (a: Ask, t: AskTask): boolean => t.start > a.day;

export const dayText = (d: Day): string => new Date(d * 86_400_000).toISOString().slice(0, 10);
export function dayFrom(text: string): Day | null {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
	const ms = Date.parse(`${text}T00:00:00Z`);
	return Number.isNaN(ms) || dayText(ms / 86_400_000) !== text ? null : ms / 86_400_000;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** The work left that goes with the progress, in the unit of the effort. */
export const leftAt = (t: AskTask, progress: number): number | null =>
	t.effort ? round2((t.effort.amount * (100 - progress)) / 100) : null;

/** A typed amount; null for none, or one that is no number from 0. Takes a decimal comma. */
export function amountFrom(text: string): number | null {
	const s = text.trim().replace(',', '.');
	return /^(\d+\.?\d*|\.\d+)$/.test(s) && Number(s) <= MAX_EFFORT ? round2(Number(s)) : null;
}

export type Problem = 'left' | 'days' | 'end';

/** Further from the status date a day is a slip of the fingers: 0026, or 2062 for 2026. */
const PAST = 366;
const AHEAD = 3 * 366;

/** What in it cannot be sent as it stands. */
export function problemsOf(a: Pick<Ask, 'day'>, t: AskTask, f: TaskForm): readonly Problem[] {
	const out: Problem[] = [];
	if (t.effort && f.left.trim() !== '' && amountFrom(f.left) === null) out.push('left');
	const end = !t.effort && f.end !== '' ? (dayFrom(f.end) ?? -1) : null;
	if (end !== null && (end < t.start || end > Math.max(t.end, a.day) + AHEAD)) out.push('end');
	const days = ranges(f);
	const [first, last] = [days?.[0]?.[0] ?? a.day, days?.at(-1)?.[1] ?? a.day];
	if (!days || days.length > MAX_RANGES || first < a.day - PAST || last > a.day + 31) {
		out.push('days');
	}
	return out;
}

/** The days worked, in order, those that meet as one; null when one is half filled in or backwards. */
function ranges(f: TaskForm): Array<readonly [Day, Day]> | null {
	const all: Array<readonly [Day, Day]> = [];
	for (const [a, b] of f.days) {
		if (a === '' && b === '') continue;
		const [from, to] = [dayFrom(a), dayFrom(b === '' ? a : b)];
		if (from === null || to === null || to < from) return null;
		all.push([from, to]);
	}
	const out: Array<readonly [Day, Day]> = [];
	for (const r of all.sort((x, y) => x[0] - y[0])) {
		const last = out.at(-1);
		if (last && r[0] <= last[1] + 1) out[out.length - 1] = [last[0], Math.max(last[1], r[1])];
		else out.push(r);
	}
	return out;
}

function answer(t: AskTask, f: TaskForm): Answer {
	const left = t.effort && f.progress < 100 ? amountFrom(f.left) : null;
	return {
		ref: t.ref,
		was: t.complete,
		complete: !f.moved || f.progress === t.complete ? null : f.progress,
		left: left === null || !t.effort ? null : { amount: left, unit: t.effort.unit },
		end: t.effort || t.milestone || f.progress === 100 ? null : dayFrom(f.end),
		status: f.status,
		note: f.note.trim(),
		days: ranges(f) ?? [],
	};
}

export const answered = (a: Ask, f: Form): readonly AskTask[] =>
	a.tasks.filter((t) => formOf(f, t).answered);

/** `at`: now, in minutes since 1970. */
export const replyOf = (a: Ask, f: Form, at: number): Reply => ({
	round: a.round,
	person: a.person,
	at,
	note: f.note.trim(),
	answers: answered(a, f).map((t) => answer(t, formOf(f, t))),
});

const formKey = (a: Pick<Ask, 'round' | 'person'>): string =>
	`mainspring.update.${a.round}.${a.person}`;

const isText = (x: unknown): x is string => typeof x === 'string';

function taskForm(x: unknown): TaskForm | null {
	if (typeof x !== 'object' || x === null) return null;
	const f = x as Record<keyof TaskForm, unknown>;
	const { progress, left, end, note, days } = f;
	const status = STATUSES.find((s) => s === f.status);
	if (!Number.isInteger(progress) || (progress as number) < 0 || (progress as number) > 100)
		return null;
	if (!isText(left) || !isText(end) || !isText(note) || !status || !Array.isArray(days))
		return null;
	const pairs = days.filter(
		(d): d is [string, string] => Array.isArray(d) && isText(d[0]) && isText(d[1]),
	);
	return {
		progress: progress as number,
		left,
		end,
		status,
		note,
		days: pairs.map(([a, b]) => [a, b]),
		moved: f.moved === true,
		answered: f.answered === true,
	};
}

export function readForm(storage: PrefStorage | null, a: Ask): Form {
	try {
		const x: unknown = JSON.parse(readPref(storage, formKey(a)) ?? 'null');
		if (typeof x !== 'object' || x === null) return EMPTY;
		const { tasks, note } = x as { tasks?: Record<string, unknown>; note?: unknown };
		const known: Record<number, TaskForm> = {};
		for (const t of a.tasks) {
			const f = taskForm(tasks?.[t.ref]);
			if (f) known[t.ref] = f;
		}
		return { tasks: known, note: isText(note) ? note : '' };
	} catch {
		return EMPTY;
	}
}

export const writeForm = (storage: PrefStorage | null, a: Ask, f: Form): void =>
	writePref(storage, formKey(a), JSON.stringify(f));
