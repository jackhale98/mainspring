// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The people of a plan who stand for somebody not chosen yet: those with the flag `placeholder`, their own
 * or their group's (phase-5.md, release 6). The views draw them with a dashed outline. Kept per index.
 */
import { flagOfResource, type ResourceId, type SymbolIndex } from '../tjp/index';

export const PLACEHOLDER = 'placeholder';

const NONE: ReadonlySet<ResourceId> = new Set();
const kept = new WeakMap<SymbolIndex, ReadonlySet<ResourceId>>();

export function placeholdersOf(index: SymbolIndex | null): ReadonlySet<ResourceId> {
	if (!index?.flags.has(PLACEHOLDER)) return NONE;
	let ids = kept.get(index);
	if (!ids) {
		ids = new Set(
			[...index.resources.keys()].filter((id) => flagOfResource(index, id, PLACEHOLDER)),
		);
		kept.set(index, ids);
	}
	return ids;
}
