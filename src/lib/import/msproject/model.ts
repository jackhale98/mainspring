// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The plan between the file and its text: the tasks as they will be written, with what each says. The
 * modules fill it one after the other: outline.ts, people.ts, links.ts, dates.ts, frame.ts; print.ts
 * writes it.
 */
import type { WorkCalendar } from './calendar';
import type { MspResource, MspTask, Wall } from './types';

export interface Person {
	readonly from: MspResource;
	readonly id: string;
	readonly name: string;
	readonly calendar: WorkCalendar;
	/** What a working hour of theirs is worth: `MaxUnits` over 100 %, for a team. */
	readonly efficiency: number;
	/** Working minutes of a usual day. */
	readonly perDay: number;
	/** The daily limit for `MaxUnits` under 100 %, in minutes. */
	limit: number | null;
	/** All their work in the plan, in minutes of their time. */
	load: number;
}

/** A person on a task. */
export interface Crew {
	readonly person: Person;
	/** Part of the day they give to it, 0 to 1. */
	readonly share: number;
	/** The daily limit for that share, in minutes; null for a whole day. */
	limit: number | null;
}

export type Size =
	| { readonly kind: 'group' }
	| { readonly kind: 'milestone' }
	| { readonly kind: 'effort' | 'length' | 'duration'; readonly minutes: number };

/** A link between two tasks of the plan. */
export interface Link {
	readonly from: Item;
	readonly to: Item;
	type: 'fs' | 'ss' | 'ff';
	gap: number;
	readonly elapsed: boolean;
	/** Written in the predecessor, with `precedes`: it is then planned back from the other. */
	back: boolean;
}

export interface Item {
	/** Null for a milestone the import adds. */
	readonly task: MspTask | null;
	readonly name: string;
	/** In its group, and in the plan. */
	readonly id: string;
	readonly path: string;
	readonly parent: Item | null;
	readonly kids: Item[];
	/** The milestones the import adds just before it. */
	readonly before: Item[];
	size: Size;
	crew: Crew[];
	start: Wall | null;
	end: Wall | null;
	maxstart: Wall | null;
	minend: Wall | null;
	maxend: Wall | null;
	/** Its predecessors, those of its groups not among them. */
	links: Link[];
	/** Its successors that hold its end (`Link.back`). */
	ahead: Link[];
}

export const newItem = (
	of: Pick<Item, 'task' | 'name' | 'id' | 'parent'> & { size: Size },
): Item => ({
	...of,
	path: of.parent ? `${of.parent.path}.${of.id}` : of.id,
	kids: [],
	before: [],
	crew: [],
	start: null,
	end: null,
	maxstart: null,
	minend: null,
	maxend: null,
	links: [],
	ahead: [],
});

export const isGroup = (i: Item): boolean => i.size.kind === 'group';
/** The groups an item is in, the nearest first. */
export function groupsOf(i: Item): Item[] {
	const out: Item[] = [];
	for (let g = i.parent; g; g = g.parent) out.push(g);
	return out;
}
/** The group at the top that an item is in, or itself. */
export const topOf = (i: Item): Item => groupsOf(i).pop() ?? i;
/** Whether its start waits for another task, by a link of its own or of a group it is in. */
export const waits = (i: Item): boolean =>
	[i, ...groupsOf(i)].some((x) => x.links.some((l) => !l.back));
/** Planned back from its end. */
export const isBack = (i: Item): boolean => i.end !== null || i.ahead.length > 0;

/**
 * Ids as `slugId` makes them, `name`, `name_2`, `name_3`, but without counting from 2 again for each of
 * thousands of tasks with one name.
 */
export class Ids {
	private readonly used = new Set<string>();
	private readonly next = new Map<string, number>();
	constructor(private readonly slug: (name: string) => string) {}
	take(name: string): string {
		const base = this.slug(name);
		let id = base;
		if (this.used.has(base)) {
			let n = this.next.get(base) ?? 2;
			while (this.used.has(`${base}_${n}`)) n++;
			this.next.set(base, n + 1);
			id = `${base}_${n}`;
		}
		this.used.add(id);
		return id;
	}
}
