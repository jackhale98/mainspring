// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * An issue made into a task of the plan (phase-5.md 5.2 "Issue to task"): where it can go, whose it is,
 * from which day, and the one edit that writes it. Pure; the form is components/work/AddToPlan.svelte.
 *
 * - **Size.** With a person it is their effort. An effort with nobody on it is an error in TaskJuggler, so
 *   without one it is the working time the task takes (`length`). A group hands its people down to its tasks,
 *   so there the task has people whoever is chosen, and the form says who (`already`).
 * - **From.** A project that has begun books a new task in the first free time since its start, which is in
 *   the past. So the task starts no earlier than the status date, unless its group already says when it
 *   can start (then a date of its own could contradict it).
 */
import type { ProjectInfo } from '../../engine/protocol';
import type { Edit } from '../inspector/edit';
import { issueStrings as S } from '../strings-issues';
import type { ResourceId, SymbolIndex, TaskId } from '../tjp/index';
import { parseDuration, printStringPreferring } from '../tjp/values';
import { ISSUE, peopleByLogin } from './links';
import type { Issue } from './types';

export const SIZE_UNITS = ['h', 'd', 'w'] as const;
export type SizeUnit = (typeof SIZE_UNITS)[number];

export interface Place {
	readonly id: TaskId;
	readonly name: string;
	readonly level: number;
}

/** The groups a task can be added to, in plan order. A task that has a size of its own is not one. */
export function places(index: SymbolIndex): readonly Place[] {
	const out: Place[] = [];
	const walk = (ids: readonly TaskId[], level: number): void => {
		for (const id of ids) {
			const t = index.tasks.get(id);
			if (!t || t.children.length === 0) continue;
			if (t.textOnly === null) out.push({ id, name: t.name ?? id, level });
			walk(t.children, level + 1);
		}
	};
	walk(index.taskRoots, 0);
	return out;
}

/** The person of the plan an issue is for: the first of its assignees that is matched to one. */
export function personFor(index: SymbolIndex, issue: Pick<Issue, 'assignees'>): ResourceId | null {
	const by = peopleByLogin(index);
	for (const a of issue.assignees) {
		const id = by.get(a.login.toLowerCase());
		if (id !== undefined && index.resources.get(id)?.children.length === 0) return id;
	}
	return null;
}

export interface Already {
	readonly id: ResourceId | null;
	readonly name: string;
	/** The group that has them. */
	readonly group: string;
}

/** The people a new task in `parent` gets from its groups, whoever is chosen for it (`allocate` is handed down). */
export function already(index: SymbolIndex, parent: TaskId | null): readonly Already[] {
	const out = new Map<string, Already>();
	let next = parent === null ? null : (index.tasks.get(parent)?.children.at(-1) ?? null);
	for (let id = parent; id !== null; id = index.tasks.get(id)?.parent ?? null) {
		const at = next === null ? undefined : index.tasks.get(next)?.decl.block;
		for (const a of index.allocations) {
			// One written after the group's tasks does not reach them.
			const late = at?.file === a.statement.file && at.from < a.statement.from;
			if (a.task !== id || late) continue;
			const key = a.resource ?? a.written;
			const name = index.resources.get(key)?.name ?? key;
			out.set(key, { id: a.resource, name, group: index.tasks.get(id)?.name ?? id });
		}
		next = id;
	}
	return [...out.values()];
}

/** A title that cannot be a name as it is (it would call a macro). */
export const nameFits = (name: string): boolean => printStringPreferring(name, 'double').ok;

/** What decides when the tasks of a group can start. */
const TIMED = new Set(['depends', 'precedes', 'end', 'maxend', 'period', 'scheduling']);

