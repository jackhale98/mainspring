// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The links of the plan. TaskJuggler refuses a plan for one link it cannot take, so each is checked
 * against TaskScenario.rb `checkDependency` and the note names those that are left out:
 *
 * - to a task that is not in the plan or in the file, or of another file;
 * - between a group and a task in it;
 * - twice between two tasks, also when a group has the link and a task in it has it again, or when others say
 *   it already;
 * - in a loop. Project refuses those of its own, but reads a group's start as the start of its first
 *   task, while TaskJuggler gives a group a date once all tasks in it have theirs.
 *
 * A milestone starts and ends at once, and links to it are finish to start: with `onstart`, TaskJuggler's
 * search for loops goes on from the milestone's end and may find one that is none (`checkForLoops`).
 *
 * - past a chain of about 500 tasks: TaskJuggler follows one by recursion, and in the browser its stack ends
 *   between 1,000 and 1,500 of them. The longest chain in a real plan is far shorter.
 *
 * Start to finish does not exist, nor does a lead: the link stays without it. A lag is `gaplength`, which
 * counts the project's working time, or `gapduration` for elapsed time.
 */
import { groupsOf, isGroup, type Item, type Link } from './model';
import type { Notes } from './notes';
import type { Outline } from './outline';
import type { Grid } from './size';
import type { MspLink } from './types';

const named = (l: Pick<Link, 'from' | 'to'>): string => `${l.from.name} > ${l.to.name}`;
export const noteLink = (notes: Notes, kind: Parameters<Notes['add']>[0], l: Link): void =>
	notes.add(kind, named(l));

/** The lag in minutes; a percentage is of the predecessor's length in the file. */
function lagOf(l: MspLink, from: Item): number {
	return l.unit === 'percent' ? ((from.task?.duration ?? 0) * l.lag) / 100 : l.lag;
}

const typeOf = (type: Link['type'], from: Item, to: Item): Link['type'] =>
	(type === 'ss' && from.size.kind === 'milestone') ||
	(type === 'ff' && to.size.kind === 'milestone')
		? 'fs'
		: type;

export function linksOf(tasks: Outline, grid: Grid, notes: Notes): void {
	for (const to of tasks.items) {
		const seen = new Set<Item>();
		const above = groupsOf(to);
		// The groups come first in `items`, so theirs are known.
		for (const g of above) for (const l of g.links) seen.add(l.from);
		for (const l of to.task?.links ?? []) {
			const from = l.uid === null ? undefined : tasks.byUid.get(l.uid);
			if (l.crossProject) notes.add('link-external', to.name);
			else if (!from) {
				const name = l.uid === null ? undefined : tasks.gone.get(l.uid);
				notes.add('link-lost', name === undefined ? to.name : `${name} > ${to.name}`);
			} else if (from === to || above.includes(from) || groupsOf(from).includes(to))
				notes.add('link-group', named({ from, to }));
			else if (seen.has(from)) notes.add('link-twice', named({ from, to }));
			else if (l.type === 'sf') notes.add('start-to-finish', named({ from, to }));
			else {
				seen.add(from);
				const lag = lagOf(l, from);
				if (lag < 0) notes.add('lead', named({ from, to }));
				if (l.unit === 'percent' && lag > 0) notes.add('percent-lag', named({ from, to }));
				const elapsed = l.unit === 'elapsed' || (l.unit === 'percent' && !!from.task?.elapsed);
				to.links.push({
					from,
					to,
					type: typeOf(l.type, from, to),
					gap: grid.gap(Math.max(0, lag)),
					elapsed,
					back: false,
				});
			}
		}
	}
	dropLoops(tasks, notes);
	dropImplied(tasks.items, notes);
	cutChains(tasks.items, notes);
}

/**
 * What has to be known first, for the start (2n) and the end (2n + 1) of each item n of `items`: the
 * edges `before -> after` (TaskScenario.rb `propagateDate`, `scheduleContainer`). A group's start is known
 * with its end; without `known`, an edge says only what comes before what.
 */
function edges(items: readonly Item[], known = true): readonly (readonly number[])[] {
	const at = new Map(items.map((item, n) => [item, n]));
	const next: number[][] = items.flatMap(() => [[], []]);
	const edge = (a: number, b: number): void => void next[a]?.push(b);
	for (const [n, item] of items.entries()) {
		const group = item.parent ? at.get(item.parent) : undefined;
		if (group !== undefined) {
			edge(2 * group, 2 * n);
			edge(2 * n + 1, 2 * group + 1);
		}
		// A task is planned forwards from its start, or back from its end.
		if (!isGroup(item))
			if (item.ahead.length > 0) edge(2 * n + 1, 2 * n);
			else edge(2 * n, 2 * n + 1);
		for (const l of item.links) {
			const from = at.get(l.from) ?? 0;
			if (l.type === 'ff') {
				if (l.back) edge(2 * n + 1, 2 * from + 1);
			} else if (l.back) edge(2 * n, 2 * from + 1);
			else edge(2 * from + (l.type === 'ss' && !(known && isGroup(l.from)) ? 0 : 1), 2 * n);
		}
	}
	return next;
}

