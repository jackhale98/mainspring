// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Tasks whose dates wait for each other, for link-ends.ts. No loop of time points: `precedes b
 * { onend }` in `a` and `depends a` in `c` before `b` can hold together, yet TaskJuggler never starts,
 * as `a` is planned back from the end of `b`, and `b` forward from `c`, from `a` ("Some tasks reference
 * each other", then `not_scheduled`). TaskScenario.rb `propagateDateToDep`, checked with native tj3:
 *
 * - a leaf planned forwards without a `start` waits for every task it `depends` on, one planned
 *   backwards without an `end` for every task it `precedes`, both also from the lists it takes over
 *   from its parent;
 * - a group has no date before all below it have theirs.
 */
import type { TaskId } from '../index';
import { stateReader } from './dep-graph';
import type { EditContext } from './types';

/** The first of these tasks, or below them, that waits for itself in `scenario`; null when none. */
export function waitsForItself(
	{ ws, index }: EditContext,
	scenario: string,
	ids: readonly TaskId[],
): TaskId | null {
	const read = stateReader(ws, index, scenario);
	const leaves = (id: TaskId): TaskId[] => {
		const children = index.tasks.get(id)?.children ?? [];
		return children.length === 0 ? [id] : children.flatMap(leaves);
	};
	const waits = new Map<TaskId, TaskId[]>();
	const next = (id: TaskId): TaskId[] => {
		let out = waits.get(id);
		if (!out) {
			const { state: s } = read(id);
			const deps = s.forward ? (s.start ? [] : s.depends) : s.end ? [] : s.precedes;
			out = deps.filter((d) => index.tasks.has(d.target)).flatMap((d) => leaves(d.target));
			waits.set(id, out);
		}
		return out;
	};
	for (const id of new Set(ids.flatMap(leaves))) {
		const seen = new Set<TaskId>();
		const todo = [...next(id)];
		for (let at = todo.pop(); at !== undefined; at = todo.pop()) {
			if (at === id) return id;
			if (seen.has(at)) continue;
			seen.add(at);
			todo.push(...next(at));
		}
	}
	return null;
}
