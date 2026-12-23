// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Where a plan's baselines are kept (ADR-0026): `plan.baselines.tji` beside `plan.tjp`. The plan does not
 * include it, so it is not "Not included" for want of a line, and the scheduler does not get it. Apart from
 * the format (file.ts), as the first load needs only this.
 */
import type { WorkspacePath } from '../workspace/paths';

const SUFFIX = '.baselines.tji';

export const isBaselinesPath = (p: WorkspacePath): boolean => p.endsWith(SUFFIX);

/** The file of the plan whose main file is `entry`. */
export const baselinesPath = (entry: WorkspacePath): WorkspacePath =>
	entry.replace(/\.tjp$/, '') + SUFFIX;

/**
 * The texts a schedule needs: all but the baselines of the plan whose main file is `entry`. So a new baseline
 * is not a new plan for the scheduler or its cache. `mayRead`: whether the plan includes that file after
 * all, or may by a macro.
 */
export function withoutBaselines(
	files: Readonly<Record<WorkspacePath, string>>,
	entry: WorkspacePath,
	mayRead: (p: WorkspacePath) => boolean,
): Readonly<Record<WorkspacePath, string>> {
	const own = baselinesPath(entry);
	if (!(own in files) || mayRead(own)) return files;
	return Object.fromEntries(Object.entries(files).filter(([p]) => p !== own));
}

/** The lines of the format (file.ts) that start a baseline, or give a task's id. */
const LINE = /^([ \t]*#[ \t]*(?:baseline|task)[ \t]+)([\w.]+)(?=[ \t])/gm;

/**
 * Where `text` names a task whose id `map` changes, with the new id: baselines follow a move (ADR-0026 #4).
 * A deleted task that had the new id in a baseline gets one no task has: it is still listed as removed.
 */
export function movedIds(
	text: string,
	map: (id: string) => string,
): readonly { readonly from: number; readonly to: number; readonly insert: string }[] {
	const out: { from: number; to: number; insert: string }[] = [];
	/** The task lines of one baseline: the id, where it is, and the new one. */
	let lines: { id: string; from: number; next: string }[] = [];
	const close = (): void => {
		const used = new Set(lines.flatMap((l) => [l.id, l.next]));
		const taken = new Set(lines.filter((l) => l.next !== l.id).map((l) => l.next));
		for (const { id, from, next } of lines) {
			let to = next;
			if (next === id && taken.has(id)) for (let n = 2; used.has(to); n++) to = `${id}_${n}`;
			used.add(to);
			if (to !== id) out.push({ from, to: from + id.length, insert: to });
		}
		lines = [];
	};
	for (const m of text.matchAll(LINE)) {
		const [, lead = '', id = ''] = m;
		if (/baseline[ \t]+$/.test(lead)) close();
		else lines.push({ id, from: m.index + lead.length, next: map(id) });
	}
	close();
	return out;
}
