// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `addScenario` (phase-5.md 5.4, ADR-0023): a scenario declared in the project header, below another
 * one. The plan's own dates stay as they are.
 *
 * - A plan without `scenario` statements has one, `plan`, which the first statement replaces
 *   (TjpSyntaxRules.rb:5173). So both are written, the id kept: `scenario plan "Plan" { scenario
 *   actual "Actual" }`, at the end of the header, but before a `trackingscenario`, or the include that
 *   holds it: TaskJuggler takes no scenario after one (`scenario_after_tracking`).
 * - Else the new one goes last in its parent's body, which is made when there is none, also in a file
 *   included in the header.
 * - `unknown-target` for a parent the plan has not; `id-collision` for a scenario it has;
 *   `unsupported-form` with two top scenarios, of which TaskJuggler only keeps the last;
 *   `macro-in-body` or `text-only` where a macro may declare a scenario or write `trackingscenario`.
 * - The parent's recorded work is written for the new scenario too (scenarios-work.ts), so that it starts
 *   with the parent's dates.
 * - `inherits-bookings` for a parent that takes its bookings from the tracking scenario. Only the last
 *   scenarios below that one do (TjpSyntaxRules.rb:3428), so a scenario below the parent would take
 *   the recorded work, and with it the dates, away from the parent. Not in a plan without bookings.
 *
 * `trackingscenario` is never written (phase-5.md 4.2). Loads with the view that needs it: importing
 * this module registers the handler, as bookings.ts does.
 */
import { isRecoveryStatement, MACRO_TOKENS } from '../grammar/parser';
import type { SourceRange } from '../index';
import { bodyOf, statementHead, statementKeyword, statementsIn } from '../tree';
import { isId } from '../values';
import type { SyntaxNode } from '@lezer/common';
import type { TjpFile } from '../document';
import { addHandlers } from './apply';
import { checkScenario } from './bookings-checks';
import { headerBodies, unreadIncludes } from './custom-declare';
import { quoted } from './custom-text';
import { topScenario } from './dep-graph';
import { fileText, insertStatement, type Placement } from './layout';
import { checkBodyMacros } from './lists';
import { projectOf } from './project';
import { fileOf } from './props';
import { checkSafeText } from './refuse';
import { copiedWork } from './scenarios-work';
import {
	isRefused,
	refused,
	type EditContext,
	type IntentOf,
	type IntentPlan,
	type Refused,
} from './types';
import { lateEditNames } from '../../strings-edit-names';

/** What a macro that declares a scenario, or says where work is recorded, has in it. */
const DECLARING = ['scenario', 'trackingscenario', 'include'];

/** Macros in the header that may declare a scenario (module comment). */
export function hidden(ctx: EditContext, block: SourceRange): Refused | null {
	const bodies = headerBodies(ctx, block);
	if (isRefused(bodies)) return bodies;
	const calls: SourceRange[] = [];
	const named: SourceRange[] = [];
	const read = (file: TjpFile, body: SyntaxNode): void => {
		for (const s of statementsIn(body)) {
			const at = { file: file.path, from: s.from, to: s.to };
			if (s.name === 'MacroCallStatement' && !isRecoveryStatement(s)) calls.push(at);
			if (statementKeyword(s, fileText(file)) !== 'scenario') continue;
			const id = statementHead(s)?.nextSibling;
			if (id && MACRO_TOKENS.has(id.name)) named.push(at);
			const inner = bodyOf(s);
			if (inner) read(file, inner);
		}
	};
	for (const { file, body } of bodies) read(file, body);
	if (named.length > 0) return refused('text-only', named, { textOnly: 'macro-call' });
	return (
		unreadIncludes(ctx) ?? checkBodyMacros(ctx.ws, ctx.index, { bodyMacroCalls: calls }, DECLARING)
	);
}

/** Whether the plan has recorded work, or a macro may write some. */
export const hasBookings = ({ index }: EditContext): boolean =>
	index.bookings.length > 0 ||
	[...index.macros.values()].some((defs) => defs.some((d) => d.words.has('booking')));

/** Where the first `scenario` statement goes in the header `block`: before `trackingscenario`. */
function placeIn(ctx: EditContext, block: SourceRange): Placement {
	const inside = (r: SourceRange): boolean =>
		r.file === block.file && block.from <= r.from && r.to <= block.to;
	const first = ctx.index.project?.attrs.find((a) => a.keyword === 'trackingscenario')?.statement;
	if (!first) return 'end';
	if (inside(first)) return { before: first };
	// In a file included there: before the include that brings it in.
	const { visits, edges } = ctx.ws.includes;
	let visit = visits.find((v) => v.file === first.file);
	while (visit && visit.edge !== null) {
		const site = edges[visit.edge]?.site;
		if (site && inside(site)) return { before: site };
		const { parent }: { parent: number | null } = visit;
		visit = parent === null ? undefined : visits[parent];
	}
	return 'end';
}

function planAddScenario(ctx: EditContext, intent: IntentOf<'addScenario'>): IntentPlan {
	const p = projectOf(ctx);
	if (isRefused(p)) return p;
	const at = [p.decl.header];
	const { id, parent } = intent;
	const { scenarios } = ctx.index;
	if (!isId(id) || intent.name.trim() === '') return refused('invalid-value', at);
	const name = checkSafeText(intent.name, at) ?? quoted(intent.name, at);
	if (isRefused(name)) return name;
	const macros = hidden(ctx, p.decl.block);
	if (macros) return macros;
	const taken = scenarios.find((s) => s.id === id);
	if (taken || id === topScenario(ctx.index))
		return refused('id-collision', taken ? [taken.statement] : at);
	const roots = scenarios.filter((s) => s.parent === null);
	if (roots.length > 1)
		return refused(
			'unsupported-form',
			roots.map((s) => s.statement),
		);
	const work = copiedWork(ctx, id, parent);
	if (isRefused(work)) return work;
	const text = `scenario ${id} ${name}`;
	const up = scenarios.find((s) => s.id === parent);
	if (scenarios.length === 0) {
		if (parent !== topScenario(ctx.index)) return refused('unknown-target');
		const file = fileOf(ctx, p.decl.block);
		if (isRefused(file)) return file;
		const top = checkSafeText(intent.top ?? 'Plan', at) ?? quoted(intent.top ?? 'Plan', at);
		if (isRefused(top)) return top;
		const both = `scenario ${parent} ${top} { ${text} }`;
		const ops = insertStatement(file, p.decl.block, both, placeIn(ctx, p.decl.block));
		return isRefused(ops) ? ops : [...ops, ...work];
	}
	if (!up) return refused('unknown-target');
	const recorded = hasBookings(ctx) ? checkScenario(ctx, parent) : null;
	if (isRefused(recorded)) return recorded;
	const file = fileOf(ctx, up.statement);
	if (isRefused(file)) return file;
	const ops = insertStatement(file, up.statement, text, 'end');
	if (isRefused(ops)) return ops;
	return [...ops.map((op) => ({ ...op, opaque: scenarios.map((s) => s.statement) })), ...work];
}

addHandlers({ addScenario: { plan: planAddScenario } }, lateEditNames);
