// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Start to start with work, in the two cases TaskJuggler refuses. It gives work the first date it may have,
 * and moves it to the first hour someone has for it later. What reads the date in between starts too early
 * (`task_pred_before`; TaskScenario.rb `propagateDate`, `earliestStart`):
 *
 * - When the date is known from the outset, by a `start` or as the work waits for nothing. A milestone with
 *   that date, which the work then waits for, comes first.
 * - When the other task waits for a third one as well and reads both dates once that is done. It gets the
 *   start from a milestone that waits for nothing else.
 */
import { groupsOf, isBack, topOf, waits, type Item, type Link } from './model';
import type { Outline } from './outline';
import type { Wall } from './types';
import { WORDS } from './words';

const plainLink = (from: Item, to: Item, type: Link['type'] = 'fs'): Link => ({
	from,
	to,
	type,
	gap: 0,
	elapsed: false,
	back: false,
});

/** Makes `item` wait for a milestone on `date`, at the top, before its group (dates.ts). */
export function waitFor(tasks: Outline, item: Item, date: Wall): void {
	const from = tasks.insertBefore(topOf(item), WORDS.earliest(item.name));
	from.start = date;
	item.links.push(plainLink(from, item));
}

export function startsOf(tasks: Outline, projectStart: Wall, isEarly: (i: Item) => boolean): void {
	const { items } = tasks;
	const all = items.flatMap((to) => to.links.filter((l) => l.type === 'ss' && !l.back));
	const work = all.filter(({ from }) => from.size.kind === 'effort' && !isBack(from));

	let shared: Item | null = null;
	for (const { from } of work) {
		if (waits(from) || (from.start === null && from.parent)) continue;
		if (from.start !== null && from.start !== projectStart) waitFor(tasks, from, from.start);
		else {
			shared ??= tasks.insertBefore(items[0] as Item, WORDS.start);
			if (isEarly(from)) shared.start = projectStart;
			from.links.push(plainLink(shared, from));
		}
		from.start = null;
	}

	/** Groups with a task in them that has links. */
	const linked = new Set(items.filter((i) => i.links.some((l) => !l.back)).flatMap(groupsOf));
	const waitsForMore = (to: Item): boolean =>
		linked.has(to) ||
		[to, ...groupsOf(to)].reduce((n, i) => n + i.links.filter((l) => !l.back).length, 0) > 1;
	const begins = new Map<Item, Item>();
	for (const l of work) {
		if (!waitsForMore(l.to)) continue;
		let m = begins.get(l.from);
		if (!m) {
			m = tasks.insertBefore(topOf(l.to), WORDS.begins(l.from.name));
			m.links.push(plainLink(l.from, m, 'ss'));
			begins.set(l.from, m);
		}
		l.to.links[l.to.links.indexOf(l)] = { ...l, from: m, type: 'fs' };
	}
}
