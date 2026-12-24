// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a freeze would write, worked out from the schedule on screen (ADR-0029; freeze-types.ts says how a
 * view uses these functions).
 *
 * - The work is what the engine booked in the tracked scenario before midnight of the day. Work recorded
 *   by hand stays where it is written and is left out: that is the engine's `recorded` work without what the
 *   bookings file says.
 * - `starts`: a task sized by length or duration has no start of its own when its bookings are read, so
 *   TaskJuggler starts it at the first of them. Where its people began later than the task, its start is
 *   written too (proven with native tj3: the dates then stay). Not where the task has a `start` itself.
 * - A length or duration that is over by the date counts again from there when nobody worked on it, and a
 *   duration that ends just then goes on by the hours since its last booked one: `runsAgain`. Its end is
 *   written too, with `scheduled`. A change of its length then shows once that is cleared.
 * - What cannot be held, in native either: a `duration` that is still running counts on from the date and
 *   not from its last working hour, so it ends later by the hours between the two; a running
 *   one nobody has worked on yet starts to count at the date. The trial run finds these (`freezeOutcome`).
 */
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type { SourceRange, SymbolIndex } from '../index';
import { epochToLocal, type ZoneOffsets } from '../values/civil';
import { statusDate } from './bookings-checks';
import { scenarioChain } from './bookings-direction';
import { trackingSites } from './freeze';
import { bookingsPath, readBookings } from './freeze-file';
import { behindTasks, withWorkLeft } from './freeze-left';
import { add, orderPeople, type DoneTask } from './freeze-order';
import {
	keyOf,
	ready,
	sizeOf,
	slotsOf,
	within,
	without,
	type Reading,
	type Row,
} from './freeze-read';
import { freezeOutcome, frozenTexts } from './freeze-trial';
import type { FreezeApi, FreezeAsk, FreezePlan, FreezeState, FreezeWarning } from './freeze-types';
import { findWayOut } from './freeze-way';
import { fileText } from './lines';
import {
	isRefused,
	refused,
	type FrozenItem,
	type FrozenStart,
	type Refused,
	type TaskId,
} from './types';

export { findWayOut, freezeOutcome, frozenTexts, withWorkLeft };

export function freezeState(ws: WorkspaceSnapshot, index: SymbolIndex): FreezeState {
	const path = bookingsPath(ws.entry);
	const file = ws.files.get(path);
	const has = file ? readBookings(fileText(file)) : null;
	const read = ws.includes.edges.some((e) => e.target === path && e.visit !== null);
	return {
		path,
		exists: file !== undefined,
		frozen: read && !!has?.work.length && trackingSites({ index }).length > 0,
		now: statusDate(index),
	};
}

export function lastFreezeDay(
	project: { readonly timezone: string | null },
	at: number,
	zones?: ZoneOffsets,
): string {
	const zone = project.timezone;
	const d = epochToLocal(at, zones ? { zone, zones } : { zone });
	const day = d ? Date.UTC(d.year, d.month - 1, d.day) : at * 1000;
	return new Date(day).toISOString().slice(0, 10);
}

/** What stands in the way of a freeze (ADR-0029 "Refused"), or null. */
function inTheWay(ask: FreezeAsk, read: Reading): Refused | null {
	const { index, result } = ask;
	const { scenario, until, base, rows, hand } = read;
	const ids = [...rows.keys()];
	const spots = (tasks: readonly TaskId[]): SourceRange[] =>
		tasks.flatMap((t) => index.tasks.get(t)?.decl.header ?? []);
	const no = (reason: 'freeze-early' | 'freeze-alap' | 'freeze-effort-set', tasks: TaskId[]) =>
		tasks.length > 0 ? refused(reason, spots(tasks), { affects: tasks }) : null;
	const late = new Set(
		[...hand]
			.filter(([, spans]) => spans.some(([, to]) => to > until))
			.map(([k]) => k.split(' ')[0]),
	);
	const has = (row: Row | undefined, keywords: readonly string[]): boolean =>
		!!row?.own.some((a) => keywords.includes(a.keyword));
	const past = ids.filter((t) => rows.get(t)?.past.length);
	const own =
		no(
			'freeze-early',
			ids.filter((t) => late.has(t)),
		) ??
		no(
			'freeze-alap',
			past.filter((t) => rows.get(t)?.r.direction === 'alap' && !has(rows.get(t), ['scheduled'])),
		) ??
		no(
			'freeze-effort-set',
			past.filter((t) => has(rows.get(t), ['effortdone', 'effortleft'])),
		);
	if (own) return own;
	// The scenarios below take their work from this one, if they are right below it and have none below.
	const all = result.project?.scenarios.filter((s) => s.active) ?? [];
	const work = (id: string): string =>
		result.bookings
			.filter((b) => b.scenario === id)
			.flatMap((b) =>
				b.intervals
					.filter(([s]) => base + s * 60 < until)
					.map(([s, e]) => `${b.task} ${b.resource} ${s} ${Math.min(e, (until - base) / 60)}`),
			)
			.sort()
			.join('\n');
	const mine = work(scenario);
	const apart = all.filter((s) => {
		if (s.id === scenario || !scenarioChain(index, s.id).includes(scenario)) return false;
		const direct = s.parent === scenario && !index.scenarios.some((x) => x.parent === s.id);
		return !direct || work(s.id) !== mine;
	});
	if (apart.length === 0) return null;
	return refused(
		'freeze-scenarios',
		index.scenarios.filter((s) => apart.some((x) => x.id === s.id)).map((s) => s.statement),
		{ affects: apart.map((s) => s.id) },
	);
}

