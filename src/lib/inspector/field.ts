// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the inspector shows for one attribute of a task (phase-2.md 9.3 "Field rules"): read from
 * the symbol index, never from the schedule, so the field says what the text says.
 *
 * - `own`: written on the task itself, in the top scenario or without a scenario. The last such
 *   statement is the one TaskJuggler keeps and the one an edit rewrites (`lastSite`).
 * - `inherited`: not written here, but a parent task sets an attribute TaskJuggler inherits
 *   (priority, scheduling, minstart, maxend, flags, responsible). The field says where it comes
 *   from. With an edit context (the snapshot the index was built from) it is the edit API's own
 *   rule, `inheritedSites`: only a parent's statements read before the child was declared count.
 *   While the index lags the text there is no such context, and the nearest ancestor that writes
 *   the attribute stands in, whatever the order. It is display only: an edit writes a value on
 *   the task itself.
 *   In a scenario below the top one, a value that comes from a scenario above it is `inherited` too:
 *   from the plan, and an edit writes the scenario's own (phase-5.md 5.5, `inScenario`).
 * - `text-only`: written with a macro or a variable, or in a form the index cannot read. The
 *   inspector does not edit it and offers "Show in text".
 * - `unset`: nothing says anything.
 */
import { ancestorSteps, inheritedSites } from '../tjp/edit/task-attrs-checks';
import { readBefore } from '../tjp/edit/task-attrs-value';
import type { EditContext } from '../tjp/edit/types';
import {
	lastSite,
	type AttrSite,
	type SourceRange,
	type SymbolIndex,
	type TaskId,
	type TaskSymbol,
	type TextOnlyReason,
} from '../tjp/index';
import { printNumber, printValue, type TypedValue } from '../tjp/values';

export type FieldState =
	| { readonly kind: 'unset' }
	| { readonly kind: 'own'; readonly text: string; readonly at: SourceRange }
	| {
			readonly kind: 'inherited';
			readonly text: string;
			/** The task it comes from, or the scenario. */
			readonly from: TaskId;
			readonly fromName: string;
			readonly at: SourceRange;
	  }
	| {
			readonly kind: 'text-only';
			readonly reason: TextOnlyReason | 'unreadable';
			readonly at: SourceRange;
	  };

export const UNSET: FieldState = { kind: 'unset' };

/** The top scenario: unprefixed statements and its own are the ones an edit reads and writes. */
export const topScenario = (index: SymbolIndex): string | null => index.scenarios[0]?.id ?? null;

/** A parsed value as the inspector writes it in a field: a string's text, a date as TJP writes it. */
export function valueText(v: TypedValue): string | null {
	switch (v.kind) {
		case 'string':
			return v.value;
		case 'number': {
			const p = printNumber(v.value);
			return p.ok ? p.value : null;
		}
		case 'idList':
			return v.value.join(', ');
		default: {
			const p = printValue(v);
			return p.ok ? p.value : null;
		}
	}
}

/** The state of one site: its text, or why it cannot be shown or edited. */
export function siteState(site: AttrSite): FieldState {
	if (site.textOnly) return { kind: 'text-only', reason: site.textOnly.reason, at: site.statement };
	const text = site.parsed ? valueText(site.parsed) : null;
	return text === null
		? { kind: 'text-only', reason: 'unreadable', at: site.statement }
		: { kind: 'own', text, at: site.statement };
}

/** The task's own last site of a keyword in the top scenario. */
export function ownSite(index: SymbolIndex, sym: TaskSymbol, keyword: string): AttrSite | null {
	return lastSite(sym.attrs, keyword, null, topScenario(index));
}

/** What a scenario can have of its own; everything else is the same in all of them (task-attrs-scenario.ts). */
export const SCENARIO_ATTRS: ReadonlySet<string> = new Set([
	'effort',
	'length',
	'duration',
	'start',
	'end',
	'complete',
	'priority',
]);

/** Whether a statement counts in the scenario `chain` starts with. */
export const counts = (a: AttrSite, chain: readonly string[]): boolean =>
	a.scenario === null || chain.includes(a.scenario);

/**
 * A field in the shown scenario, `chain` being that one and those above it: its own statement, else the
 * last one above it, which it says the scenario of. Null when no scenario has one.
 */
