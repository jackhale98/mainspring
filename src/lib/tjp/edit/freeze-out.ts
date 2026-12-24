// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The way out of an error of a frozen plan (ADR-0029). Recorded work does not move, so when a task before it
 * takes longer, TaskJuggler stops: "Task b must start after end of task a". Clearing one of the tasks in the
 * way is not enough: its work goes after the status date, and every later task that has begun is
 * then in the way of it. So `wayOut` clears the task the message is about and all recorded work that comes
 * after it, in one edit.
 *
 * It reads the text and the message alone, as a plan that does not schedule has no result. Null when the
 * message is not about recorded work, or none is there to clear. Whether it helps is for freeze-way.ts.
 */
import type { EngineMessage } from '../../../engine/protocol';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type { SymbolIndex } from '../index';
import { bookingScenario } from './bookings-checks';
import { depOnEnd, topScenario } from './dep-graph';
import { bookingsPath } from './freeze-file';
import type { IntentOf, TaskId } from './types';

const under = (index: SymbolIndex, id: TaskId): TaskId[] => [
	id,
	...(index.tasks.get(id)?.children ?? []).flatMap((c) => under(index, c)),
];

/**
 * The tasks that wait for `from`, by any chain of dependencies: also through the groups they are in, and
 * those of any scenario. `ends`: the first step only by links from the end of `from` (its start stays).
 */
export function laterThan(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	from: TaskId,
	ends = false,
): Set<TaskId> {
	const next = new Map<TaskId, { readonly to: TaskId; readonly onEnd: boolean }[]>();
	for (const d of index.dependencies) {
		if (d.pred === null || d.succ === null) continue;
		// A `precedes` hangs on this task's end; its `onend` says which end of the other one.
		const onEnd = d.form === 'precedes' || depOnEnd(ws, d);
		next.set(d.pred, [...(next.get(d.pred) ?? []), { to: d.succ, onEnd }]);
	}
	const seen = new Set<TaskId>();
	const open = under(index, from);
	const first = new Set(open);
	for (let id = open.pop(); id !== undefined; id = open.pop()) {
		for (let up: TaskId | null = id; up !== null; up = index.tasks.get(up)?.parent ?? null)
			for (const { to, onEnd } of next.get(up) ?? []) {
				if (ends && first.has(id) && !onEnd) continue;
				for (const t of under(index, to))
					if (!seen.has(t) && !first.has(t)) {
						seen.add(t);
						open.push(t);
					}
			}
	}
	return seen;
}

/**
 * What `task` waits for, by any chain of dependencies, as in `laterThan`: the tasks that have to be `over`
 * before it begins, and those that only have to have `begun`.
 */
export function soonerThan(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	task: TaskId,
): { readonly over: ReadonlySet<TaskId>; readonly begun: ReadonlySet<TaskId> } {
	const over = new Set<TaskId>();
	const begun = new Set([task]);
	const open = [task];
	for (let id = open.pop(); id !== undefined; id = open.pop())
		for (let up: TaskId | null = id; up !== null; up = index.tasks.get(up)?.parent ?? null)
			for (const d of index.dependencies) {
				if (d.succ !== up || d.pred === null) continue;
				const onEnd = d.form === 'precedes' || depOnEnd(ws, d);
				for (const t of under(index, d.pred)) {
					if (onEnd) over.add(t);
					if (!begun.has(t)) {
						begun.add(t);
						open.push(t);
					}
				}
			}
	begun.delete(task);
	return { over, begun };
}

/** Where a message names the task whose recorded work is in the way. */
const ABOUT: Readonly<Record<string, 'first' | 'last' | 'alone'>> = {
	task_pred_before: 'first',
	// "Task a must end before start of task b": the later one.
	task_succ_after: 'last',
	impossible_start_dep: 'first',
	impossible_end_dep: 'first',
	// A finished one that is to start later: its recorded work ends before that.
	start_after_end: 'first',
	task_start_in_parent: 'first',
	task_end_in_parent: 'first',
	container_booking: 'first',
	// It stands where the task before it ends, so what follows can stay.
	milestone_booking: 'alone',
	booking_forward_only: 'first',
	alap_booking: 'first',
	bookings_and_effort: 'alone',
	// Said where the bookings file is read: the task got a subtask or became a milestone.
	booking_milestone: 'alone',
	booking_no_leaf: 'alone',
};

/** The tasks a message names, in its order. */
export function tasksNamed(tasks: { has(id: TaskId): boolean }, m: EngineMessage): TaskId[] {
	const out: TaskId[] = [];
	for (const [, id] of m.text.matchAll(/\b(?:task|milestone) ([A-Za-z_][\w.]*\w|[A-Za-z_])/gi))
		if (id !== undefined && tasks.has(id)) out.push(id);
	return out;
}

/** The task whose text a message points to. */
function taskAt(ws: WorkspaceSnapshot, index: SymbolIndex, m: EngineMessage): TaskId | null {
	const file = m.file === null ? undefined : ws.files.get(m.file);
	if (!file || m.file === null || m.line === null || m.line > file.text.lines) return null;
	const line = file.text.line(m.line);
	for (const b of index.bookings)
		if (b.statement.file === m.file && b.statement.from >= line.from && b.statement.from <= line.to)
			return b.task;
	const at = line.from + (/^\s*/.exec(line.text)?.[0].length ?? 0);
	const hit = index.symbolAt(m.file, at);
	return hit?.kind === 'task' ? hit.id : null;
}

const trackedIn = (ws: WorkspaceSnapshot, index: SymbolIndex): string =>
	bookingScenario(ws, index) ?? topScenario(index);

/** The edit that clears all recorded work of `tasks`. */
export function clearing(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	tasks: readonly TaskId[],
): IntentOf<'batch'> {
	const scenario = trackedIn(ws, index);
	return {
		type: 'batch',
		intents: tasks.map((task) => ({
			type: 'clearBookings',
			of: { task, resource: null },
			scenario,
			start: null,
			end: null,
		})),
	};
}

export function wayOut(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	message: EngineMessage,
): { readonly intent: IntentOf<'batch'>; readonly tasks: readonly TaskId[] } | null {
	const about = ABOUT[message.id];
	if (!about) return null;
	const named = tasksNamed(index.tasks, message);
	const seed = (about === 'last' ? named.at(-1) : named[0]) ?? taskAt(ws, index, message);
	if (!seed) return null;
	const scenario = trackedIn(ws, index);
	const recorded = new Set(
		index.bookings
			.filter((b) => (b.scenario ?? topScenario(index)) === scenario)
			.map((b) => b.task),
	);
	// Those a freeze wrote dates for alone.
	const own = bookingsPath(ws.entry);
	for (const [id, t] of index.tasks)
		if (t.supplements.some((s) => s.block.file === own)) recorded.add(id);
	const wanted = new Set([
		...under(index, seed),
		...(about === 'alone' ? [] : laterThan(ws, index, seed)),
	]);
	const tasks = [...index.tasks.keys()].filter((t) => wanted.has(t) && recorded.has(t));
	if (tasks.length === 0) return null;
	return { tasks, intent: clearing(ws, index, tasks) };
}
