// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Where an edit goes while a scenario below the plan's top one is on screen (phase-5.md 5.4, 5.5). One
 * place for all views: a size, a date, progress or a priority is written for that scenario, with its
 * prefix, so the baseline keeps its dates; everything else has no prefix in TaskJuggler, goes to the
 * plain text, and its label says that it changes every scenario. An intent that names a scenario itself
 * keeps it.
 */
import { SCENARIO_ATTRS } from '../inspector/field';
import { scenarioEditStrings as S } from '../strings';
import { derivedScenario } from '../schedule/scenarios';
import type { ActionContext, ToastLabel } from './intents';
import type { EditIntent } from '../tjp/edit/types';
import type { SourceRange, SymbolIndex } from '../tjp/index';

const holds = (o: SourceRange, r: SourceRange): boolean =>
	o.file === r.file && o.from <= r.from && r.to <= o.to;

/** The scenario on screen when it is not the top one (schedule/scenarios.ts `derivedScenario`). */
export interface Shown {
	readonly id: string;
	readonly name: string;
}

/**
 * The scenario edits go to, taken when the call is made (`ScenarioState.target`) and settled on the text
 * it is planned on: one just added is in the text before any schedule has it.
 */
export type Target = (index: SymbolIndex) => Shown | null;

/** The scenario below the top one that an action is written for, or null. */
export const writesOf = (ctx: ActionContext): string | null =>
	ctx.writes === undefined ? derivedScenario(ctx.result) : ctx.writes;

/** What changes no date, or is about the scenarios themselves: nothing to say. */
const QUIET: ReadonlySet<EditIntent['type']> = new Set([
	'renameTask',
	'renameResource',
	'setCustomAttr',
	'declareFlag',
	'addInclude',
	'moveToFile',
	'addScenario',
	'renameScenario',
	'deleteScenario',
	'setBaseline',
	'renameBaseline',
	'deleteBaseline',
	'addShift',
	'setResourceFlag',
	'addStatusNote',
	'setStatusNote',
	'removeStatusNote',
	'setUpCosts',
	'turnOffCosts',
	'setDefaultRate',
	'setFixedCost',
	'setPayment',
	'setTaskAccount',
	'addAccount',
	'addReport',
	'format',
]);

const sets = (i: EditIntent): i is Extract<EditIntent, { type: 'setAttr' | 'removeAttr' }> =>
	i.type === 'setAttr' || i.type === 'removeAttr';

export function inScenario<T extends EditIntent>(i: T, shown: string): T {
	if (i.type === 'batch') return { ...i, intents: i.intents.map((x) => inScenario(x, shown)) };
	return sets(i) && i.scenario === undefined && SCENARIO_ATTRS.has(i.attr)
		? { ...i, scenario: shown }
		: i;
}

/**
 * The scenario recorded work is about, null for the top one, which the scenarios below it may take it from
 * (`trackingscenario`); undefined for another intent, or a booking the index has not.
 */
function workIn(i: EditIntent, index: SymbolIndex): string | null | undefined {
	if (i.type === 'addBooking') return i.scenario ?? null;
	if (i.type !== 'removeBooking') return undefined;
	const id = index.bookings.find((b) => holds(b.statement, i.booking))?.scenario;
	return id === index.scenarios[0]?.id ? null : id;
}

/**
 * The label of what `inScenario` gave: which scenario it changes, or that it changes every one.
 * `index`: of the text the intent is for.
 */
export function scenarioLabel(
	label: ToastLabel,
	i: EditIntent,
	shown: Shown,
	index: SymbolIndex,
): ToastLabel {
	const all = i.type === 'batch' ? i.intents : [i];
	const work = all.map((x) => workIn(x, index));
	const every = all.some((x) =>
		x.type === 'addBooking' || x.type === 'removeBooking'
			? workIn(x, index) === null
			: !QUIET.has(x.type) && !(sets(x) && (x.scenario || x.attr === 'note')),
	);
	const own = work.includes(shown.id) || all.some((x) => sets(x) && x.scenario === shown.id);
	if (!every && !own) return label;
	return { ...label, text: every ? S.every(label.text) : S.one(label.text, shown.name) };
}
