// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `addReport` (ADR-0031 #3): writes a ready-made report's definition (lib/reports/ready.ts) into the plan,
 * at the end of its main file, where everything a report can name has been read, `balance` and the
 * scenarios included. It gets a name no other report has, since TaskJuggler refuses a plan with two of one
 * name ("Status 2"): the names the engine listed (`taken`), and those in the text now, of whatever macro.
 * Lazy: importing this module registers it.
 */
import { lateEditNames } from '../../strings-edit-names';
import { READY_NAMES, readyDefinition } from '../../reports/ready';
import { addHandlers } from './apply';
import { fileText, insertStatement } from './layout';
import { refused, type EditContext, type IntentOf, type IntentPlan } from './types';

export function planAddReport(ctx: EditContext, intent: IntentOf<'addReport'>): IntentPlan {
	const { ws } = ctx;
	const file = ws.files.get(ws.entry);
	if (!file) return refused('unknown-target', []);
	const texts = [...ws.files.values()].map(fileText);
	const base = READY_NAMES[intent.report];
	const taken = (name: string): boolean =>
		intent.taken.includes(name) || texts.some((t) => t.includes(`"${name}"`) && named(t, name));
	let name = base;
	for (let n = 2; taken(name); n++) name = `${base} ${n}`;
	// The definition is written with two spaces a level; the plan's own indentation is `insertStatement`'s.
	const text = readyDefinition(intent.report, intent.options, name)
		.trimEnd()
		.replace(/^( {2})+/gm, (s) => '\t'.repeat(s.length / 2));
	return insertStatement(file, null, text, 'end');
}

/** Whether something with a keyword of a report has this name: "Status" is also a fine name for a task. */
function named(text: string, name: string): boolean {
	const own = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return new RegExp(`\\b(?:\\w*report|export|tagfile)\\s+(?:[\\w.]+\\s+)?"${own}"`).test(text);
}

addHandlers({ addReport: { plan: planAddReport } }, lateEditNames);
