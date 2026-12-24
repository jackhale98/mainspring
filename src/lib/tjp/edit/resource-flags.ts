// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `setResourceFlag` (phase-5.md, release 6): a flag of a person, such as `placeholder`. How TaskJuggler
 * reads `flags` is in index/flag-of.ts, whose `flagOfResource` is what a view asks.
 *
 * - On: the flag is appended to the person's last own plain `flags`, else `flags <flag>` goes first in the
 *   declaration, as for a task (7.2), so above the members of a group, who then have it too. It also goes
 *   above a `flags` of another scenario, which a plain one read later would replace. A flag that is not
 *   declared above that place is declared in the same edit, as `declareFlag` does it: in the last
 *   file-level `flags` above the person, else in a new one above the first person of the plan.
 * - Off: it goes from every own plain list, an empty one with its line; its declaration stays. One the
 *   group gives is `inherited`, at the group's statement, also when the person names it too.
 * - A comment that would go with it is `unsupported-form`, as is a `purge flags` of the person or a group,
 *   whose place among the lists decides what holds. A macro that may write flags is `macro-in-body` or
 *   `text-only`. Where a statement that goes had replaced another scenario's: `conflicting-attribute`.
 *
 * Lazy: importing this module registers the intent.
 */
import type { TjpFile } from '../document';
import type { AttrSite, ResourceSymbol, SourceRange } from '../index';
import { bodyOf, statementKeyword, statementsIn } from '../tree';
import { isId } from '../values';
import { purged } from './allocation-lists';
import { addHandlers } from './apply';
import {
	appendListItem,
	fileText,
	insertStatement,
	rankOf,
	removeListItems,
	removeStatements,
	statementNode,
	type Placement,
} from './layout';
import { checkBodyMacros } from './lists';
import { hasComment, uncovered } from './opaque-body';
import {
	fileOf,
	inheritedSites,
	macroWritten,
	otherScenarioSites,
	ownSites,
	pointOf,
	ranges,
	readBefore,
	resourceAncestors,
	resourceOf,
} from './props';
import { declareFlagBefore } from './task-attrs-names';
import {
	isNoop,
	isRefused,
	noop,
	refused,
	type EditContext,
	type EditOp,
	type IntentOf,
	type IntentPlan,
	type Refused,
	type Span,
} from './types';
import { lateEditNames } from '../../strings-edit-names';

/** The flags of a `flags` statement, with their places. */
function flagsIn(file: TjpFile | undefined, at: SourceRange): Array<Span & { flag: string }> {
	const node = file && statementNode(file, at);
	return (node?.getChildren('Flag') ?? []).map(({ from, to }) => ({
		from,
		to,
		flag: file?.text.sliceString(from, to) ?? '',
	}));
}

/** Above the first statement the order of 7.2 knows, a member included. */
function firstPlace(file: TjpFile, block: Span): Placement {
	const node = statementNode(file, block);
	const body = node && bodyOf(node);
	const text = fileText(file);
	const first = (body ? statementsIn(body) : []).find(
		(s) => rankOf('resource', statementKeyword(s, text) ?? '') !== null,
	);
	return first ? { before: { from: first.from, to: first.to } } : 'end';
}

/** The new `flags` statement of a person who has none. */
function insertFlags(
	ctx: EditContext,
	sym: ResourceSymbol,
	flag: string,
	others: readonly AttrSite[],
): EditOp[] | Refused {
	const { block } = sym.decl;
	const file = fileOf(ctx, block);
	if (isRefused(file)) return file;
	const text = `flags ${flag}`;
	const select = { from: 'flags '.length, to: text.length };
	const ops = insertStatement(file, block, text, firstPlace(file, block), { select });
	const other = others.find((s) => {
		const { file: f, from, to } = s.statement;
		return f === block.file && block.from <= from && to <= block.to;
	})?.statement;
	const at = isRefused(ops) ? null : pointOf(ops);
	if (!other || !at || at.from <= other.from) return ops;
	return insertStatement(file, block, text, { before: other }, { select });
}