/** The starts and ends in an order in which they can be known, and those left that wait in a circle. */
export function order(items: readonly Item[]): { sorted: number[]; left: Set<number> } {
	const next = edges(items);
	const needs = new Int32Array(next.length);
	for (const list of next) for (const b of list) needs[b] = (needs[b] ?? 0) + 1;
	const sorted: number[] = [];
	for (let i = 0; i < needs.length; i++) if (needs[i] === 0) sorted.push(i);
	for (let i = 0; i < sorted.length; i++)
		for (const b of next[sorted[i] as number] ?? [])
			if ((needs[b] = (needs[b] ?? 0) - 1) === 0) sorted.push(b);
	const done = new Set(sorted);
	const left = new Set<number>();
	for (let i = 0; i < needs.length; i++) if (!done.has(i)) left.add(i);
	return { sorted, left };
}

/**
 * Without loops: of the links between tasks in one, those stay that go down the list of tasks. Such links
 * alone cannot make a loop, and finding the fewest to leave out would take far longer.
 */
function dropLoops({ items }: Outline, notes: Notes): void {
	const { left } = order(items);
	if (left.size === 0) return;
	const at = new Map(items.map((item, n) => [item, n]));
	const stuck = (item: Item): boolean => {
		const n = at.get(item) ?? 0;
		return left.has(2 * n) || left.has(2 * n + 1);
	};
	for (const to of items)
		to.links = to.links.filter((l) => {
			const keep =
				l.type === 'ff' ||
				!stuck(l.from) ||
				!stuck(to) ||
				(at.get(l.from) ?? 0) < (at.get(to) ?? 0);
			if (!keep) noteLink(notes, 'link-loop', l);
			return keep;
		});
}

/** Groups looked at in full, at most; a file with more is none that people wrote. */
const MAX_LOOKS = 300;

/**
 * Start to start with a group that has a milestone in it, for a task that comes after the milestone anyway:
 * the link says nothing more, and TaskJuggler's search for loops, which goes on from the milestone's end,
 * would find one.
 */
function dropImplied(items: readonly Item[], notes: Notes): void {
	const links = items.flatMap((to) => to.links.filter((l) => l.type === 'ss' && isGroup(l.from)));
	if (links.length === 0) return;
	const at = new Map(items.map((item, n) => [item, n]));
	const next = edges(items, false);
	const after = new Map<Item, ReadonlySet<number> | null>();
	for (const l of links) {
		let reached = after.get(l.from);
		if (reached === undefined) {
			const first = items.filter(
				(i) => i.size.kind === 'milestone' && groupsOf(i).includes(l.from),
			);
			const found = new Set(first.map((i) => 2 * (at.get(i) ?? 0) + 1));
			for (const node of found) for (const b of next[node] ?? []) found.add(b);
			reached = after.size < MAX_LOOKS ? found : null;
			after.set(l.from, reached);
		}
		if (reached?.has(2 * (at.get(l.to) ?? 0)) ?? true) {
			l.to.links = l.to.links.filter((x) => x !== l);
			noteLink(notes, 'link-twice', l);
		}
	}
}

/** Starts and ends in a row (`edges`); two for each task. */
const MAX_CHAIN = 1000;

function cutChains(items: readonly Item[], notes: Notes): void {
	const at = new Map(items.map((item, n) => [item, n]));
	const depth = new Int32Array(items.length * 2);
	for (const node of order(items).sorted) {
		const n = node >> 1;
		const item = items[n] as Item;
		const reach = (from: number): void => {
			depth[node] = Math.max(depth[node] ?? 0, (depth[from] ?? 0) + 1);
		};
		if (node % 2 === 0) {
			if (item.parent) reach(2 * (at.get(item.parent) ?? 0));
			item.links = item.links.filter((l) => {
				const from = 2 * (at.get(l.from) ?? 0) + (l.type === 'ss' && !isGroup(l.from) ? 0 : 1);
				if (l.type === 'ff') return true;
				if ((depth[from] ?? 0) >= MAX_CHAIN) {
					noteLink(notes, 'long-chain', l);
					return false;
				}
				reach(from);
				return true;
			});
		} else if (isGroup(item)) for (const k of item.kids) reach(2 * (at.get(k) ?? 0) + 1);
		else reach(node - 1);
	}
}
