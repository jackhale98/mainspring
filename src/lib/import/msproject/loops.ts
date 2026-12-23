// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The loops TaskJuggler finds where there are none. Its search (TaskScenario.rb `checkForLoops`) walks from
 * the end of a task back over what it waits for. A link to the start of a group leads it into the group, and
 * there it turns round at a milestone, as that starts and ends at once: from then on it walks forwards, and
 * aborts when it comes by a group it has been at. So this is a loop to it:
 *
 *     task all { task a { task m { milestone } } task b { milestone depends !a { onstart } } }
 *
 * `findLoop` is that search, step by step, in the same order; what it leaves out as already searched is part
 * of what it finds. Each link it stumbles over is written another way or left out:
 *
 * - When the later task comes after a milestone in the group anyway, the link says nothing more.
 * - When a milestone is what the group starts with, the link goes to the milestone.
 * - Else it is a note.
 */
import { edges, noteLink } from './links';
import { groupsOf, isGroup, type Item, type Link } from './model';
import type { Notes } from './notes';
import type { Outline } from './outline';
import type { Wall } from './types';
import { NO_WISH, type Wish } from './wishes';

/** Links mended one by one; a file with more is none that people wrote, and the rest is left out at once. */
const MAX_MENDS = 40;
/** Links with those that tasks have from their groups; more are not searched, for the time it takes. */
const MAX_LINKS = 500_000;
/** Milestones of a group that are tried as its first. */
const MAX_TRIES = 10;

interface Step {
	readonly item: number;
	readonly end: boolean;
	/** Whether the search comes from another task beside or above it, not from one in it. */
	readonly outside: boolean;
	readonly forward: boolean;
	/** The link it came over. */
	readonly link: Link | null;
}

/** The links on the first loop TaskJuggler would report; null when it finds none. */
export function findLoop(items: readonly Item[]): readonly Link[] | null {
	const at = new Map(items.map((item, n) => [item, n]));
	const kids: number[][] = items.map(() => []);
	const parent = items.map((item) => (item.parent ? (at.get(item.parent) ?? -1) : -1));
	parent.forEach((p, n) => p >= 0 && kids[p]?.push(n));
	const preds: { item: number; end: boolean; link: Link }[][] = items.map(() => []);
	const succs: { item: number; link: Link }[][] = items.map(() => []);
	// The links of a group are those of each task in it as well; a group comes before its tasks.
	for (const [n, item] of items.entries()) {
		const own = item.links.map((link) => ({
			item: at.get(link.from) ?? 0,
			end: link.type === 'fs',
			link,
		}));
		const all = [...(preds[parent[n] ?? -1] ?? []), ...own];
		preds[n] = all;
		for (const p of all) if (p.end) succs[p.item]?.push({ item: n, link: p.link });
	}

	/** Where the search goes from a step. */
	const next = ({ item, end, outside, forward }: Step): Step[] => {
		const it = items[item] as Item;
		if (outside && isGroup(it))
			return (kids[item] ?? []).map((k) => ({ item: k, end, outside, forward, link: null }));
		if (outside) {
			// Tasks are planned forwards here; dates.ts turns round only those that wait for nothing.
			const over = it.size.kind === 'milestone' || (forward && !end);
			return over ? [{ item, end: !end, outside: false, forward: !end, link: null }] : [];
		}
		const links = end
			? (succs[item] ?? []).map((l) => ({ ...l, end: false }))
			: (preds[item] ?? []);
		if (links.length > 0) return links.map((l) => ({ ...l, outside: true, forward }));
		const up = parent[item] ?? -1;
		return up < 0 ? [] : [{ item: up, end, outside: false, forward, link: null }];
	};

	for (const end of [false, true]) {
		const done = new Uint8Array(items.length * 4);
		const on = new Uint8Array(items.length * 2);
		const path: { step: Step; next: readonly Step[]; tried: number }[] = [];
		const place = (s: Step): number => 2 * s.item + (s.end ? 1 : 0);
		for (const [n, p] of parent.entries()) {
			if (p >= 0) continue;
			let step: Step | null = { item: n, end, outside: true, forward: !end, link: null };
			while (step || path.length > 0) {
				if (step) {
					const here = place(step);
					if (on[here]) {
						const loop = path.slice(path.findIndex((x) => place(x.step) === here) + 1);
						return [...loop.map((x) => x.step), step].flatMap((s) => s.link ?? []);
					}
					if (!done[2 * here + (step.outside ? 1 : 0)]) {
						on[here] = 1;
						path.push({ step, next: next(step), tried: 0 });
					}
				}
				const top = path[path.length - 1];
				if (!top) break;
				step = top.next[top.tried++] ?? null;
				if (step) continue;
				path.pop();
				on[place(top.step)] = 0;
				done[2 * place(top.step) + (top.step.outside ? 1 : 0)] = 1;
			}
		}
	}
	return null;
}

