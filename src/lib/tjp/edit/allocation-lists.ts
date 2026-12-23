// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Whom TaskJuggler has on a task in each scenario once its text is read (3.8.4), for an edit of many
 * tasks at once (replace-person.ts). One reader serves a whole plan: each task is worked out once.
 *
 * - A task starts with what its group has when the task is declared (PropertyTreeNode#inheritAttributes).
 * - `allocate` in a scenario adds to that scenario's list and copies the result over the lists of the
 *   scenarios below it (PropertyTreeNode#[]=), so a plain one replaces an `act:allocate` read before it.
 * - `purge allocate` empties the list of the top scenario alone (rule_purge).
 */
import type { AllocationSite, AttrSite, ResourceId, SourceRange, TaskId } from '../index';
import { topScenario } from './dep-graph';
import { rangeKey } from './deps-links';
import { readBefore } from './props';
import type { EditContext } from './types';

/** People by scenario; null for an item the index cannot read. */
export type Lists = ReadonlyMap<string, readonly (ResourceId | null)[]>;

/** Whom an item puts on the task; undefined for an item an edit takes out. */
export type ReadItem = (a: AllocationSite) => ResourceId | null | undefined;

const statementKey = (task: TaskId | null, statement: SourceRange): string =>
	`${task}\0${rangeKey(statement)}`;

/** The allocations of a plan by task and statement, each item once. */
export function allocationsByStatement(ctx: EditContext): Map<string, AllocationSite[]> {
	const out = new Map<string, AllocationSite[]>();
	for (const a of ctx.index.allocations) {
		const key = statementKey(a.task, a.statement);
		const list = out.get(key);
		if (!list) out.set(key, [a]);
		else if (!list.some((x) => x.item.from === a.item.from)) list.push(a);
	}
	return out;
}

/**
 * The attribute a `purge` empties in the top scenario; null for any other statement. '' for a purge of
 * another scenario, which the grammar does not read (`purge act:` and an error); what follows one
 * without a scenario of its own goes to that scenario in TaskJuggler, so nobody can edit by it.
 */
export function purged(ctx: EditContext, attr: AttrSite): string | null {
	if (attr.keyword !== 'purge') return null;
	const { file, from, to } = attr.statement;
	const text = ctx.ws.files.get(file)?.text.sliceString(from, to) ?? '';
	return /^purge\s+(\w+)$/.exec(text)?.[1] ?? '';
}

export function listReader(
	ctx: EditContext,
	items: ReadonlyMap<string, readonly AllocationSite[]>,
	read: ReadItem = (a) => a.resource,
): (task: TaskId) => Lists {
	const { index } = ctx;
	const top = topScenario(index);
	const scenarios = index.scenarios.length > 0 ? index.scenarios : [{ id: top, parent: null }];
	/** Each scenario with those below it; a parent is declared before its children. */
	const below = new Map<string, string[]>();
	for (const s of scenarios) {
		for (const list of below.values()) if (s.parent && list.includes(s.parent)) list.push(s.id);
		below.set(s.id, [s.id]);
	}
	const none: Lists = new Map(scenarios.map((s) => [s.id, []]));
	const done = new Map<TaskId, Lists>();

	const lists = (id: TaskId, until: SourceRange | null): Lists => {
		const known = done.get(id);
		const sym = index.tasks.get(id);
		if (known || !sym) return known ?? none;
		let now = sym.parent === null ? none : lists(sym.parent, sym.decl.block);
		for (const a of sym.attrs) {
			const purge = purged(ctx, a) === 'allocate';
			if (a.keyword !== 'allocate' && !purge) continue;
			// Read after the child that asks: the child has not got it, and this answer is not the task's.
			if (until && !readBefore(ctx, a.statement, until)) return now;
			const scenario = a.scenario ?? top;
			const next = new Map(now);
			if (purge) next.set(top, []);
			else {
				const mine = items.get(statementKey(id, a.statement)) ?? [];
				const added = mine.map(read).filter((r) => r !== undefined);
				// A statement with nobody left is gone, so it copies nothing.
				if (added.length < 1 && mine.length > 0) continue;
				const all = [...(now.get(scenario) ?? []), ...added];
				for (const s of below.get(scenario) ?? []) next.set(s, all);
			}
			now = next;
		}
		done.set(id, now);
		return now;
	};
	return (task) => lists(task, null);
}
