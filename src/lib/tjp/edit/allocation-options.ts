// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `setAllocation` (phase-5.md 5.4): the options of one person's `allocate` item on a task,
 * `allocate ana { alternative bo, cy select order persistent mandatory }`. It gives the item exactly
 * the options asked for, and rewrites only those that differ:
 *
 * - `alternative` adds up over statements, so the last list asked for goes into the first of them and
 *   the others go. Of several `select`s the last counts. `null` is none, TaskJuggler's `minallocated`.
 * - What else the body holds stays: `shifts` and comments. A body with nothing left in it goes. A
 *   comment inside a statement that would go or be rewritten cannot stay: `unsupported-form`.
 * - TaskJuggler takes an alternative only when it is declared above the task (`resource_id_expected`):
 *   `unknown-target`. A person who is their own alternative, or one listed twice, is `invalid-value`,
 *   as is a `select` it does not know. A group is fine, for the person and as an alternative.
 * - The item is the task's own plain one. `inherited` for a person only the parent allocates,
 *   `conflicting-attribute` for one allocated in another scenario alone or twice, `unknown-target`
 *   for one who is not on the task (`addAllocation` first).
 *
 * `allocationOptions` reads an item for a view. Lazy: importing this module registers the intent.
 */
import type { SyntaxNode } from '@lezer/common';
import type { AllocationSite, ResourceId, SourceRange } from '../index';
import { statementKeyword, statementsIn } from '../tree';
import { declaredBefore, resourceText } from './allocation';
import { addHandlers } from './apply';
import { itemNode, taskState } from './dep-graph';
import { addToBody, dropFromBody } from './deps-gap';
import { rangeKey, unprefixed } from './deps-links';
import { fileText, replaceSpan } from './layout';
import { checkBodyMacros } from './lists';
import { hasComment, readable, reading } from './opaque-body';
import { fileOf } from './props';
import { errorInside } from './refuse';
import { taskOf } from './task-attrs-checks';
import {
	isRefused,
	noop,
	refused,
	type EditContext,
	type EditOp,
	type IntentOf,
	type IntentPlan,
	type Refused,
} from './types';
import { lateEditNames } from '../../strings-edit-names';

/** TaskJuggler's ways to choose among the candidates (rule_allocationSelectionMode). */
export const SELECT_MODES = ['maxloaded', 'minloaded', 'minallocated', 'order', 'random'] as const;

/** The options an item says, as `setAllocation` takes them; ids as the plan has them. */
export interface AllocationOptions {
	readonly alternatives: readonly ResourceId[];
	readonly select: string | null;
	readonly persistent: boolean;
	readonly mandatory: boolean;
}

interface Body {
	readonly node: SyntaxNode;
	readonly of: (keyword: string) => SyntaxNode[];
	readonly options: AllocationOptions;
}

/** The words after a statement's keyword. */
const words = (s: SyntaxNode, text: string): string[] => {
	const out: string[] = [];
	for (let c = s.firstChild?.nextSibling; c; c = c.nextSibling)
		if (c.name === 'Identifier' || c.name === 'AbsoluteId') out.push(text.slice(c.from, c.to));
	return out;
};

function read(ctx: EditContext, a: AllocationSite): Body | Refused {
	const file = fileOf(ctx, a.item);
	if (isRefused(file)) return file;
	const node = itemNode(ctx.ws, a.item.file, a.item, 'AllocItem');
	if (!node) return refused('unknown-target', [a.item]);
	if (errorInside(file, node)) return refused('syntax-error', [a.item]);
	const body = node.getChild('Body');
	const stmts = body ? statementsIn(body) : [];
	for (const s of stmts) {
		const r = readable(ctx, { file: file.path, from: s.from, to: s.to });
		if (isRefused(r)) return r;
	}
	const text = fileText(file);
	const of = (k: string): SyntaxNode[] => stmts.filter((s) => statementKeyword(s, text) === k);
	// Resource ids are global; a `resourceprefix` comes before the id as written.
	const prefix = ctx.index.visits.find((v) => v.file === file.path)?.resourcePrefix;
	const up = prefix?.kind === 'id' ? `${prefix.id}.` : '';
	return {
		node,
		of,
		options: {
			alternatives: of('alternative').flatMap((s) => words(s, text).map((w) => up + w)),
			select:
				of('select')
					.flatMap((s) => words(s, text))
					.pop() ?? null,
			persistent: of('persistent').length > 0,
			mandatory: of('mandatory').length > 0,
		},
	};
}