function inScenario(
	index: SymbolIndex,
	sym: TaskSymbol,
	keyword: string,
	chain: readonly string[],
): FieldState | null {
	const site = sym.attrs.filter((a) => a.keyword === keyword && counts(a, chain)).at(-1);
	if (!site) return null;
	const s = siteState(site);
	if (s.kind !== 'own' || site.scenario === chain[0]) return s;
	const from = site.scenario ?? topScenario(index) ?? '';
	const fromName = index.scenarios.find((x) => x.id === from)?.name ?? from;
	return { kind: 'inherited', text: s.text, from, fromName, at: s.at };
}

/** The nearest group's statements of `keyword` that count in the scenario, read before the task is made. */
function sitesAbove(
	ctx: EditContext,
	sym: TaskSymbol,
	keyword: string,
	chain: readonly string[],
): readonly AttrSite[] {
	for (const { task, before } of ancestorSteps(ctx, sym)) {
		const own = task.attrs.filter(
			(a) => a.keyword === keyword && counts(a, chain) && readBefore(ctx, a.statement, before),
		);
		if (own.length > 0) return own;
	}
	return [];
}

/** Whether the task is a milestone in the scenario: the last size read there decides, as in TaskJuggler. */
export function milestoneSiteIn(
	index: SymbolIndex,
	sym: TaskSymbol,
	chain: readonly string[],
): AttrSite | null {
	if (chain.length < 2) return ownSite(index, sym, 'milestone');
	const last = sym.attrs
		.filter((a) => ['milestone', 'effort', 'length', 'duration'].includes(a.keyword))
		.filter((a) => counts(a, chain))
		.at(-1);
	return last?.keyword === 'milestone' ? last : null;
}

/** The nearest ancestor that writes `keyword` (see the module comment), with its field state. */
export function inheritedField(
	index: SymbolIndex,
	sym: TaskSymbol,
	keyword: string,
	ctx: EditContext | null = null,
	/** As in `readField`: a group's own value for the scenario reaches its tasks there. */
	chain: readonly string[] = [],
): FieldState | null {
	const scenarios = chain.length > 1 && SCENARIO_ATTRS.has(keyword) ? chain : null;
	if (ctx) {
		const site = (
			scenarios ? sitesAbove(ctx, sym, keyword, scenarios) : inheritedSites(ctx, sym, keyword)
		).at(-1);
		if (!site) return null;
		const up = [...index.tasks.values()].find((t) => t.attrs.includes(site));
		const s = siteState(site);
		return s.kind === 'own' && up
			? {
					kind: 'inherited',
					text: s.text,
					from: up.id,
					fromName: up.name ?? up.localId,
					at: s.at,
				}
			: s;
	}
	const seen = new Set<TaskId>();
	for (let p = sym.parent; p !== null && !seen.has(p);) {
		seen.add(p);
		const up = index.tasks.get(p);
		if (!up) return null;
		const site = scenarios
			? (up.attrs.filter((a) => a.keyword === keyword && counts(a, scenarios)).at(-1) ?? null)
			: ownSite(index, up, keyword);
		if (site) {
			const s = siteState(site);
			return s.kind === 'own'
				? {
						kind: 'inherited',
						text: s.text,
						from: up.id,
						fromName: up.name ?? up.localId,
						at: s.at,
					}
				: s;
		}
		p = up.parent;
	}
	return null;
}

/** One attribute: its own last site, else what a parent sets (only where TaskJuggler inherits). */
export function readField(
	index: SymbolIndex,
	sym: TaskSymbol,
	keyword: string,
	inherits = false,
	ctx: EditContext | null = null,
	/** The shown scenario and those above it (schedule/scenarios.ts `scenarioChain`), for `SCENARIO_ATTRS`. */
	chain: readonly string[] = [],
): FieldState {
	if (chain.length > 1 && SCENARIO_ATTRS.has(keyword)) {
		const s = inScenario(index, sym, keyword, chain);
		if (s) return s;
	}
	const site = ownSite(index, sym, keyword);
	if (site) return siteState(site);
	return (inherits ? inheritedField(index, sym, keyword, ctx, chain) : null) ?? UNSET;
}
