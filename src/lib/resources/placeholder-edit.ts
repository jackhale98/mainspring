// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a person's "Placeholder" setting says and sends (phase-5.md, release 6): the mark, and
 * "Replace with…", which puts somebody else on all of their tasks as one edit. Lazy (the details' depth
 * chunk): importing this module registers both edits.
 */
import type { Edit } from '../inspector/edit';
import { assignable } from '../inspector/task';
import { placeholderStrings as S } from '../strings-placeholder';
import { allocationOptions } from '../tjp/edit/allocation-options';
import '../tjp/edit/replace-person';
import '../tjp/edit/resource-flags';
import type { ResourceId, SourceRange, SymbolIndex, TaskId } from '../tjp/index';
import { flagOfResource, readBefore } from '../tjp/index/flag-of';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import { PLACEHOLDER, placeholdersOf } from './placeholders';

export interface PlaceholderFacts {
	readonly id: ResourceId;
	readonly name: string;
	readonly marked: boolean;
	/** The group that has the mark, which this person cannot take off for themselves; null for their own. */
	readonly from: string | null;
	/** The tasks they are assigned to, also as an alternative. */
	readonly tasks: number;
	/** They are on a task, and there is somebody else. */
	readonly canReplace: boolean;
	/**
	 * Who can take their place: people first, then the other placeholders. Not somebody declared below one
	 * of the allocations: TaskJuggler knows a person only from there on.
	 */
	readonly others: readonly { readonly id: ResourceId; readonly name: string }[];
}

/** Null for a group. */
export function placeholderFacts(
	read: { readonly ws: WorkspaceSnapshot; readonly index: SymbolIndex },
	id: ResourceId,
): PlaceholderFacts | null {
	const { index } = read;
	const r = index.resources.get(id);
	if (!r || r.children.length > 0) return null;
	const flag = flagOfResource(index, id, PLACEHOLDER);
	const open = placeholdersOf(index);
	let group = r.parent;
	while (group !== null && flagOfResource(index, group, PLACEHOLDER) === 'inherited')
		group = index.resources.get(group)?.parent ?? null;
	const tasks = new Set<TaskId | null>();
	let first: SourceRange | null = null;
	for (const a of index.allocations) {
		if (a.resource !== id && !(a.body && allocationOptions(read, a)?.alternatives.includes(id)))
			continue;
		tasks.add(a.task);
		if (!first || readBefore(index, a.statement, first)) first = a.statement;
	}
	const others = assignable(index).filter((p) => {
		const at = index.resources.get(p.id)?.decl.header;
		return p.id !== id && (!first || (at !== undefined && readBefore(index, at, first)));
	});
	return {
		id,
		name: r.name ?? id,
		marked: flag !== null,
		from:
			flag === 'inherited' && group !== null ? (index.resources.get(group)?.name ?? group) : null,
		tasks: tasks.size,
		canReplace: tasks.size > 0 && others.length > 0,
		others: [...others.filter((p) => !open.has(p.id)), ...others.filter((p) => open.has(p.id))],
	};
}

export const markEdit = (f: PlaceholderFacts, on: boolean): Edit => ({
	intent: { type: 'setResourceFlag', resource: f.id, flag: PLACEHOLDER, on },
	label: { text: on ? S.marked(f.name) : S.unmarked(f.name), approx: false },
});

export const replaceEdit = (f: PlaceholderFacts, to: { id: ResourceId; name: string }): Edit => ({
	intent: { type: 'replacePerson', from: f.id, to: to.id },
	label: { text: S.replaced(f.name, to.name, f.tasks), approx: false },
});