/** The project's days, `2026-12-22`: its first and last, and the status date once it has begun and not ended. */
export function days(p: Pick<ProjectInfo, 'start' | 'end' | 'now' | 'timezone'>): {
	readonly first: string | null;
	readonly last: string | null;
	readonly today: string | null;
} {
	const zone = p.timezone ?? 'UTC';
	const day = (iso: string): string | null => {
		const at = new Date(iso);
		if (Number.isNaN(at.getTime())) return null;
		const make = (timeZone: string): Intl.DateTimeFormat =>
			new Intl.DateTimeFormat('en-US', {
				timeZone,
				year: 'numeric',
				month: '2-digit',
				day: '2-digit',
			});
		let f: Intl.DateTimeFormat;
		try {
			f = make(zone);
		} catch {
			f = make('UTC');
		}
		const part = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
		return `${part['year'] ?? ''}-${part['month'] ?? ''}-${part['day'] ?? ''}`;
	};
	const [from, now, to] = [day(p.start), day(p.now), day(p.end)];
	const under = from !== null && now !== null && to !== null && from < now && now < to;
	return { first: from, last: to, today: under ? now : null };
}

/** Whether a task in `parent` may have a day of its own to start from. */
export function mayStart(index: SymbolIndex, parent: TaskId | null, day: string): boolean {
	for (let id = parent; id !== null; id = index.tasks.get(id)?.parent ?? null) {
		if (index.dependencies.some((d) => d.succ === id)) return false;
		for (const a of index.tasks.get(id)?.attrs ?? []) {
			if (TIMED.has(a.keyword)) return false;
			// Its own start in the text: a date that is not plain might be a later one.
			if (a.keyword === 'start' || a.keyword === 'minstart') {
				const v = a.parsed;
				const at = v?.kind === 'date' && v.value.kind === 'date' ? v.value.date : null;
				if (!at) return false;
				const two = (n: number): string => String(n).padStart(2, '0');
				if (`${at.year}-${two(at.month)}-${two(at.day)}` > day) return false;
			}
		}
	}
	return true;
}

export interface TaskForm {
	readonly name: string;
	readonly size: string;
	readonly unit: SizeUnit;
	readonly parent: TaskId | null;
	readonly person: ResourceId | null;
	/** `2026-12-22`, or null. */
	readonly from: string | null;
}

/** The size as TaskJuggler reads it, or null when it is not one: `1.5` and `d` are `1.5d`. */
export function sizeOf(f: Pick<TaskForm, 'size' | 'unit'>): string | null {
	const n = f.size.trim().replace(',', '.');
	const text = `${n}${f.unit}`;
	return /^\d+(\.\d+)?$/.test(n) && Number(n) > 0 && parseDuration(text).ok ? text : null;
}

/** The size is less than half a step of the plan's clock, which TaskJuggler would read as nothing. */
export function tooSmall(
	f: Pick<TaskForm, 'size' | 'unit'>,
	p: Pick<ProjectInfo, 'timingResolutionMin' | 'dailyWorkingHours'>,
): boolean {
	const hours = f.unit === 'h' ? 1 : p.dailyWorkingHours;
	const least = Number(f.size.trim().replace(',', '.')) * hours * 60;
	return f.unit !== 'w' && least < p.timingResolutionMin / 2;
}

/** The task as one edit; null without a size or a name. */
export function taskEdit(
	index: SymbolIndex,
	issue: Pick<Issue, 'ref' | 'url'>,
	f: TaskForm,
): Edit | null {
	const size = sizeOf(f);
	const name = f.name.trim();
	if (size === null || name === '') return null;
	const worked = f.person !== null || already(index, f.parent).length > 0;
	const siblings = f.parent === null ? index.taskRoots : index.tasks.get(f.parent)?.children;
	return {
		intent: {
			type: 'addTask',
			parent: f.parent,
			index: siblings?.length ?? 0,
			name,
			attrs: [
				...(f.from === null ? [] : [['start', f.from] as const]),
				[worked ? 'effort' : 'length', size],
			],
			...(f.person === null ? {} : { people: [f.person] }),
			custom: [
				{
					decl: ISSUE,
					value: { type: 'reference', url: issue.url, label: `#${issue.ref.number}` },
				},
			],
		},
		label: { text: S.plan.added(name), approx: false },
	};
}