/** The person the plan declares first, whose text can be edited around, and the one above `sym`. */
function roots(ctx: EditContext, sym: ResourceSymbol): { first: SourceRange; own: SourceRange } {
	const { resources, resourceRoots } = ctx.index;
	const own = resourceAncestors(ctx, sym).pop()?.res ?? sym;
	const first = resourceRoots
		.map((id) => resources.get(id))
		.find((r) => r && !r.expandedOnly && !readBefore(ctx, own.decl.block, r.decl.block));
	return { first: (first ?? own).decl.block, own: own.decl.block };
}

function setOn(
	ctx: EditContext,
	sym: ResourceSymbol,
	flag: string,
	own: readonly AttrSite[],
	others: readonly AttrSite[],
): IntentPlan {
	const last = own[own.length - 1]?.statement;
	let ops: EditOp[] | Refused;
	if (last) {
		const file = fileOf(ctx, last);
		if (isRefused(file)) return file;
		const op = appendListItem(file, last, flagsIn(file, last), flag);
		ops = isRefused(op) ? op : [op];
	} else ops = insertFlags(ctx, sym, flag, others);
	if (isRefused(ops)) return ops;
	const declared = ctx.index.flags.get(flag);
	const at = last ?? pointOf(ops) ?? sym.decl.block;
	if (declared && readBefore(ctx, declared, at)) return ops;
	const { first, own: root } = roots(ctx, sym);
	const declare = declareFlagBefore(ctx, flag, root, first);
	if (isRefused(declare)) return declare;
	return isNoop(declare) ? ops : [...ops, ...declare];
}

function setOff(
	ctx: EditContext,
	flag: string,
	own: readonly AttrSite[],
	others: readonly AttrSite[],
): IntentPlan {
	const ops: EditOp[] = [];
	const whole: SourceRange[] = [];
	const comments: SourceRange[] = [];
	for (const { statement } of own) {
		const file = fileOf(ctx, statement);
		if (isRefused(file)) return file;
		const items = flagsIn(file, statement);
		const gone = items.flatMap((x, i) => (x.flag === flag ? [i] : []));
		const some = removeListItems(file, items, gone);
		if (some) ops.push(...some);
		else whole.push(statement);
		for (const { from, to } of some ?? [statement]) {
			const at = { file: file.path, from, to };
			if (hasComment(ctx, at)) comments.push(at);
		}
	}
	if (comments.length > 0) return refused('unsupported-form', comments);
	const left = own.map((s) => s.statement).filter((s) => !whole.includes(s));
	const lost = uncovered(ctx, others, whole, left);
	if (lost.length > 0) return refused('conflicting-attribute', lost);
	for (const path of new Set(whole.map((s) => s.file))) {
		const file = ctx.ws.files.get(path);
		const list = whole.filter((s) => s.file === path).map((stmt) => ({ stmt }));
		if (file) ops.push(...removeStatements(file, list));
	}
	return ops;
}

export function planSetResourceFlag(
	ctx: EditContext,
	{ resource, flag, on }: IntentOf<'setResourceFlag'>,
): IntentPlan {
	const { ws, index } = ctx;
	const sym = resourceOf(ctx, resource);
	if (isRefused(sym)) return sym;
	if (!isId(flag)) return refused('invalid-value', [sym.decl.header]);
	const own = ownSites(index, sym.attrs, 'flags');
	const hidden = checkBodyMacros(ws, index, sym, ['flags']) ?? macroWritten(own);
	if (hidden) return hidden;
	const groups = resourceAncestors(ctx, sym).map((a) => a.res);
	const purges = [sym, ...groups]
		.flatMap((r) => r.attrs)
		.filter((a) => ['flags', ''].includes(purged(ctx, a) ?? 'none'));
	if (purges.length > 0) return refused('unsupported-form', ranges(purges));
	const names = (a: AttrSite): boolean =>
		flagsIn(ws.files.get(a.statement.file), a.statement).some((x) => x.flag === flag);
	const up = inheritedSites(ctx, sym, 'flags', true).filter(names);
	const mine = own.some(names);
	if (on && (mine || up.length > 0)) return noop('already-set');
	if (!on && up.length > 0) return refused('inherited', ranges(up));
	if (!on && !mine) return noop('not-present');
	const others = otherScenarioSites(index, sym.attrs, 'flags');
	return on ? setOn(ctx, sym, flag, own, others) : setOff(ctx, flag, own, others);
}

addHandlers({ setResourceFlag: { plan: planSetResourceFlag } }, lateEditNames);
