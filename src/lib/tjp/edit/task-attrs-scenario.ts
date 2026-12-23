// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `setAttr` and `removeAttr` in a scenario below the top one (phase-5.md 5.4, ADR-0023): the statement
 * with its prefix, `actual:effort 5d`. Only size, dates, `complete` and `priority` are written so; another
 * attribute is `not-in-scenario`.
 *
 * - The scenario's own statement is rewritten in place, `actual:effort` to `actual:length` as well. One
 *   that is read before a statement it takes the place of is removed, and written again after it.
 * - A new one goes after the last statement it takes the place of: the plain one, or one of a scenario
 *   between, in a supplement when that is where it is. Where the direction must
 *   change with a date, after what sets the direction. Without any, by the 7.2 order.
 * - The first of these places where scenario-reads.ts `checkChange` finds nothing wrong is taken:
 *   the value counts, no other scenario loses its own and no scenario gets a combination TaskJuggler
 *   does not take. Else its refusal. A size on a group is `conflicting-attribute`, as is one in a
 *   scenario that has its own `milestone`. Over a plain `milestone` it is fine: a milestone in the
 *   plan, work in the scenario.
 * - The value is written also when it is the one the scenario has from above: from then on it is the
 *   scenario's own, whatever happens to the plan.
 * - `removeAttr` removes the scenario's own statements only, so the value from above counts again.
 */
import type { AttrSite, SourceRange, SymbolIndex, TaskSymbol } from '../index';
import { scenarioChain } from './bookings-direction';
import { topScenario } from './dep-graph';
import { insertStatement, type Placement } from './layout';
import { checkChange } from './scenario-reads';
import {
	INHERITED,
	SIZING,
	ancestorSteps,
	fileOf,
	isContainer,
	macroWritten,
	ranges,
} from './task-attrs-checks';
import { pointOf, printed, removeSites, rewriteSize, rewriteValue } from './task-attrs-text';
import { checkAttrValue, parseAttrValue, readBefore } from './task-attrs-value';
import type { TypedValue } from '../values';
import {
	isNoop,
	isRefused,
	noop,
	refused,
	type AttrValue,
	type EditContext,
	type EditOp,
	type IntentPlan,
	type Refused,
} from './types';

/** The attributes an edit writes with a prefix. */
const IN_SCENARIO: ReadonlySet<string> = new Set([
	...SIZING,
	'start',
	'end',
	'complete',
	'priority',
]);
const DATES: ReadonlySet<string> = new Set(['start', 'end']);
/** What sets a direction; `period` sets the two dates. */
const DIRECTING: ReadonlySet<string> = new Set([
	...DATES,
	'period',
	'scheduling',
	'depends',
	'precedes',
]);

/** The statements that give `attr` its value. */
const givers = (attr: string): ReadonlySet<string> =>
	SIZING.has(attr)
		? new Set([...SIZING, 'milestone'])
		: new Set(DATES.has(attr) ? [attr, 'period'] : [attr]);

/** The scenario an intent means when it is not the top one, else null; or a refusal. */
export function scenarioOf(
	index: SymbolIndex,
	scenario: string | undefined,
	attr: string,
): string | null | Refused {
	const top = topScenario(index);
	if (scenario === undefined || scenario === top) return null;
	// A second top scenario takes no plain value, so nothing says what is above it.
	if (!scenarioChain(index, scenario).includes(top)) return refused('unknown-target');
	return IN_SCENARIO.has(attr) ? scenario : refused('not-in-scenario');
}

const inside = (r: SourceRange, o: SourceRange): boolean =>
	r.file === o.file && o.from <= r.from && r.to <= o.to;

interface Place {
	/** The declaration or supplement whose body it is in. */
	readonly owner: SourceRange;
	readonly at: Placement;
}

/** Where `scenario:attr` may go, best first (module comment); `own` goes. */
function places(
	ctx: EditContext,
	sym: TaskSymbol,
	scenario: string,
	attr: string,
	own: readonly AttrSite[],
): Place[] {
	const { index } = ctx;
	const chain = scenarioChain(index, scenario);
	const above = (a: AttrSite): boolean => a.scenario === null || chain.includes(a.scenario);
	const family = givers(attr);
	const wide = DATES.has(attr) ? DIRECTING : family;
	const sites = sym.attrs.filter((a) => wide.has(a.keyword) && !own.includes(a));
	const bodies = [sym.decl.block, ...sym.supplements.map((s) => s.block)];
	const by = (a: AttrSite | undefined, where: 'after' | 'before'): Place[] => {
		if (!a) return [];
		const s = a.statement;
		const owner = bodies.find((b) => inside(s, b));
		return owner ? [{ owner, at: where === 'after' ? { after: s } : { before: s } }] : [];
	};
	const ranked: Place = { owner: sym.decl.block, at: { scope: 'task', keyword: attr } };
	const over = sites.filter((a) => family.has(a.keyword) && above(a)).pop();
	return [
		...(over ? by(over, 'after') : [ranked]),
		...by(sites.filter(above).pop(), 'after'),
		...by(
			sites.find((a) => !above(a)),
			'before',
		),
		...(over ? [ranked] : []),
	];
}

