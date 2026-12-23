// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Which dates and links the plan gets, such that TaskJuggler can schedule it (ADR-0027 #3, #4). It
 * refuses a task with a start before the end of what it depends on (`task_pred_before`), while Project
 * moves the task. So:
 *
 * - A date on a task that waits for no other is its `start`.
 * - On one that does, the date is a milestone that it depends on too, unless the links lead there anyway.
 *   The milestone stands before the task's group at the top: in a group that waits it would wait as well,
 *   and it would be the group's start.
 * - "Must finish on" is `end` when the task surely fits before it, else `maxend`, which only warns.
 * - "As late as possible" is links written in the predecessor (`precedes`), which TaskJuggler then plans
 *   back from the other task; `scheduling alap` alone takes its end from nowhere. Only where the predecessor
 *   waits for nothing, surely fits, and nothing goes in a circle.
 */
import type { WorkCalendar } from './calendar';
import { soonest, fits } from './estimate';
import { order } from './links';
import { groupsOf, isBack, isGroup, waits, type Item, type Link } from './model';
import type { Notes } from './notes';
import type { Outline } from './outline';
import { startsOf, waitFor } from './starts';
import type { Wall } from './types';
import { NO_WISH, type Wish } from './wishes';

export interface Frame {
	/** Where the project starts, the first date in the plan, and where its frame opens. */
	readonly start: Wall;
	readonly first: Wall;
	readonly open: Wall;
}

/** Takes links that `precedes` wrote back to their successors, which then wait and cannot have any either. */
function unflip(from: Item): void {
	const all = [from];
	for (const item of all) {
		for (const l of item.ahead) {
			l.back = false;
			all.push(l.to);
		}
		item.ahead = [];
	}
}

/** Turns round the links of tasks that are as late as possible, where `precedes` can write them. */
function flip(tasks: Outline, wishes: ReadonlyMap<Item, Wish>): Item[] {
	const after = new Map<Item, Link[]>();
	for (const item of tasks.items)
		for (const l of item.links) {
			if (!wishes.get(l.from)?.late) continue;
			const list = after.get(l.from);
			if (list) list.push(l);
			else after.set(l.from, [l]);
		}
	const out: Item[] = [];
	for (const [from, links] of after) {
		if (isGroup(from) || waits(from)) continue;
		if (links.some((l) => l.type === 'ss' || isGroup(l.to))) continue;
		for (const l of links) l.back = true;
		from.ahead = links;
		out.push(from);
	}
	return out;
}

