// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Whether a person has a flag (`flags placeholder`), as TaskJuggler reads it (3.8.4). A view may ask
 * for every person on every index: this reads the person's own statements and those of their groups.
 *
 * - `flags` is inherited (Project.rb:212): a member takes what its group has at the moment the member is
 *   declared (PropertyTreeNode#inheritAttributes), so a group's statement below the member does not count.
 * - It is specific to a scenario: `act:flags x` counts in `act` alone. This answers for the top one.
 * - A flag the group gives already is not added again (rule_flags), so it is `inherited`, also when the
 *   person names it too.
 * - Not seen: flags a macro writes, and `purge flags`, whose text the index does not keep.
 */
import type { ResourceId, SourceRange, SymbolIndex } from './types';

/** Where `at` is read: the offsets of the includes that lead to it, then its own (first visit). */
function readingKey(index: SymbolIndex, at: SourceRange): number[] {
	const key = [at.from];
	let v = index.visits.find((x) => x.file === at.file);
	while (v?.site) {
		key.unshift(v.site.from);
		v = v.parent === null ? undefined : index.visits[v.parent];
	}
	return key;
}

/** Whether TaskJuggler reads `a` before `b`. */
export function readBefore(index: SymbolIndex, a: SourceRange, b: SourceRange): boolean {
	if (a.file === b.file) return a.from < b.from;
	const kb = readingKey(index, b);
	const [x, y] = readingKey(index, a)
		.map((from, i) => [from, kb[i] ?? -1] as const)
		.find(([p, q]) => p !== q) ?? [0, 1];
	return x < y;
}

export function flagOfResource(
	index: SymbolIndex,
	id: ResourceId,
	flag: string,
): 'own' | 'inherited' | null {
	const top = index.scenarios[0]?.id;
	/** Whether a statement of `of` itself names the flag, one read before `limit`. */
	const names = (of: ResourceId, limit: SourceRange | null): boolean =>
		(index.resources.get(of)?.attrs ?? []).some(
			(a) =>
				a.keyword === 'flags' &&
				(a.scenario === null || a.scenario === top) &&
				a.parsed?.kind === 'idList' &&
				a.parsed.value.includes(flag) &&
				(limit === null || readBefore(index, a.statement, limit)),
		);
	let child = index.resources.get(id);
	while (child && child.parent !== null) {
		if (names(child.parent, child.decl.header)) return 'inherited';
		child = index.resources.get(child.parent);
	}
	return names(id, null) ? 'own' : null;
}
