// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `setLimit` (phase-5.md 5.4): one limit of a task or a resource, `limits { dailymax 6h }`. All of it
 * from TjpSyntaxRules.rb and Limits.rb, and checked with native tj3:
 *
 * - **A `limits` statement is the whole set.** A second one replaces the first (with a warning), and a
 *   person's own replaces what they inherit from their group, or a top-level person from the last
 *   `limits` above them outside any declaration. So the last own statement is edited; and a person's
 *   first own one repeats the inherited limits, or a new daily limit would lift the team's weekly one.
 *   Taking the last limit away takes the statements away, and the inherited limits hold again.
 * - A task's limits are not inherited but add up: those of every group it is in hold too, each for all
 *   the work below it together.
 * - A group of people hands its limits to the members declared below them, each with a count of its own;
 *   there is no limit of a group's total. A statement below a member does nothing for that member:
 *   `unsupported-form`.
 * - The limit meant is the one without options. One with a `period`, `start`, `end` or `resources`
 *   stands beside it under the same name; when that is all there is, the intent does not say which it
 *   means: `unsupported-form`.
 * - The value is a working duration, at least one time step (`1d` is the plan's daily hours):
 *   `invalid-value` otherwise, and for a name that is no limit.
 * - `inherited` to remove a limit that comes from the group or the plan; `conflicting-attribute` where
 *   a group has limits for another scenario, which a first own statement would overwrite, and where the
 *   statement that goes had overwritten another scenario's above it, which would then hold.
 * - `unsupported-form` for a comment inside what is replaced or removed.
 *
 * `limitsOf` reads them for a view. Lazy: importing this module registers the intent.
 */
import type { SyntaxNode } from '@lezer/common';
import type { TjpFile } from '../document';
import type { AttrSite, PropertyKind, ResourceSymbol, SourceRange, TaskSymbol } from '../index';
import { bodyOf, statementKeyword, statementsIn } from '../tree';
import { printValue, type TypedValue } from '../values';
import { addHandlers } from './apply';
import { fileText, insertStatement, removeStatements, replaceValue } from './layout';
import { checkBodyMacros } from './lists';
import { childBefore, hasComment, insertOwn, readable, reading, uncovered } from './opaque-body';
import {
	fileOf,
	inheritedSites,
	otherScenarioSites,
	ownSites,
	readBefore,
	removeSites,
	resourceAncestors,
	resourceOf,
} from './props';
import { validValue } from './refuse';
import { taskOf } from './task-attrs-checks';
import { topMacros, topStatements } from './top-level';
import {
	isRefused,
	noop,
	refused,
	type EditContext,
	type IntentOf,
	type IntentPlan,
	type Refused,
} from './types';
import { lateEditNames } from '../../strings-edit-names';

/** The limits TaskJuggler knows. Only the `max` ones hold work back; it never checks the `min` ones. */
export const LIMITS = [
	'dailymax',
	'weeklymax',
	'monthlymax',
	'maximum',
	'dailymin',
	'weeklymin',
	'monthlymin',
	'minimum',
] as const;

/** One limit as written. */
export interface WrittenLimit {
	readonly limit: string;
	/** `6h`. */
	readonly value: string;
	/** It has a `period`, `start`, `end` or `resources`; `setLimit` leaves it alone. */
	readonly options: boolean;
	readonly at: SourceRange;
}

interface Entry extends WrittenLimit {
	readonly node: SyntaxNode;
	readonly valueAt: SourceRange;
}

type Symbol = TaskSymbol | ResourceSymbol;

const inside = (r: SourceRange, o: SourceRange): boolean =>
	r.file === o.file && o.from <= r.from && r.to <= o.to;

/** The limits a `limits` statement sets. */
function entriesOf(ctx: EditContext, at: SourceRange): Entry[] | Refused {
	const node = readable(ctx, at);
	if (isRefused(node)) return node;
	const file = ctx.ws.files.get(at.file) as TjpFile;
	const text = fileText(file);
	const out: Entry[] = [];
	const body = bodyOf(node);
	for (const s of body ? statementsIn(body) : []) {
		const limit = statementKeyword(s, text);
		const value = s.firstChild?.nextSibling;
		if (!limit || !value) return refused('unsupported-form', [at]);
		const own = bodyOf(s);
		const range = (from: number, to: number): SourceRange => ({ file: file.path, from, to });
		const end = own ? (own.prevSibling?.to ?? own.from) : s.to;
		out.push({
			limit,
			value: text.slice(value.from, end),
			options: own !== null && statementsIn(own).length > 0,
			at: range(s.from, s.to),
			node: s,
			valueAt: range(value.from, end),
		});
	}
	return out;
}

/** The `limits` statement a resource takes over when it is declared, or null. */
function inheritedLimits(ctx: EditContext, sym: ResourceSymbol): SourceRange | null {
	const up = inheritedSites(ctx, sym, 'limits').pop();
	if (up) return up.statement;
	const top = resourceAncestors(ctx, sym).pop()?.res ?? sym;
	return (
		topStatements(ctx, 'limits')
			.filter((s) => readBefore(ctx, s, top.decl.header))
			.pop() ?? null
	);
}

/** A macro above that may write limits, or a group's limits of another scenario. */
function hiddenAbove(ctx: EditContext, sym: ResourceSymbol): Refused | null {
	for (const { res, before } of resourceAncestors(ctx, sym)) {
		const macro = checkBodyMacros(ctx.ws, ctx.index, res, ['limits']);
		if (macro) return macro;
		const other = otherScenarioSites(ctx.index, res.attrs, 'limits').filter((s) =>
			readBefore(ctx, s.statement, before),
		);
		if (other.length > 0)
			return refused(
				'conflicting-attribute',
				other.map((s) => s.statement),
			);
	}
	return topMacros(ctx, 'limits');
}

const symbolOf = (ctx: EditContext, of: PropertyKind, id: string): Symbol | Refused =>
	of === 'task' ? taskOf(ctx, id) : resourceOf(ctx, id);

/**
 * The limits that hold for a person or are written on a task, for a view: the own set, or the one a
 * person inherits. Null when a macro writes them. A task's groups have theirs too.
 */
export function limitsOf(
	{ ws, index }: Pick<EditContext, 'ws' | 'index'>,
	of: PropertyKind,
	id: string,
): { readonly limits: readonly WrittenLimit[]; readonly inherited: boolean } | null {
	const ctx = { ws, index, opts: {} };
	const sym = symbolOf(ctx, of, id);
	if (isRefused(sym) || checkBodyMacros(ws, index, sym, ['limits'])) return null;
	const own = ownSites(index, sym.attrs, 'limits').pop()?.statement;
	const at = own ?? (of === 'resource' ? inheritedLimits(ctx, sym as ResourceSymbol) : null);
	const list = at ? entriesOf(ctx, at) : [];
	if (isRefused(list)) return null;
	return {
		limits: list.map(({ limit, value, options, at: r }) => ({ limit, value, options, at: r })),
		inherited: at !== null && !own,
	};
}

const severalAt = (list: readonly Entry[]): SourceRange[] => list.map((e) => e.at);

function remove(
	ctx: EditContext,
	of: PropertyKind,
	sym: Symbol,
	own: readonly AttrSite[],
	limit: string,
): IntentPlan {
	const up = of === 'resource' ? inheritedLimits(ctx, sym as ResourceSymbol) : null;
	const last = own[own.length - 1]?.statement;
	if (!last) {
		const list = up ? entriesOf(ctx, up) : [];
		if (isRefused(list)) return list;
		const from = list.filter((e) => e.limit === limit);
		return from.length > 0 ? refused('inherited', severalAt(from)) : noop('not-present');
	}
	const list = entriesOf(ctx, last);
	if (isRefused(list)) return list;
	const named = list.filter((e) => e.limit === limit);
	const gone = named.filter((e) => !e.options);
	if (named.length === 0) return noop('not-present');
	if (gone.length === 0) return refused('unsupported-form', severalAt(named));
	const all = own.map((s) => s.statement);
	const comment = all.some((s) => hasComment(ctx, s));
	if (gone.length < list.length || (comment && !up && all.length === 1)) {
		const file = fileOf(ctx, last);
		if (isRefused(file)) return file;
		const lost = gone.map((e) => e.at).filter((r) => hasComment(ctx, r));
		if (lost.length > 0) return refused('unsupported-form', lost);
		return reading(
			removeStatements(
				file,
				gone.map((e) => ({ stmt: e.at })),
			),
			[last],
		);
	}
	// An empty block would still say "no limits", so a comment in it cannot stay.
	if (comment) return refused('unsupported-form', all);
	const others = uncovered(ctx, otherScenarioSites(ctx.index, sym.attrs, 'limits'), all, []);
	if (others.length > 0) return refused('conflicting-attribute', others);
	const ops = removeSites(ctx, own);
	return isRefused(ops) ? ops : reading(ops, all);
}

/** The first own statement, with what the person inherits (module comment). */
function first(ctx: EditContext, of: PropertyKind, sym: Symbol, limit: string, value: string) {
	const lines: string[] = [];
	if (of === 'resource') {
		const hidden = hiddenAbove(ctx, sym as ResourceSymbol);
		if (hidden) return hidden;
		const up = inheritedLimits(ctx, sym as ResourceSymbol);
		const list = up ? entriesOf(ctx, up) : [];
		if (isRefused(list)) return list;
		for (const e of list) {
			if (e.limit === limit && !e.options) continue;
			if (hasComment(ctx, e.at)) return refused('unsupported-form', [e.at]);
			const text = ctx.ws.files.get(e.at.file)?.text.sliceString(e.at.from, e.at.to) ?? '';
			lines.push(text.replace(/\s+/g, ' '));
		}
	}
	lines.push(`${limit} ${value}`);
	const text = lines.length > 1 ? `limits {\n\t${lines.join('\n\t')}\n}` : `limits { ${lines[0]} }`;
	const { index } = ctx;
	return insertOwn(ctx, of, sym, text, otherScenarioSites(index, sym.attrs, 'limits'));
}

export function planSetLimit(ctx: EditContext, intent: IntentOf<'setLimit'>): IntentPlan {
	const { of, id, limit } = intent;
	const sym = symbolOf(ctx, of, id);
	if (isRefused(sym)) return sym;
	const at = [sym.decl.header];
	if (!(LIMITS as readonly string[]).includes(limit)) return refused('invalid-value', at);
	const hidden = checkBodyMacros(ctx.ws, ctx.index, sym, ['limits']);
	if (hidden) return hidden;
	const own = ownSites(ctx.index, sym.attrs, 'limits');
	if (intent.value === null) return remove(ctx, of, sym, own, limit);

	// Read by the same rule as `gaplength` (nonZeroWorkingDuration).
	const v = validValue(ctx, 'gaplength', intent.value.trim(), sym.decl.header);
	if ('status' in v) return v;
	const text = printValue(v as TypedValue);
	if (!text.ok) return refused('invalid-value', at);
	const last = own[own.length - 1]?.statement;
	if (!last) return first(ctx, of, sym, limit, text.value);

	const child = childBefore(ctx, of, sym, last);
	if (child) return refused('unsupported-form', [last]);
	const file = fileOf(ctx, last);
	if (isRefused(file)) return file;
	const list = entriesOf(ctx, last);
	if (isRefused(list)) return list;
	const named = list.filter((e) => e.limit === limit);
	const set = named.filter((e) => !e.options).pop();
	if (set) {
		if (hasComment(ctx, set.valueAt)) return refused('unsupported-form', [set.at]);
		const op = replaceValue(file, set.valueAt, v);
		return 'status' in op ? op : reading([op], [last]);
	}
	if (named.length > 0) return refused('unsupported-form', severalAt(named));
	const end = list[list.length - 1];
	const ops = insertStatement(
		file,
		last,
		`${limit} ${text.value}`,
		end && inside(end.at, last) ? { after: end.at } : 'end',
	);
	return isRefused(ops) ? ops : reading(ops, [last]);
}

addHandlers({ setLimit: { plan: planSetLimit } }, lateEditNames);