/** The options of an `allocate` item; null when a macro writes them or they do not parse. */
export function allocationOptions(
	ctx: Pick<EditContext, 'ws' | 'index'>,
	item: AllocationSite,
): AllocationOptions | null {
	const r = read({ ...ctx, opts: {} }, item);
	return isRefused(r) ? null : r.options;
}

/** The person's own plain item on the task (module comment). */
function ownItem(ctx: EditContext, task: string, resource: string): AllocationSite | Refused {
	const { index } = ctx;
	const sym = taskOf(ctx, task);
	if (isRefused(sym)) return sym;
	if (!index.resources.has(resource)) return refused('unknown-target', [sym.decl.header]);
	const hidden = checkBodyMacros(ctx.ws, index, sym, ['allocate']);
	if (hidden) return hidden;
	const all = new Map(
		index.allocations
			.filter((a) => a.task === task && a.resource === resource)
			.map((a) => [rangeKey(a.item), a]),
	);
	const items = [...all.values()];
	const own = items.filter((a) => unprefixed(index, a.scenario));
	const [one] = own;
	if (one && own.length === 1) return one;
	if (items.length > 0)
		return refused(
			'conflicting-attribute',
			items.map((a) => a.item),
		);
	const up = taskState(ctx.ws, index, task).inherited?.allocs.includes(resource);
	return refused(up ? 'inherited' : 'unknown-target', [sym.decl.header]);
}

/** `alternative …` for the ids asked for, or a refusal (module comment). */
function alternativesText(
	ctx: EditContext,
	{ resource, alternatives }: IntentOf<'setAllocation'>,
	at: SourceRange,
): string | Refused {
	if (new Set([resource, ...alternatives]).size <= alternatives.length)
		return refused('invalid-value', [at]);
	const out: string[] = [];
	for (const id of alternatives) {
		const text = resourceText(ctx, id, at.file);
		const late = isRefused(text) ? text : declaredBefore(ctx, id, at);
		if (isRefused(late)) return late;
		out.push(text as string);
	}
	return `alternative ${out.join(', ')}`;
}

export function planSetAllocation(ctx: EditContext, intent: IntentOf<'setAllocation'>): IntentPlan {
	const item = ownItem(ctx, intent.task, intent.resource);
	if (isRefused(item)) return item;
	const { select } = intent;
	if (select !== null && !(SELECT_MODES as readonly string[]).includes(select))
		return refused('invalid-value', [item.item]);
	const list = alternativesText(ctx, intent, item.statement);
	if (isRefused(list)) return list;
	const body = read(ctx, item);
	if (isRefused(body)) return body;
	const file = fileOf(ctx, item.item);
	if (isRefused(file)) return file;

	const { options: was, of } = body;
	const gone: SyntaxNode[] = [];
	const rewritten: SyntaxNode[] = [];
	const added: string[] = [];
	const ops: EditOp[] = [];
	/** `keep` says `text` now; the other statements of its kind go. */
	const settle = (stmts: readonly SyntaxNode[], keep: SyntaxNode | undefined, text: string) => {
		if (keep) {
			rewritten.push(keep);
			ops.push(replaceSpan(file, keep, text));
		} else added.push(text);
		gone.push(...stmts.filter((s) => s !== keep));
	};
	const alternatives = of('alternative');
	const same = was.alternatives.join() === intent.alternatives.join();
	if (!same && intent.alternatives.length > 0) settle(alternatives, alternatives[0], list);
	else if (!same) gone.push(...alternatives);
	const selects = of('select');
	if (select === null) gone.push(...selects);
	else if (select !== was.select) settle(selects, selects[selects.length - 1], `select ${select}`);
	for (const flag of ['persistent', 'mandatory'] as const) {
		if (!intent[flag]) gone.push(...of(flag));
		else if (!was[flag]) added.push(flag);
	}
	const comments = [...gone, ...rewritten]
		.map(({ from, to }): SourceRange => ({ file: file.path, from, to }))
		.filter((r) => hasComment(ctx, r));
	if (comments.length > 0) return refused('unsupported-form', comments);
	if (gone.length > 0) {
		// With something to add the body stays, so a line of its own is all that goes.
		gone.sort((a, b) => a.from - b.from);
		ops.push(...dropFromBody(file, body.node, gone, added.length > 0));
	}
	if (added.length > 0) ops.push(addToBody(file, body.node, ...added));
	return ops.length > 0 ? reading(ops, item.body ? [item.body] : []) : noop('already-set');
}

addHandlers({ setAllocation: { plan: planSetAllocation } }, lateEditNames);
