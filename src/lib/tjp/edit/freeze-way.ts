// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The way out a view offers for an error of a frozen plan (ADR-0029 #11), tried before it is offered.
 *
 * `wayOut` (freeze-out.ts) says from the message what recorded work is in the way. Clearing it may bring the
 * next error, or not help at all: a task at a fixed date is still in the way, a message names no task. So
 * each clearing is scheduled first, and what the next error is about is cleared with it. When that ends
 * nowhere, all of the freeze goes (`unfreeze`). Null when the plan stops without its freeze too: then the
 * freeze is not what is wrong, and only Undo or an edit helps.
 */
import type { EngineMessage, ScheduleResult } from '../../../engine/protocol';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type { SymbolIndex } from '../index';
import { applyIntent } from './apply';
import './freeze';
import { bookingsPath } from './freeze-file';
import { clearing, wayOut } from './freeze-out';
import { textsOf } from './freeze-trial';
import type { FrozenFiles, WayOut } from './freeze-types';
import { afterChanges } from './task-verify';
import type { EditIntent, TaskId } from './types';

/** Clearings tried, each one schedule, before all of the freeze goes. */
const TRIES = 4;

/** The plan after `intent`, or null when it cannot be edited so. */
function after(ws: WorkspaceSnapshot, index: SymbolIndex, intent: EditIntent) {
	const r = applyIntent(ws, index, intent);
	if (r.status !== 'edit') return null;
	const next = afterChanges(
		{ ws, index, opts: {} },
		new Map(Object.entries(r.edit.changes)),
		(id) => id,
	);
	return { ws: next.snap, index: next.index, files: textsOf(next.snap) };
}

export async function findWayOut(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	message: EngineMessage,
	schedule: (files: FrozenFiles) => Promise<ScheduleResult>,
): Promise<WayOut | null> {
	const inOrder = (has: (id: TaskId) => boolean): TaskId[] => [...index.tasks.keys()].filter(has);
	const gone = new Set<TaskId>();
	let plan: ReturnType<typeof after> = { ws, index, files: {} };
	let error: EngineMessage | undefined = message;
	for (let i = 0; i < TRIES && plan && error; i++) {
		const before = gone.size;
		for (const id of wayOut(plan.ws, plan.index, error)?.tasks ?? []) gone.add(id);
		if (gone.size === before) break;
		const tasks = inOrder((id) => gone.has(id));
		const intent = clearing(ws, index, tasks);
		plan = after(ws, index, intent);
		if (!plan) break;
		const r = await schedule(plan.files);
		if (r.ok) return { intent, tasks, all: false };
		error = r.messages.find((m) => m.level === 'error' || m.level === 'fatal');
	}
	const intent = { type: 'unfreeze' as const };
	const bare = after(ws, index, intent);
	if (!bare || !(await schedule(bare.files)).ok) return null;
	const own = bookingsPath(ws.entry);
	const frozen = new Set([
		...index.bookings.filter((b) => b.statement.file === own).map((b) => b.task),
		...inOrder((id) => !!index.tasks.get(id)?.supplements.some((s) => s.block.file === own)),
	]);
	return { intent, tasks: inOrder((id) => frozen.has(id)), all: true };
}
