// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * A person's options on a task (phase-5.md release 6): what the chips say, and the edits of the
 * options. Lazy (the details' depth chunk): importing this module registers `setAllocation`.
 *
 * - **Chips.** The schedule's people are whoever TaskJuggler booked, which for a person with an
 *   alternative can be the alternative, or both. Their chip stays the person written on the task,
 *   "Ana or Ben", and the alternatives get no chip of their own.
 * - **Edits** are view planners (`dispatchPlan`): all four options are in the intent, so each is made
 *   from the text as it is when the edit is planned, never from what was drawn.
 */
import type { EditDispatcher, ViewPlanner } from '../state/edits.svelte';
import { fieldStrings as T } from '../strings-details';
import {
	allocationOptions,
	SELECT_MODES,
	type AllocationOptions,
} from '../tjp/edit/allocation-options';
import type { AllocationSite, ResourceId, SymbolIndex, TaskId } from '../tjp/index';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import type { PersonFact } from './task';

export { SELECT_MODES, type AllocationOptions };

/** TaskJuggler's choice where the text names none. */
export const DEFAULT_SELECT = 'minallocated';

export interface PersonChip extends PersonFact {
	/** The options of the person's `allocate` item here; null where there is none that can be edited. */
	readonly options: AllocationOptions | null;
}

interface Read {
	readonly ws: WorkspaceSnapshot;
	readonly index: SymbolIndex;
}

/** The person's one item on the task that holds for every scenario, or null. */
function itemOf(index: SymbolIndex, task: TaskId, resource: ResourceId): AllocationSite | null {
	const top = index.scenarios[0]?.id ?? null;
	// A file included twice reads the same item twice.
	const own = new Map(
		index.allocations
			.filter(
				(a) =>
					a.task === task && a.resource === resource && (a.scenario === null || a.scenario === top),
			)
			.map((a) => [`${a.item.file}:${a.item.from}`, a]),
	);
	const [one] = own.values();
	return own.size === 1 && one ? one : null;
}

/** The people under an id: itself, or a group's members. */
function leaves(index: SymbolIndex, id: ResourceId): ResourceId[] {
	const children = index.resources.get(id)?.children ?? [];
	return children.length === 0 ? [id] : children.flatMap((c) => leaves(index, c));
}

export function personChips(
	read: Read,
	task: TaskId,
	people: readonly PersonFact[],
): readonly PersonChip[] {
	const { index } = read;
	const name = (id: ResourceId) => index.resources.get(id)?.name ?? id;
	const written = new Set<ResourceId>();
	for (const a of index.allocations) if (a.task === task && a.resource) written.add(a.resource);
	const options = new Map<ResourceId, AllocationOptions>();
	for (const id of written) {
		const item = itemOf(index, task, id);
		const o = item && allocationOptions(read, item);
		if (o) options.set(id, o);
	}
	const either = [...options].filter(([, o]) => o.alternatives.length > 0);
	const others = new Set(
		either.flatMap(([, o]) => o.alternatives.flatMap((a) => [a, ...leaves(index, a)])),
	);
	const out: PersonChip[] = people
		.filter((p) => written.has(p.id) || !others.has(p.id))
		.map((p) => ({ ...p, options: p.own ? (options.get(p.id) ?? null) : null }));
	// The schedule booked the alternative and not the person written: their chip is still here.
	for (const [id, o] of either)
		if (!out.some((p) => p.id === id)) out.push({ id, name: name(id), own: true, options: o });
	return out;
}

/** "Ana", "Ana or Ben", "Ana or 2 others". */
export function chipText(index: SymbolIndex, p: PersonChip): string {
	const list = p.options?.alternatives ?? [];
	const [first] = list;
	if (first === undefined) return p.name;
	return list.length === 1
		? T.person.or(p.name, index.resources.get(first)?.name ?? first)
		: T.person.orOthers(p.name, list.length);
}

const NONE: AllocationOptions = {
	alternatives: [],
	select: null,
	persistent: false,
	mandatory: false,
};

const same = (a: AllocationOptions, b: AllocationOptions): boolean =>
	a.alternatives.join() === b.alternatives.join() &&
	a.select === b.select &&
	a.persistent === b.persistent &&
	a.mandatory === b.mandatory;

export type OptionChange = (was: AllocationOptions) => AllocationOptions;

export const addAlternative =
	(id: ResourceId): OptionChange =>
	(was) =>
		was.alternatives.includes(id) ? was : { ...was, alternatives: [...was.alternatives, id] };
export const removeAlternative =
	(id: ResourceId): OptionChange =>
	(was) => ({ ...was, alternatives: was.alternatives.filter((a) => a !== id) });
export const chooseBy =
	(mode: string): OptionChange =>
	(was) => {
		// The default says nothing: the statement goes, unless the text already spells it out.
		const select = mode === DEFAULT_SELECT && was.select !== DEFAULT_SELECT ? null : mode;
		return { ...was, select };
	};
export const setFlag =
	(flag: 'persistent' | 'mandatory', on: boolean): OptionChange =>
	(was) => ({ ...was, [flag]: on });

/** The planner of one change of the options; `label` is its undo entry and toast. */
export function allocationPlan(
	task: TaskId,
	resource: ResourceId,
	change: OptionChange,
	label: string,
): ViewPlanner {
	return ({ snap, index }) => {
		const item = itemOf(index, task, resource);
		const was = item && allocationOptions({ ws: snap, index }, item);
		const next = change(was ?? NONE);
		if (was && same(was, next)) return { status: 'unchanged' };
		// Where the text no longer has options to read, the edit says why.
		return {
			status: 'intent',
			intent: { type: 'setAllocation', task, resource, ...next },
			label: { text: label, approx: false },
		};
	};
}

/** Plans and applies a change of options, asking first where the text is read in several places. */
export async function dispatchOptions(
	edits: Pick<EditDispatcher, 'dispatchPlan'>,
	plan: ViewPlanner,
	confirm: (affects: readonly string[]) => boolean,
): Promise<boolean> {
	let o = await edits.dispatchPlan(plan);
	if (o.status === 'confirm-shared') {
		if (!confirm(o.affects)) return false;
		o = await edits.dispatchPlan(plan, { confirmShared: true, basedOn: o.basedOn });
	}
	return o.status === 'applied';
}
