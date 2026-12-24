// SPDX-License-Identifier: GPL-2.0-or-later
// moveToFile (phase-4.md 38, "Move to file…"): a task's or a person's declaration goes into another file,
// a new one (drawn blank, as the app adds it) or one the plan has. The oracle, written from section 21:
// - the model does not change: the same ids, parents, values and effective lists. Only the order may,
//   and not even that for a declaration at the top level moved to a new file (`sameOrder`);
// - in its own file, the change is the gap around the block, or the `supplement` it was in; with a new
//   file also one `include` line, in the block's place or after the top-level statement it was in;
// - in the other file, one insertion: in a block of the parent there, or between top-level statements.
import '../../../src/lib/tjp/edit/file-move';
import type { EditIntent } from '../../../src/lib/tjp/edit/types';
import { removeZone, type Facts, type Rg, type TaskF } from '../gen/facts';
import type { Rng } from '../gen/rng';
import { gapZoneIn, RES_TREE, TASK_TREE, type Tree } from './res-zones';
import type { Change, Drawn, Family } from './types';

type Move = Extract<EditIntent, { type: 'moveToFile' }>;

const NEW_FILES = ['moved.tji', 'parts/moved.tji'];
const treeOf = (i: Move): Tree => (i.kind === 'task' ? TASK_TREE : RES_TREE);
const isIn = (r: Rg, file: string, from: number, to = from): boolean =>
	r.file === file && r.from <= from && to <= r.to;
const INCLUDE = /^\s*include "[^"\r\n]+"\s*$/;

function draw(f: Facts, rng: Rng): Drawn | null {
	const kind = f.resTree.length > 0 && rng.chance(0.4) ? 'resource' : 'task';
	const all = kind === 'task' ? f.tasks : f.resTree;
	if (all.length === 0) return null;
	const roots = all.filter((t) => t.parent === null);
	const t = rng.pick(roots.length > 0 && rng.chance(0.4) ? roots : all);
	const others = Object.keys(f.texts).filter(
		(p) => p !== t.block.file && (p === f.entry || p.endsWith('.tji')),
	);
	if (others.length > 0 && rng.chance(0.5)) {
		return { intent: { type: 'moveToFile', kind, id: t.id, file: rng.pick(others) } };
	}
	const file = rng.pick(NEW_FILES);
	if (Object.keys(f.texts).some((p) => p.toLowerCase() === file)) return null;
	return { intent: { type: 'moveToFile', kind, id: t.id, file }, files: { [file]: '' } };
}

/** The parent's `supplement` block the declaration is written in, if it is in one. */
const suppOf = (tree: Tree, f: Facts, t: TaskF): Rg | undefined =>
	(t.parent === null ? undefined : tree.byId(f, t.parent))?.suppBlocks?.find((b) =>
		isIn(b, t.block.file, t.block.from, t.block.to),
	);

function allowed(i: Move, f: Facts, c: Change): boolean {
	const tree = treeOf(i);
	const t = tree.byId(f, i.id);
	if (!t) return false;
	const tops = f.topElems[c.file] ?? [];
	if (c.file === t.block.file) {
		const supp = suppOf(tree, f, t);
		const zones = supp ? removeZone(f, { range: supp }) : [gapZoneIn(tree, f, t)];
		if (zones.some((z) => isIn(z, c.file, c.from, c.to))) {
			return c.insert.trim() === '' || INCLUDE.test(c.insert);
		}
		// The include line of a nested block's new file: right after the statement the block was in.
		const k = tops.findIndex((e) => e.from <= t.block.from && t.block.to <= e.to);
		const from = tops[k]?.to ?? Infinity;
		const to = tops[k + 1]?.start ?? (f.texts[c.file] ?? '').length;
		return c.from === c.to && c.from >= from && c.to <= to && INCLUDE.test(c.insert);
	}
	if (c.file !== i.file) return false;
	const parent = t.parent === null ? undefined : tree.byId(f, t.parent);
	const own = parent ? [parent.block, ...(parent.suppBlocks ?? [])] : [];
	const old = f.texts[c.file] ?? '';
	return (
		old.slice(c.from, c.to).trim() === '' &&
		(own.some((b) => isIn(b, c.file, c.from, c.to)) ||
			!tops.some((e) => c.from < e.to && c.to > e.start))
	);
}

/** Whether the plan is read in the same order after the move (module comment). */
export function sameOrder(i: Move, f: Facts): boolean {
	return !(i.file in f.texts) && treeOf(i).byId(f, i.id)?.parent === null;
}

export const fileMoveFamily: Family = {
	name: 'file-move',
	types: ['moveToFile'],
	draw: (_type, f, _sem, rng, aim) => (aim ? null : draw(f, rng)),
	region: (intent, f) => (c) => intent.type === 'moveToFile' && allowed(intent, f, c),
	expect: (sem) => sem,
};
