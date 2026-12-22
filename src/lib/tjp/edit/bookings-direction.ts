// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Which tasks TaskJuggler takes recorded work of: those planned forwards, and those it counts as
 * scheduled before it reads their bookings (`booking_forward_only`). Apart from bookings-checks.ts
 * because allocating people (allocation.ts) needs it too, and that one loads with the app.
 */
import type { SymbolIndex, TaskSymbol } from '../index';
import { taskState, topScenario, type TaskState } from './dep-graph';
import { refused, type EditContext, type Refused } from './types';

const scenarioParent = (index: SymbolIndex, id: string): string | null =>
	index.scenarios.find((s) => s.id === id)?.parent ?? null;

/** `id` and the scenarios above it, nearest first. */
export function scenarioChain(index: SymbolIndex, id: string): string[] {
	const out: string[] = [];
	for (let s: string | null = id; s !== null && !out.includes(s); s = scenarioParent(index, s))
		out.push(s);
	return out;
}

/** Whether TaskJuggler takes a booking of the task as it is planned: forwards, or already scheduled. */
export function planned(
	ctx: EditContext,
	sym: TaskSymbol,
	scenario: string,
	state: TaskState,
): boolean {
	const chain = scenarioChain(ctx.index, scenario);
	const scheduled = sym.attrs.some(
		(a) => a.keyword === 'scheduled' && (a.scenario === null || chain.includes(a.scenario)),
	);
	return state.forward || scheduled || onlyDates(state);
}

/** A task that is only its two dates counts as scheduled before its bookings are read (TaskScenario.rb:121). */
const onlyDates = (s: TaskState): boolean => s.start && s.end && !s.sizing && s.allocs.length === 0;

/**
 * `booking-alap` when allocating someone to `sym` (or to a group, whose tasks inherit it) leaves a
 * task that is only its two dates, planned backwards, with recorded work TaskJuggler then refuses.
 */
export function checkAllocated(ctx: EditContext, sym: TaskSymbol): Refused | null {
	const { ws, index } = ctx;
	const booked = new Set(index.bookings.map((b) => b.task));
	for (const id of booked) {
		const task = id === null ? undefined : index.tasks.get(id);
		if (!task) continue;
		let up: TaskSymbol | undefined = task;
		while (up && up.id !== sym.id) up = up.parent === null ? undefined : index.tasks.get(up.parent);
		if (!up) continue;
		const ids =
			index.scenarios.length > 0 ? index.scenarios.map((s) => s.id) : [topScenario(index)];
		for (const sc of ids) {
			const { state } = taskState(ws, index, task.id, sc);
			const after = { ...state, allocs: [...state.allocs, null] };
			if (planned(ctx, task, sc, state) && !planned(ctx, task, sc, after))
				return refused('booking-alap', [task.decl.header]);
		}
	}
	return null;
}