/** Tasks that are over by the date and have an effort, with what is recorded by hand before the file. */
function doneTasks(ask: FreezeAsk, read: Reading): DoneTask[] {
	const out: DoneTask[] = [];
	for (const [task, row] of read.rows) {
		const size = sizeOf(row);
		if (row.past.length === 0 || row.past.length !== row.all.length) continue;
		if (size && size.keyword !== 'effort') continue;
		if (row.r.end === null || read.base + row.r.end * 60 > read.until) continue;
		// By hand in the order it is read; a person only macros book for comes last.
		const people = new Set([
			...ask.index.bookings.flatMap((b) => (b.task === task && b.resource ? [b.resource] : [])),
			...row.r.recorded.map((w) => w.resource),
		]);
		let before = 0;
		for (const person of people) {
			const spans = row.past.filter((w) => w.person === person).map((w) => w.at);
			for (const s of within(spans, read.hand.get(keyOf(task, person)) ?? []))
				before = add(before, slotsOf(read, s), read.efficiency(person));
		}
		out.push({ task, before });
	}
	return out;
}

/** The dates of a task sized by length or duration that is over, and would run again (module comment). */
function runsAgain({ base, until }: Reading, row: Row): { start: number; end: number } | null {
	const { r, past } = row;
	const size = sizeOf(row)?.keyword;
	if (r.start === null || r.end === null || r.allocate.length === 0) return null;
	if (size !== 'length' && size !== 'duration') return null;
	const [start, end] = [base + r.start * 60, base + r.end * 60];
	const again = past.length === 0 ? end <= until : size === 'duration' && end === until;
	return again ? { start, end } : null;
}

export function planFreeze(ask: FreezeAsk): FreezePlan | Refused {
	const got = ready(ask);
	if (isRefused(got)) return got;
	const { read, path, addFile } = got;
	const bad = inTheWay(ask, read);
	if (bad) return bad;
	const { rows, hand, base, until, scenario } = read;

	const items = new Map<string, FrozenItem[]>();
	const starts: FrozenStart[] = [];
	const warnings: FreezeWarning[] = [];
	for (const [task, row] of rows) {
		const { past, r, own } = row;
		const again = runsAgain(read, row);
		if (again) starts.push({ task, ...again });
		if (past.length === 0) continue;
		for (const { person, at } of past)
			for (const [start, end] of without([at], hand.get(keyOf(task, person)) ?? []))
				items.set(person, [...(items.get(person) ?? []), { task, start, end }]);
		const first = Math.min(...past.map((w) => w.at[0]));
		const start = r.start === null ? first : base + r.start * 60;
		if (!again && first > start && !own.some((a) => ['start', 'period'].includes(a.keyword)))
			starts.push({ task, start });
		const goesOn = r.end === null || base + r.end * 60 > until;
		if (goesOn && r.allocate.some((a) => a.persistent && a.candidates.length > 1))
			warnings.push({ kind: 'persistent', task });
	}
	const people = ask.result.resources.map((p) => ({
		resource: p.id,
		items: (items.get(p.id) ?? []).sort((a, b) => a.start - b.start),
	}));
	const { work, short } = orderPeople(people, doneTasks(ask, read), read.efficiency, read.slot);
	warnings.push(...short.map((task) => ({ kind: 'reopens' as const, task })));
	const intent = {
		type: 'freeze' as const,
		until: ask.day.trim(),
		scenario,
		work,
		starts,
		basedOn: ask.index.version,
	};
	const texts = frozenTexts(ask.ws, ask.index, intent);
	if (isRefused(texts)) return texts;
	const inWork = work.flatMap((w) => w.items);
	return {
		status: 'ready',
		path,
		addFile,
		intent,
		scenario,
		people: people.filter((p) => p.items.length > 0).length,
		tasks: new Set(inWork.map((it) => it.task)).size,
		behind: behindTasks(ask, read),
		warnings,
	};
}

export const recordedAt = (
	index: SymbolIndex,
	of: { readonly task?: TaskId; readonly resource?: string },
): SourceRange[] =>
	index.bookings
		.filter((b) => of.task === undefined || b.task === of.task)
		.filter((b) => of.resource === undefined || b.resource === of.resource)
		.map((b) => b.statement);

// The view builds on the types alone (freeze-types.ts); this module must give all of them.
({
	freezeState,
	lastFreezeDay,
	planFreeze,
	withWorkLeft,
	frozenTexts,
	freezeOutcome,
	findWayOut,
	recordedAt,
}) satisfies FreezeApi;
