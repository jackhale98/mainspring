// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The order TaskJuggler wants in a `shifts` list, for shifts.ts. It takes a list for one with
 * duplicates (`duplicate_in_list`) unless the second item starts after the first and after every shift
 * the person has by then: `addAssignment` sorts them by start, and the rule for the list compares what
 * was last after each (ShiftAssignments.rb, rule_shiftAssignment; checked with native tj3). A person
 * has by then what the groups give and what the statements above say, for all or for that scenario. A
 * list of one is always fine, so shifts in any order can have a statement each.
 */
import type { ResourceSymbol, SourceRange } from '../index';
import { scenarioChain } from './bookings-direction';
import { topOf } from './props';
import { fromGroups, itemsOf, KEYWORDS } from './shifts-read';
import { afterEdit } from './task-verify';
import { isRefused, type EditContext, type EditOp } from './types';

/** Whether a person has a list out of order. */
function outOfOrder(ctx: EditContext, sym: ResourceSymbol): boolean {
	const top = topOf(ctx.index);
	const read: Array<{ scenario: string | null; start: number }> = [];
	const groups = new Set(fromGroups(ctx, sym));
	for (const site of [...groups, ...sym.attrs.filter((a) => KEYWORDS.has(a.keyword))]) {
		const items = itemsOf(ctx, site.statement);
		if (isRefused(items)) continue;
		const scenario = site.scenario === top ? null : site.scenario;
		const [first, second] = items;
		if (!groups.has(site) && first && second) {
			const chain = scenario === null ? [] : scenarioChain(ctx.index, scenario);
			const before = read
				.filter((r) => r.scenario === null || chain.includes(r.scenario))
				.map((r) => r.start);
			if (second.start <= Math.max(first.start, ...before)) return true;
		}
		read.push(...items.map(({ start }) => ({ scenario, start })));
	}
	return false;
}

/** The first of these people that has a list out of order after `ops`, and had none; or null. */
export function putsOutOfOrder(
	ctx: EditContext,
	ops: readonly EditOp[],
	people: readonly string[],
): SourceRange | null {
	const { snap, index } = afterEdit(ctx, ops, (id) => id);
	const now: EditContext = { ws: snap, index, opts: ctx.opts };
	for (const id of people) {
		const [was, is] = [ctx.index.resources.get(id), index.resources.get(id)];
		if (was && is && !outOfOrder(ctx, was) && outOfOrder(now, is)) return was.decl.header;
	}
	return null;
}
