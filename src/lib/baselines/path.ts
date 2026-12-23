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
 * The texts a schedule needs: all but the baselines, unless a plan includes such a file after all. So a new
 * baseline is not a new plan for the scheduler or its cache.
 */
export function withoutBaselines(
	files: Readonly<Record<WorkspacePath, string>>,
	included: readonly WorkspacePath[],
): Record<WorkspacePath, string> {
	return Object.fromEntries(
		Object.entries(files).filter(([p]) => !isBaselinesPath(p) || included.includes(p)),
	);
}

/** Task lines of the format (file.ts): what comes before the id, and the id. */
const TASK_ID = /^([ \t]*#[ \t]*task[ \t]+)([\w.]+)(?=[ \t])/gm;

/** Where `text` names a task whose id `map` changes, with the new id: baselines follow a move (ADR-0026 #4). */
export function movedIds(
	text: string,
	map: (id: string) => string,
): readonly { readonly from: number; readonly to: number; readonly insert: string }[] {
	const out: { from: number; to: number; insert: string }[] = [];
	for (const m of text.matchAll(TASK_ID)) {
		const [, lead = '', id = ''] = m;
		const next = map(id);
		const from = m.index + lead.length;
		if (next !== id) out.push({ from, to: from + id.length, insert: next });
	}
	return out;
}
