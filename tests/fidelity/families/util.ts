// SPDX-License-Identifier: GPL-2.0-or-later
// Shared helpers of the intent families: reading plan facts, and drawing ids and values.
import {
	effectiveIds,
	insertZone,
	RES_RANK,
	SIZING,
	type BodyF,
	type Facts,
	type Rg,
	type Sem,
	type StmtF,
	type TaskF,
} from '../gen/facts';
import type { Rng } from '../gen/rng';
import type { Change } from './types';

export const isLeaf = (t: TaskF): boolean => t.children.length === 0;

/** Own unprefixed statements of `key` (declaration and supplements), in reading order. */
export const own = (t: TaskF, ...keys: readonly string[]): StmtF[] =>
	t.stmts.filter((s) => keys.includes(s.key) && s.scenario === null);

export const task = (f: Facts, id: string): TaskF => {
	const t = f.byId.get(id);
	if (!t) throw new Error(`no task ${id}`);
	return t;
};

export const parentOf = (f: Facts, t: TaskF): TaskF | null =>
	t.parent === null ? null : (f.byId.get(t.parent) ?? null);

export const hasSizing = (t: TaskF): boolean => own(t, ...SIZING).length > 0;

export const allocated = (f: Facts, t: TaskF): string[] => effectiveIds(f, t, 'allocate');

/** Leaf resources: the ones that are nobody's parent. */
export const leafResources = (f: Facts): string[] => {
	return f.resTree.filter((r) => r.children.length === 0).map((r) => r.id);
};

export const declaredFlags = (sem: Sem): string[] => sem.flags;

export const rgsOf = (...lists: ReadonlyArray<readonly Rg[]>): Rg[] => lists.flatMap((l) => [...l]);

/** A date inside the project frame, early in it; null when the frame is unknown. */
export function dateValue(rng: Rng, f: Facts): string | null {
	if (!f.frame) return null;
	const days = Math.floor((f.frame.end - f.frame.start) / 86400);
	if (days < 20) return null;
	const at = f.frame.start + 86400 * Math.max(2, Math.floor(days * (0.04 + 0.3 * rng.next())));
	const day = new Date(at * 1000).toISOString().slice(0, 10);
	return rng.chance(0.25) ? `${day}-${String(rng.int(9, 15)).padStart(2, '0')}:00` : day;
}

/** The last whole day of the frame, for an upper bound that cannot bind. */
export function frameEnd(f: Facts): string | null {
	return f.frame ? new Date((f.frame.end - 86400) * 1000).toISOString().slice(0, 10) : null;
}

export const hoursValue = (rng: Rng): string =>
	rng.chance(0.3) ? `${rng.int(1, 2)}d` : `${rng.int(2, 16)}h`;

export const sorted = (xs: Iterable<string>): string[] => [...new Set(xs)].sort();

/** The ids of a subtree in a flat pre-order list of `{ id, parent }`. */
export const subtreeOf = (
	list: readonly { id: string; parent: string | null }[],
	id: string,
): string[] => [id, ...list.filter((r) => r.parent === id).flatMap((r) => subtreeOf(list, r.id))];

/**
 * The list with `item` (and its subtree, when it is already in the list) placed as child number `index` of
 * `parent`, counted with the item left out, in pre-order.
 */
export function placeIn<T extends { id: string; parent: string | null }>(
	list: readonly T[],
	item: T,
	parent: string | null,
	index: number,
): T[] {
	const gone = new Set(subtreeOf(list, item.id));
	const moved = list.filter((r) => gone.has(r.id));
	const rest = list.filter((r) => !gone.has(r.id));
	const sibs = rest.filter((r) => r.parent === parent);
	const block = moved.length > 0 ? moved.map((r) => (r.id === item.id ? item : r)) : [item];
	const end = (id: string): number => {
		const sub = new Set(subtreeOf(rest, id));
		return rest.reduce((n, r, i) => (sub.has(r.id) ? i + 1 : n), 0);
	};
	let at: number;
	const target = sibs[index];
	if (target) at = rest.indexOf(target);
	else {
		const last = sibs[sibs.length - 1];
		const par = parent === null ? undefined : rest.find((r) => r.id === parent);
		at = last ? end(last.id) : par ? rest.indexOf(par) + 1 : rest.length;
	}
	return [...rest.slice(0, at), ...block, ...rest.slice(at)];
}

/** A line of its own at the top of a body, as a change made before a case; null without a body. */
export function giveLine(f: Facts, body: BodyF, line: string): { change: Change };
export function giveLine(f: Facts, body: BodyF | null, line: string): { change: Change } | null;
export function giveLine(f: Facts, body: BodyF | null, line: string): { change: Change } | null {
	if (!body) return null;
	const { file, open } = body;
	const eol = /\r\n|\r|\n/.exec(f.texts[file] ?? '')?.[0] ?? '\n';
	return { change: { file, from: open, to: open, insert: `${eol}  ${line}${eol}` } };
}

/**
 * Where the first `limits` or `shifts` of a task or a person goes: by the place of `allocate` or
 * `workinghours`, or right above the first thing below it, as TaskJuggler takes neither after that.
 */
export function firstZone(f: Facts, t: TaskF, of: 'task' | 'resource'): Rg[] {
	const zone =
		of === 'task' ? insertZone(f, t, 'allocate') : insertZone(f, t, 'workinghours', RES_RANK);
	const child = t.body?.elems.find((e) => e.kind === 'block');
	if (!t.body || !child) return zone;
	const { file, open } = t.body;
	const above = { file, from: open, to: child.start };
	return [above, ...zone.filter((z) => z.to <= child.start)];
}