function insertIn(
	ctx: EditContext,
	sym: TaskSymbol,
	scenario: string,
	attr: string,
	v: TypedValue,
	own: readonly AttrSite[],
): IntentPlan {
	const header = [sym.decl.header];
	const value = printed(v);
	if (value === null) return refused('invalid-value', header);
	const gone = removeSites(ctx, own);
	if (isRefused(gone)) return gone;
	const keyword = `${scenario}:${attr}`;
	const text = `${keyword} ${value}`;
	const select = { from: keyword.length + 1, to: text.length };
	const refusals: Refused[] = [];
	for (const p of places(ctx, sym, scenario, attr, own)) {
		const file = fileOf(ctx, p.owner);
		if (isRefused(file)) return file;
		const ops: readonly EditOp[] | Refused = insertStatement(file, p.owner, text, p.at, { select });
		if (isRefused(ops)) {
			refusals.push(ops);
			continue;
		}
		const at = pointOf(ops) ?? sym.decl.block;
		const bad =
			checkAttrValue(ctx, attr, v, at, header) ??
			checkChange(ctx, sym, { scenario, attr, value: v, at, replaces: own });
		if (!bad) return [...ops, ...gone];
		refusals.push(bad);
	}
	// A combination says more than the order it was tried in.
	return (
		refusals.find((r) => r.reason === 'conflicting-attribute') ??
		refusals[0] ??
		refused('reading-order', header)
	);
}

export function planSetIn(
	ctx: EditContext,
	sym: TaskSymbol,
	scenario: string,
	attr: string,
	value: AttrValue,
): IntentPlan {
	const sizing = SIZING.has(attr);
	const own = sym.attrs.filter(
		(a) => a.scenario === scenario && (sizing ? SIZING.has(a.keyword) : a.keyword === attr),
	);
	const last = own[own.length - 1];
	const v = parseAttrValue(attr, value, [last?.value ?? sym.decl.header]);
	if (isRefused(v)) return v;
	if (sizing) {
		const milestones = sym.attrs.filter(
			(a) => a.scenario === scenario && a.keyword === 'milestone',
		);
		if (milestones.length > 0) return refused('conflicting-attribute', ranges(milestones));
		if (isContainer(ctx, sym)) return refused('conflicting-attribute', [sym.decl.header]);
	}
	const written = macroWritten(own);
	if (written) return written;
	if (!last) return insertIn(ctx, sym, scenario, attr, v, []);
	const chain = scenarioChain(ctx.index, scenario).slice(1);
	const family = givers(attr);
	// One from above read after it takes its place, or loses its own to it.
	const early = sym.attrs
		.slice(sym.attrs.indexOf(last) + 1)
		.some((a) => family.has(a.keyword) && (a.scenario === null || chain.includes(a.scenario)));
	if (early) return insertIn(ctx, sym, scenario, attr, v, own);
	const plan =
		last.keyword === attr ? rewriteValue(ctx, last, attr, v) : rewriteSize(ctx, own, attr, v);
	if (isRefused(plan) || isNoop(plan)) return plan;
	const replaces = sizing ? own : [last];
	return checkChange(ctx, sym, { scenario, attr, value: v, at: last.statement, replaces }) ?? plan;
}

export function planRemoveIn(
	ctx: EditContext,
	sym: TaskSymbol,
	scenario: string,
	attr: string,
): IntentPlan {
	const of = (t: TaskSymbol): AttrSite[] =>
		t.attrs.filter((a) => a.scenario === scenario && a.keyword === attr);
	const own = of(sym);
	const written = macroWritten(own);
	if (written) return written;
	if (own.length > 0) {
		const change = { scenario, attr, value: null, at: null, replaces: own };
		return checkChange(ctx, sym, change) ?? removeSites(ctx, own);
	}
	// As in the plan: a group's own value for the scenario is its tasks' too.
	const up = INHERITED.has(attr)
		? ancestorSteps(ctx, sym).flatMap((s) =>
				of(s.task).filter((a) => readBefore(ctx, a.statement, s.before)),
			)
		: [];
	return up.length > 0 ? refused('inherited', ranges(up)) : noop('not-present');
}
