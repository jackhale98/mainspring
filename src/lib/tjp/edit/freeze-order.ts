// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The order the people of a freeze are written in (ADR-0029). TaskJuggler adds a task's effort up in floating
 * point, a person's efficiency for each booked slot, in the order the lines stand. The scheduler added slot
 * by slot, the file adds person by person, and 23.999999999999993 of 24 hours is not finished: the
 * task goes on after the date and pushes everything behind it.
 *
 * So for each task that is over by the date the sum is taken as TaskJuggler will take it, after what is
 * recorded by hand. Where it stays just below a whole number of slots (an effort is one), another order of
 * the task's people is looked for: first by moving their blocks, which keeps one block for each person;
 * where two tasks want different orders, by blocks of their own for that task at the end. A task no order
 * helps is reported: the trial run then says what it moves.
 */
import type { FrozenItem, FrozenWork, ResourceId, TaskId } from './types';

/** A task with an effort that is over by the date. */
export interface DoneTask {
	readonly task: TaskId;
	/** What the lines before the bookings file come to, as TaskJuggler adds it up. */
	readonly before: number;
}

export interface Ordered {
	readonly work: readonly FrozenWork[];
	/** Tasks whose hours add up to just less than the effort in any order. */
	readonly short: readonly TaskId[];
}

/** Orders tried for one task: all of up to five people. */
const TRIES = 120;

/** `before` and then `slots` times `efficiency`, one at a time, as TaskJuggler adds. */
export function add(before: number, slots: number, efficiency: number): number {
	let sum = before;
	for (let i = 0; i < slots; i++) sum += efficiency;
	return sum;
}

const isShort = (sum: number): boolean => {
	const whole = Math.round(sum);
	return sum < whole && whole - sum < 1e-6;
};

/** The orders of `list`, the given one first; stops at `TRIES`. */
function* orders<T>(list: readonly T[]): Generator<readonly T[]> {
	let left = TRIES;
	function* rest(done: readonly T[], open: readonly T[]): Generator<readonly T[]> {
		if (left <= 0) return;
		if (open.length === 0) {
			left--;
			yield done;
		}
		for (const [i, x] of open.entries())
			yield* rest([...done, x], [...open.slice(0, i), ...open.slice(i + 1)]);
	}
	yield* rest([], list);
}

export function orderPeople(
	work: readonly FrozenWork[],
	done: readonly DoneTask[],
	efficiency: (resource: ResourceId) => number,
	/** Seconds in a slot. */
	slot: number,
): Ordered {
	const slotsOf = (items: readonly FrozenItem[], task: TaskId): number =>
		items.reduce((n, it) => (it.task === task ? n + (it.end - it.start) / slot : n), 0);
	const sum = (list: readonly FrozenWork[], t: DoneTask): number =>
		list.reduce(
			(s, w) => add(s, Math.round(slotsOf(w.items, t.task)), efficiency(w.resource)),
			t.before,
		);
	const on = (w: FrozenWork, task: TaskId): boolean => w.items.some((it) => it.task === task);
	const shortIn = (list: readonly FrozenWork[]): DoneTask[] =>
		done.filter((t) => isShort(sum(list, t)));

	let list = work;
	let open = shortIn(list);
	const short: TaskId[] = [];
	const settled = new Set<TaskId>();
	const alone: FrozenWork[] = [];
	for (let t = open[0]; t; t = open[0]) {
		const { task } = t;
		const people = list.filter((w) => on(w, task));
		let split: readonly FrozenWork[] | null = null;
		let moved: readonly FrozenWork[] | null = null;
		for (const order of orders(people)) {
			if (isShort(sum(order, t))) continue;
			split ??= order;
			let i = 0;
			const next = list.map((w) => (on(w, task) ? (order[i++] as FrozenWork) : w));
			if (shortIn(next).filter((x) => !settled.has(x.task)).length < open.length) {
				moved = next;
				break;
			}
		}
		if (moved) list = moved;
		else if (split) {
			// Its lines leave the people's own blocks, so no other sum changes.
			const own = (w: FrozenWork, mine: boolean): FrozenWork => ({
				...w,
				items: w.items.filter((it) => (it.task === task) === mine),
			});
			alone.push(...split.map((w) => own(w, true)));
			list = list.map((w) => own(w, false));
		} else short.push(task);
		if (!moved) settled.add(task);
		open = shortIn(list).filter((x) => !settled.has(x.task));
	}
	return { work: [...list, ...alone], short };
}
