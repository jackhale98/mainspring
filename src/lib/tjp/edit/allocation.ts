// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Allocation intents (phase-1.md 7.1 `allocate`, `addAllocation`, `removeAllocation`,
 * `replaceAllocation`) over the task's own plain lists: its unprefixed (or top-scenario)
 * `allocate` statements in the declaration and supplement bodies. Scenario-prefixed lists are
 * left alone.
 *
 * - The allocated set is the own lists plus what the task inherited from its parent when it was
 *   declared (TaskJuggler copies `allocate` to children, dep-graph.ts `taskState`). Removing an
 *   inherited resource is refused (`inherited`); adding one already there is noop `already-set`;
 *   removing one that is not there is noop `not-present`.
 * - An item's options (`allocate a { alternative b select order }`, allocation-options.ts) stay with
 *   it: other people come and go beside it, `replaceAllocation` changes only whose they are, and
 *   removing the person removes them. A person the task names only as someone's alternative is not
 *   taken off or swapped here, nor does an item get one of its own alternatives or lose its options
 *   to someone already on the task (`unsupported-form`).
 * - New ids are appended to the last list that keeps an item (`, id`), else they replace the
 *   items of the last list; with no list, `allocate id` is inserted by 7.2 order, before any
 *   child task (TaskJuggler's `checkContainer`, lists.ts). Removed items take one comma; a list
 *   left empty goes with its line. `replaceAllocation` rewrites the id token in place (or drops
 *   the item when the new resource is already allocated).
 * - `removeAllocation` and `replaceAllocation` of a resource no own item is for are refused
 *   `text-only` when an own item is written with a macro call (it may name it), else noop
 *   `not-present` (T12 review).
 * - Resource references: TaskJuggler reads a plain id and prepends the file's `resourceprefix`
 *   (rule_resourceId), and needs the resource declared before the allocation in reading order;
 *   a resource missing, declared later, or not writable under the prefix is refused
 *   (`unknown-target`; `unsupported-form` for the prefix).
 * - Scheduling: leaving an effort leaf without allocations (effort_no_allocations: the task
 *   itself, or for a container a leaf declared after the removed item, which inherited it) and
 *   allocating to a task TaskJuggler would otherwise make a milestone when that leaves it
 *   underspecified (dep-graph.ts `isUnderspecified`: neither a start nor an end, or only one while
 *   a dependency waits on the other) are refused (`conflicting-attribute`). Allocating to a task with
 *   recorded work that has only its dates, planned backwards, is `booking-alap` (bookings-direction.ts).
 *
 * All four change list items, so they are refused in shared files (15.16).
 */
import { compareParseOrder } from '../../workspace/include-order';
import type { AllocationSite, AttrSite, ResourceId, SourceRange, TaskSymbol } from '../index';
import { isId } from '../values';
import type { IntentHandlers } from './apply';
import { checkAllocated } from './bookings-direction';
import { dependentsOf, isUnderspecified } from './dep-anchors';
import { isMilestone, stateReader, taskState, topScenario } from './dep-graph';
import { rangeKey, unprefixed } from './deps-links';
import { replaceSpan } from './layout';
import { appendOrInsert, checkBodyMacros, itemSpans, removeItems } from './lists';
import { subtree } from './refs';
import {
	noop,
	refused,
	type EditContext,
	type EditOp,
	type IntentOf,
	type IntentPlan,
	type Noop,
	type Refused,
} from './types';

interface Own {
	readonly task: TaskSymbol;
	/** Own plain `allocate` statements in reading order. */
	readonly sites: readonly AttrSite[];
	readonly items: readonly AllocationSite[];
	/** Resources inherited from the parent (top scenario). */
	readonly inherited: ReadonlySet<string>;
}

function ownLists(ctx: EditContext, id: string): Own | Refused {
	const { index } = ctx;
	const task = index.tasks.get(id);
	if (!task) return refused('unknown-target');
	if (task.expandedOnly)
		return refused('text-only', [task.decl.block], { textOnly: 'expanded-only' });
	const hidden = checkBodyMacros(ctx.ws, index, task, ['allocate']);
	if (hidden) return hidden;
	const sites = task.attrs.filter((a) => a.keyword === 'allocate' && unprefixed(index, a.scenario));
	const keys = new Set(sites.map((s) => rangeKey(s.statement)));
	const seen = new Set<string>();
	const items = index.allocations.filter((a) => {
		if (a.task !== id || !keys.has(rangeKey(a.statement)) || seen.has(rangeKey(a.item)))
			return false;
		seen.add(rangeKey(a.item));
		return true;
	});
	const inh = taskState(ctx.ws, index, id, topScenario(index)).inherited;
	const inherited = new Set((inh?.allocs ?? []).filter((r): r is string => r !== null));
	return { task, sites, items, inherited };
}

/** How `resource` is written in `file`, or a refusal (module comment). */
export function resourceText(
	ctx: EditContext,
	resource: ResourceId,
	file: string,
): string | Refused {
	const res = ctx.index.resources.get(resource);
	if (!res) return refused('unknown-target');
	const visit = ctx.index.visits.find((v) => v.file === file);
	const prefix = visit?.resourcePrefix ?? { kind: 'none' };
	if (prefix.kind === 'unknown') return refused('unsupported-form', [res.decl.header]);
	let text = resource;
	if (prefix.kind === 'id') {
		if (!resource.startsWith(`${prefix.id}.`))
			return refused('unsupported-form', [res.decl.header]);
		text = resource.slice(prefix.id.length + 1);
	}
	return isId(text) ? text : refused('unsupported-form', [res.decl.header]);
}

/** `unknown-target` unless the resource is declared before `at` in reading order. */
export function declaredBefore(
	ctx: EditContext,
	resource: ResourceId,
	at: { file: string; from: number },
): Refused | null {
	const res = ctx.index.resources.get(resource);
	if (!res) return refused('unknown-target');
	const d = { file: res.decl.block.file, from: res.decl.block.from };
	return compareParseOrder(ctx.ws.includes, d, at, 'first') < 0
		? null
		: refused('unknown-target', [res.decl.header]);
}

/** Removes the given own items, grouped by statement. */
function removeOwn(ctx: EditContext, gone: readonly AllocationSite[]): EditOp[] | Refused {
	const by = new Map<string, { statement: SourceRange; items: SourceRange[] }>();
	for (const a of gone) {
		const g = by.get(rangeKey(a.statement)) ?? { statement: a.statement, items: [] };
		g.items.push(a.item);
		by.set(rangeKey(a.statement), g);
	}
	const ops: EditOp[] = [];
	for (const { statement, items } of by.values()) {
		const file = ctx.ws.files.get(statement.file);
		if (!file) return refused('unknown-target', [statement]);
		const r = removeItems(file, statement, items);
		if ('status' in r) return r;
		ops.push(...r);
	}
	return ops;
}

/**
 * effort_no_allocations (module comment, "Scheduling"): the effort leaves of the subtree that
 * have allocations now and none after the edit. A removed item reaches the task itself and the
 * descendants declared after its statement (they inherited it); new ids, those declared after
 * `addAt`. Bookings do not count: TaskScenario#preScheduleCheck needs an allocation for any
 * effort.
 */
function effortLeft(
	ctx: EditContext,
	own: Own,
	remove: readonly AllocationSite[],
	addAt: { file: string; from: number } | null,
): Refused | null {
	const { ws, index } = ctx;
	const read = stateReader(ws, index);
	const at: SourceRange[] = [];
	for (const id of subtree(index, 'task', own.task.id)) {
		const sym = index.tasks.get(id);
		if (!sym || sym.children.length > 0) continue;
		const effort = sym.attrs.filter((a) => a.keyword === 'effort');
		if (effort.length === 0) continue;
		const decl = { file: sym.decl.block.file, from: sym.decl.block.from };
		const reaches = (r: { file: string; from: number }): boolean =>
			id === own.task.id || compareParseOrder(ws.includes, r, decl, 'first') < 0;
		if (addAt && reaches(addAt)) continue;
		const allocs = [...read(id).state.allocs];
		if (allocs.length === 0) continue;
		for (const a of remove) {
			const i = reaches(a.statement) ? allocs.indexOf(a.resource) : -1;
			if (i >= 0) allocs.splice(i, 1);
		}
		if (allocs.length === 0) at.push(...effort.map((a) => a.statement));
	}
	return at.length > 0 ? refused('conflicting-attribute', at) : null;
}

/**
 * task_underspecified (module comment, "Scheduling"): a container's new allocation reaches the
 * children declared after it, so a leaf of the subtree that would stop being an implicit
 * milestone must not be left underspecified (dep-graph.ts `isUnderspecified`).
 */
function milestoneLost(ctx: EditContext, own: Own): Refused | null {
	const { ws, index } = ctx;
	const read = stateReader(ws, index);
	for (const id of subtree(index, 'task', own.task.id)) {
		const sym = index.tasks.get(id);
		if (!sym || sym.children.length > 0) continue;
		const st = read(id).state;
		if (st.allocs.length > 0 || st.milestone || !isMilestone(st, false)) continue;
		const allocated = { ...st, allocs: [...st.allocs, null] };
		if (isUnderspecified(allocated, dependentsOf(ws, index, id))) {
			return refused('conflicting-attribute', [sym.decl.header]);
		}
	}
	return null;
}

/**
 * The edit that leaves the own lists without `remove` and with `add` (ids not yet allocated),
 * placing new ids by the module comment.
 */
function reshape(
	ctx: EditContext,
	own: Own,
	remove: readonly AllocationSite[],
	add: readonly ResourceId[],
): IntentPlan {
	const gone = new Set(remove.map((a) => rangeKey(a.item)));
	const kept = own.items.filter((a) => !gone.has(rangeKey(a.item)));
	if (add.length === 0) {
		if (remove.length === 0) return noop('already-set');
		return effortLeft(ctx, own, remove, null) ?? removeOwn(ctx, remove);
	}
	const lost = milestoneLost(ctx, own) ?? checkAllocated(ctx, own.task);
	if (lost) return lost;
	const survivor = [...own.sites]
		.reverse()
		.find((s) => kept.some((a) => rangeKey(a.statement) === rangeKey(s.statement)));
	const target = survivor ?? own.sites[own.sites.length - 1] ?? null;
	const file = ctx.ws.files.get(target?.statement.file ?? own.task.decl.block.file);
	if (!file) return refused('unknown-target');
	const texts: string[] = [];
	for (const r of add) {
		const t = resourceText(ctx, r, file.path);
		if (typeof t !== 'string') return t;
		texts.push(t);
	}
	if (target && !survivor) {
		// Every list loses all its items: the last one takes the new ids in place of its items.
		const items = itemSpans(file, target.statement);
		const first = items?.[0];
		const last = items?.[items.length - 1];
		if (!first || !last) return refused('unknown-target', [target.statement]);
		for (const r of add) {
			const d = declaredBefore(ctx, r, target.statement);
			if (d) return d;
		}
		const left = effortLeft(ctx, own, remove, target.statement);
		if (left) return left;
		const others = remove.filter((a) => rangeKey(a.statement) !== rangeKey(target.statement));
		const rest = removeOwn(ctx, others);
		if ('status' in rest) return rest;
		return [replaceSpan(file, { from: first.from, to: last.to }, texts.join(', ')), ...rest];
	}
	const removal = removeOwn(ctx, remove);
	if ('status' in removal) return removal;
	const r = appendOrInsert(
		(p) => ctx.ws.files.get(p),
		target?.statement ?? null,
		own.task.decl.block,
		'allocate',
		texts.join(', '),
	);
	if ('status' in r) return r;
	for (const id of add) {
		const d = declaredBefore(ctx, id, r.at);
		if (d) return d;
	}
	const left = effortLeft(ctx, own, remove, r.at);
	if (left) return left;
	return [...removal, ...r.ops];
}

/** The own items that name `r` as an alternative (or may: any word of the body counts). */
const alternativeIn = (ctx: EditContext, items: readonly AllocationSite[], r: string) =>
	items.filter(
		({ body }) =>
			body &&
			ctx.ws.files.get(body.file)?.text.sliceString(body.from, body.to).split(/\W+/).includes(r),
	);

const unsupported = (items: readonly AllocationSite[]): Refused =>
	refused(
		'unsupported-form',
		items.map((a) => a.item),
	);

/** The ops read the options of the task's items themselves. */
const reading = (own: Own, plan: IntentPlan): IntentPlan => {
	const bodies = own.items.flatMap((a) => a.body ?? []);
	if ('status' in plan || bodies.length === 0) return plan;
	return plan.map((op) => ({ ...op, opaque: bodies.filter((b) => b.file === op.file) }));
};

const allocated = (own: Own, r: string): boolean =>
	own.inherited.has(r) || own.items.some((a) => a.resource === r);

/**
 * Before a `not-present` answer: an own item written with a macro call (`allocate a, ${who}`) may
 * name the resource, so the edit cannot tell and is refused (`text-only`) at that item. A plain
 * id that names no resource (a typo) keeps `not-present`.
 */
function notPresent(ctx: EditContext, own: Own, resource: ResourceId): Refused | Noop {
	const named = alternativeIn(ctx, own.items, resource);
	if (named.length > 0) return unsupported(named);
	const hidden = own.items.find(
		(a) => a.resource === null && (a.textOnly?.reason === 'macro-call' || /\$[{(]/.test(a.written)),
	);
	return hidden
		? refused('text-only', [hidden.item], { textOnly: 'macro-call' })
		: noop('not-present');
}

function inheritedRefusal(own: Own): Refused {
	return refused('inherited', [own.task.decl.header]);
}

export function allocatePlan(ctx: EditContext, intent: IntentOf<'allocate'>): IntentPlan {
	const own = ownLists(ctx, intent.task);
	if ('status' in own) return own;
	const wanted = new Set(intent.resources);
	for (const r of wanted) if (!ctx.index.resources.has(r)) return refused('unknown-target');
	for (const r of own.inherited) if (!wanted.has(r)) return inheritedRefusal(own);
	const remove = own.items.filter((a) => a.resource !== null && !wanted.has(a.resource));
	const add = [...wanted].filter((r) => !allocated(own, r));
	return reading(own, reshape(ctx, own, remove, add));
}

export function addAllocationPlan(ctx: EditContext, intent: IntentOf<'addAllocation'>): IntentPlan {
	const own = ownLists(ctx, intent.task);
	if ('status' in own) return own;
	if (!ctx.index.resources.has(intent.resource)) return refused('unknown-target');
	if (allocated(own, intent.resource)) return noop('already-set');
	return reading(own, reshape(ctx, own, [], [intent.resource]));
}

export function removeAllocationPlan(
	ctx: EditContext,
	intent: IntentOf<'removeAllocation'>,
): IntentPlan {
	const own = ownLists(ctx, intent.task);
	if ('status' in own) return own;
	if (own.inherited.has(intent.resource)) return inheritedRefusal(own);
	const remove = own.items.filter((a) => a.resource === intent.resource);
	if (remove.length === 0) return notPresent(ctx, own, intent.resource);
	return reading(own, reshape(ctx, own, remove, []));
}

export function replaceAllocationPlan(
	ctx: EditContext,
	intent: IntentOf<'replaceAllocation'>,
): IntentPlan {
	const own = ownLists(ctx, intent.task);
	if ('status' in own) return own;
	if (!ctx.index.resources.has(intent.to)) return refused('unknown-target');
	if (intent.from === intent.to) return noop('already-set');
	if (own.inherited.has(intent.from)) return inheritedRefusal(own);
	const items = own.items.filter((a) => a.resource === intent.from);
	if (items.length === 0) return notPresent(ctx, own, intent.from);
	const there = allocated(own, intent.to);
	const kept = there ? items.filter((a) => a.body) : alternativeIn(ctx, items, intent.to);
	if (kept.length > 0) return unsupported(kept);
	if (there) return reading(own, reshape(ctx, own, items, []));
	const ops: EditOp[] = [];
	for (const a of items) {
		const file = ctx.ws.files.get(a.ref.file);
		if (!file) return refused('unknown-target', [a.ref]);
		const text = resourceText(ctx, intent.to, file.path);
		if (typeof text !== 'string') return text;
		const d = declaredBefore(ctx, intent.to, a.statement);
		if (d) return d;
		ops.push(replaceSpan(file, a.ref, text));
	}
	return ops;
}

export const ALLOCATION_HANDLERS: IntentHandlers = {
	allocate: { plan: allocatePlan },
	addAllocation: { plan: addAllocationPlan },
	removeAllocation: { plan: removeAllocationPlan },
	replaceAllocation: { plan: replaceAllocationPlan },
};