export function datesOf(
	tasks: Outline,
	wishes: ReadonlyMap<Item, Wish>,
	frame: Frame,
	usual: WorkCalendar,
	notes: Notes,
): void {
	const { items } = tasks;
	const at = new Map(items.map((item, n) => [item, n]));
	/** The soonest start (2n) and end (2n + 1) of each. */
	let soon = new Float64Array(items.length * 2);
	const soonOf = (item: Item, end: boolean): Wall =>
		soon[2 * (at.get(item) ?? 0) + (end ? 1 : 0)] ?? 0;
	const gapEnd = (from: Wall, l: Link): Wall =>
		l.elapsed ? from + l.gap : (usual.after(from, l.gap) ?? from);

	/** The soonest dates; `decide` says when an item starts, from what its links and groups say. */
	const pass = (sorted: readonly number[], decide: (item: Item, base: Wall) => Wall): void => {
		soon = new Float64Array(items.length * 2).fill(frame.first);
		for (const node of sorted) {
			const item = items[node >> 1] as Item;
			if (node % 2 === 0) {
				let base = item.parent ? soonOf(item.parent, false) : frame.first;
				for (const l of item.links)
					if (!l.back) base = Math.max(base, gapEnd(soonOf(l.from, l.type === 'fs'), l));
				soon[node] = isBack(item) ? base : decide(item, base);
			} else if (isGroup(item))
				soon[node] = Math.max(
					...bounded(item.kids.map((k) => soonOf(k, true))),
					soonOf(item, false),
				);
			else {
				// Nothing is known of when one planned back starts, but that its group has.
				const start = isBack(item)
					? item.parent
						? soonOf(item.parent, false)
						: frame.first
					: soonOf(item, false);
				soon[node] = soonest(item, start, usual) ?? start;
			}
		}
	};
	/** Where the group an item is in starts at the soonest; it may not start before. */
	const floor = (item: Item): Wall => (item.parent ? soonOf(item.parent, false) : frame.first);

	// 1. Links written in the predecessor: first those that go in no circle, then those that fit.
	const flipped = flip(tasks, wishes);
	const unflipStuck = (all: boolean): void => {
		const { left } = order(items);
		if (left.size === 0) return;
		for (const from of flipped) if (all || left.has(2 * (at.get(from) ?? 0) + 1)) unflip(from);
	};
	if (flipped.length > 0) {
		unflipStuck(false);
		pass(order(items).sorted, (item, base) => {
			const wish = wishes.get(item)?.start;
			return wish && !(wish.hard && waits(item)) ? Math.max(base, wish.at) : base;
		});
		const isLate = (l: Link): boolean => {
			const until = soonOf(l.to, false);
			const from = floor(l.from);
			const end = l.elapsed ? until - l.gap : usual.after(from, usual.between(from, until) - l.gap);
			return end === null || usual.between(from, until) < l.gap || !fits(l.from, from, end, usual);
		};
		for (const from of flipped.filter((f) => f.ahead.some(isLate))) unflip(from);
		unflipStuck(true);
	}

	// 2. The dates of the tasks themselves.
	const isEarly = earlyBird(usual, frame);
	const { sorted } = order(items);
	pass(sorted, (item, base) => {
		const { start: wish, finish } = wishes.get(item) ?? NO_WISH;
		if (finish !== null) {
			if (!waits(item) && fits(item, floor(item), finish, usual)) {
				item.end = finish;
				return base;
			}
			item.maxend = item.maxend === null ? finish : Math.min(finish, item.maxend);
			notes.add('fixed-finish', item.name);
		}
		const waiting = waits(item);
		if (!wish) return isGroup(item) || waiting ? base : anchor(item, base);
		if (wish.hard && !waiting) {
			if (base > wish.at) notes.add('date-in-group', item.name);
			return (item.start = Math.max(base, wish.at));
		}
		const least = waiting ? base : Math.max(base, frame.start);
		if (isCovered(item, least, wish.at, wish.hard)) {
			notes.add(wish.hard && least > wish.at ? 'fixed-start' : 'date-covered', item.name);
			// The tasks of a group may have earlier dates of their own.
			return isGroup(item) || waiting ? base : anchor(item, base);
		}
		if (!waiting) return (item.start = wish.at);
		if (wish.hard) notes.add('fixed-start', item.name);
		waitFor(tasks, item, wish.at);
		return wish.at;
	});
	for (const [item, wish] of wishes)
		if (wish.late && item.ahead.length === 0) notes.add('late-as-possible', item.name);

	startsOf(tasks, frame.start, isEarly);

	/** A task that waits for nothing starts with its group or the project; not before the project does. */
	function anchor(item: Item, base: Wall): Wall {
		// One that others are planned back from does not get its group's or the project's start by itself.
		if (item.links.some((l) => l.back)) return (item.start = Math.max(base, frame.start));
		if (groupsOf(item).some((g) => g.start !== null)) return base;
		if (isEarly(item)) item.start = frame.start;
		return Math.max(base, frame.start);
	}
	/** Whether a task that may start at `least` starts no earlier than `date` by itself. */
	function isCovered(item: Item, least: Wall, date: Wall, hard: boolean): boolean {
		if (least >= date) return true;
		if (item.size.kind === 'duration') return false;
		// Project's own date for a task planned by hand that follows its links: a part of a day is nothing.
		const some = hard ? usual.perDay - 1 : 0;
		const own = item.crew.map((c) => c.person.calendar);
		return [usual, ...own].every((c) => c.between(least, date) <= some);
	}
}

/** `Math.max(...list)` for lists of any length. */
const bounded = (list: readonly number[]): number[] =>
	list.length === 0 ? [] : [list.reduce((a, b) => Math.max(a, b))];

/**
 * Tells whether a task that waits for nothing would start before the project does: the plan's frame begins
 * at midnight or somewhat before (zone.ts), and the project maybe at 10:00, or later than its first task.
 */
function earlyBird(usual: WorkCalendar, { start, open }: Frame): (item: Item) => boolean {
	const known = new Map<WorkCalendar, boolean>();
	return ({ size, crew }) => {
		if (size.kind === 'duration' && start > open) return true;
		const all = size.kind === 'effort' ? crew.map((c) => c.person.calendar) : [usual];
		return all.some((c) => {
			let is = known.get(c);
			if (is === undefined) known.set(c, (is = c.between(open, start) > 0));
			return is;
		});
	};
}
