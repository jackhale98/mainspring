// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The tasks of the plan as a tree, from the outline levels of the file, with their ids. Not in the plan,
 * and in the notes: tasks that are switched off, and stand-ins for tasks of other files. Blank rows go.
 *
 * A group is a task with tasks below it; Project's own flag says the same, or the group has lost all its
 * tasks and is one no more.
 */
import { slugId } from '../../tjp/values/ids';
import { Ids, newItem, type Item } from './model';
import type { Notes } from './notes';
import { isTaken } from './read';
import { clean } from './text';
import type { MspProject, MspTask } from './types';
import { WORDS } from './words';

/** Deeper tasks go to this level. Ids get longer with each one, and TaskJuggler goes down it by recursion. */
const MAX_LEVEL = 40;

export interface Outline {
	readonly roots: Item[];
	/** All of them, each group before its tasks. */
	readonly items: Item[];
	readonly byUid: ReadonlyMap<number, Item>;
	/** The names of the tasks that are not in the plan. */
	readonly gone: ReadonlyMap<number, string>;
	/** Makes a milestone just before `next`, beside it. */
	insertBefore(next: Item, name: string): Item;
}

export const taskName = (t: MspTask): string => clean(t.name) || WORDS.task(t.id);

export function outline(p: MspProject, notes: Notes): Outline {
	const roots: Item[] = [];
	const items: Item[] = [];
	const byUid = new Map<number, Item>();
	const gone = new Map<number, string>();
	const ids = new Map<Item | null, Ids>();
	const add = (of: Pick<Item, 'task' | 'name' | 'parent'>): Item => {
		let own = ids.get(of.parent);
		if (!own) ids.set(of.parent, (own = new Ids((name) => slugId(name))));
		return newItem({ ...of, id: own.take(of.name), size: { kind: 'milestone' } });
	};

	// Groups that are switched off stay while a task below them does.
	const off = new Set<MspTask>();
	const rows = p.tasks.filter((t) => !t.whole && !t.isNull);
	for (let i = rows.length - 1, keep: number = 0; i >= 0; i--) {
		const t = rows[i] as MspTask;
		if (isTaken(t)) keep = t.level;
		else if (t.active || t.level >= keep) off.add(t);
		else keep = t.level;
		if (off.has(t)) {
			notes.add(t.external ? 'external-task' : 'inactive', taskName(t));
			if (t.uid !== null && !gone.has(t.uid)) gone.set(t.uid, taskName(t));
		}
	}

	const open: { level: number; item: Item }[] = [];
	for (const t of rows) {
		if (off.has(t)) continue;
		while (open.length > 0 && (open[open.length - 1]?.level ?? 0) >= t.level) open.pop();
		const name = taskName(t);
		if (clean(t.name) === '') notes.add('unnamed', name);
		if (open.length >= MAX_LEVEL) {
			notes.add('outline-depth', name);
			open.length = MAX_LEVEL - 1;
		}
		const parent = open[open.length - 1]?.item ?? null;
		const item = add({ task: t, name, parent });
		(parent?.kids ?? roots).push(item);
		if (parent) parent.size = { kind: 'group' };
		items.push(item);
		open.push({ level: t.level, item });
		if (t.uid === null) continue;
		if (byUid.has(t.uid)) notes.add('duplicate-uid', name);
		else byUid.set(t.uid, item);
	}
	return {
		roots,
		items,
		byUid,
		gone,
		insertBefore(next, name) {
			const item = add({ task: null, name, parent: next.parent });
			next.before.push(item);
			return item;
		},
	};
}