export function mendLoops(
	{ items }: Outline,
	wishes: ReadonlyMap<Item, Wish>,
	projectStart: Wall,
	notes: Notes,
): void {
	const drop = (l: Link, kind: 'group-start' | 'link-twice' | 'link-loop'): void => {
		l.to.links = l.to.links.filter((x) => x !== l);
		noteLink(notes, kind, l);
	};
	const intoGroup = (l: Link): boolean => l.type === 'ss' && isGroup(l.from);
	const dropAll = (): void => {
		for (const item of items) {
			const gone = item.links.filter(intoGroup);
			if (gone.length > 0) item.links = item.links.filter((l) => !intoGroup(l));
			for (const l of gone) noteLink(notes, 'group-start', l);
		}
	};
	const counts = new Map<Item, number>();
	let all = 0;
	for (const item of items) {
		const n = item.links.length + (item.parent ? (counts.get(item.parent) ?? 0) : 0);
		counts.set(item, n);
		all += n;
	}
	if (all > MAX_LINKS) return dropAll();
	for (let mends = 0; ; mends++) {
		const loop = findLoop(items);
		if (!loop) return;
		const links = loop.filter(intoGroup);
		if (links.length === 0) {
			// Links in a circle are out already (links.ts); this only makes sure that no plan is refused.
			const [last] = loop.slice(-1);
			if (!last) return;
			drop(last, 'link-loop');
		} else if (mends >= MAX_MENDS) dropAll();
		else if (!links.some((l) => mend(l))) drop(links[0] as Link, 'group-start');
	}

	/** Writes a link another way, if there is one. */
	function mend(l: Link): boolean {
		const at = new Map(items.map((item, n) => [item, n]));
		const next = edges(items, false);
		const after = (from: readonly Item[]): ReadonlySet<number> => {
			const found = new Set(from.map((i) => 2 * (at.get(i) ?? 0) + 1));
			for (const node of found) for (const b of next[node] ?? []) found.add(b);
			return found;
		};
		const startOf = (i: Item): number => 2 * (at.get(i) ?? 0);
		const inside = items.filter((i) => !isGroup(i) && groupsOf(i).includes(l.from));
		const points = inside.filter((i) => i.size.kind === 'milestone');
		if (l.gap === 0 && after(points).has(startOf(l.to))) {
			drop(l, 'link-twice');
			return true;
		}
		const early = inside.some((i) => (wishes.get(i)?.start?.at ?? projectStart) < projectStart);
		const isFree = (i: Item): boolean =>
			i.links.length === 0 && (wishes.get(i) ?? NO_WISH) === NO_WISH;
		const first = points.slice(0, MAX_TRIES).find((m) => {
			const between = groupsOf(m).slice(0, groupsOf(m).indexOf(l.from));
			// Nothing in the group can start before what waits for nothing and has no date.
			if (!early && [m, ...between].every(isFree)) return true;
			const reached = after([m]);
			return inside.every((i) => i === m || reached.has(startOf(i)));
		});
		// A second link between two tasks is refused, also one that comes from a group.
		const near = (i: Item): boolean =>
			i === l.to || groupsOf(i).includes(l.to) || groupsOf(l.to).includes(i);
		if (!first || items.some((i) => near(i) && i.links.some((x) => x.from === first))) return false;
		l.to.links = l.to.links.map((x) => (x === l ? { ...l, from: first, type: 'fs' } : x));
		return true;
	}
}
