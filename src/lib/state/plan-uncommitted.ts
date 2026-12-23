// SPDX-License-Identifier: GPL-2.0-or-later
/** Which branches of a plan's folder have something GitHub has not (plan-versions.ts `uncommitted`). */
import type { GitHubLocation } from '../storage/types';
import type { PlanFilesHost } from './plan-files';
import { sameRepoFolder } from './plan-files-github';

/**
 * The branches whose plan, as kept on this device, has changes that are not committed, or a commit that
 * waits to be sent. The open one is stored first.
 */
export async function uncommittedBranches(
	h: PlanFilesHost,
	of: GitHubLocation,
): Promise<ReadonlySet<string>> {
	const out = new Set<string>();
	await h.flush();
	const { store } = await h.keeper();
	for (const { id, location: at } of await store.plans()) {
		if (at.kind !== 'github' || !sameRepoFolder(at, { ...of, branch: at.branch })) continue;
		const o = await store.open(id);
		if (!o?.base) continue;
		const { files, base } = o;
		const changed = [...new Set([...files.keys(), ...base.files.keys()])].some(
			(p) => files.get(p) !== base.files.get(p),
		);
		if (changed || o.queue.length > 0) out.add(at.branch);
	}
	return out;
}
