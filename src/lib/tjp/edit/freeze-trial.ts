// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The trial of a freeze (ADR-0029): the texts to schedule before anything is written, and what the two
 * results say. Recorded work can make a plan stop, and only the engine knows, so the app tries it first.
 */
import type { ChangeSet } from '@codemirror/state';
import type { ScheduleResult } from '../../../engine/protocol';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import { createFile } from '../document';
import type { SymbolIndex } from '../index';
import { applyIntent } from './apply';
import { restamp } from './batch';
import './freeze';
import { bookingsPath } from './freeze-file';
import { tasksNamed } from './freeze-out';
import type { FreezeOutcome, FrozenFiles, MovedTask } from './freeze-types';
import { afterChanges } from './task-verify';
import type { EditIntent, Noop, Refused, TaskId, WorkspacePath } from './types';

export const textsOf = (
	ws: WorkspaceSnapshot,
	changes: Readonly<Record<WorkspacePath, ChangeSet>> = {},
): FrozenFiles =>
	Object.fromEntries(
		[...ws.files].map(([p, f]) => [p, (changes[p]?.apply(f.text) ?? f.text).toString()]),
	);

export function frozenTexts(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	intent: EditIntent,
): FrozenFiles | Refused | Noop {
	const path = bookingsPath(ws.entry);
	const files = new Map(ws.files);
	if (!files.has(path)) files.set(path, createFile(path, '', 'global'));
	const ctx = { ws: { ...ws, files }, index, opts: {} };
	const next = afterChanges(ctx, new Map(), (id) => id);
	const step = restamp(intent, index.version, next.index.version);
	const r = applyIntent(next.snap, next.index, step);
	if (r.status !== 'edit') return r;
	return textsOf(next.snap, r.edit.changes);
}

/** Errors and warnings that come with recorded work: more of it than the task's effort. */
const OVER = /^overbooked_/;

export function freezeOutcome(
	before: ScheduleResult,
	after: ScheduleResult,
	scenario: string,
	changed: ReadonlySet<TaskId> = new Set(),
): FreezeOutcome {
	// None is there before: `planFreeze` takes only a plan that schedules.
	const errors = after.messages.filter((m) => m.level === 'error' || m.level === 'fatal');
	const ids = new Set(before.tasks.map((t) => t.id));
	const groups = new Set(before.tasks.map((t) => t.parent));
	const now = new Map(after.tasks.map((t) => [t.id, t.scenarios[scenario]]));
	const moved: MovedTask[] = [];
	for (const t of before.tasks) {
		const from = t.scenarios[scenario];
		if (!from || groups.has(t.id) || changed.has(t.id)) continue;
		const to = now.get(t.id) ?? { start: null, end: null };
		if (from.start !== to.start || from.end !== to.end)
			moved.push({
				task: t.id,
				from: { start: from.start, end: from.end },
				to: { start: to.start, end: to.end },
			});
	}
	return {
		errors,
		errorTasks: [...new Set(errors.flatMap((m) => tasksNamed(ids, m)))],
		moved,
		warnings: after.messages.filter((m) => m.level === 'warning' && OVER.test(m.id)).length,
	};
}
