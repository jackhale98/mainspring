// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `setBaseline`, `renameBaseline` and `deleteBaseline` (ADR-0026): the file beside the plan that keeps its
 * baselines (lib/baselines/file.ts). The file is made before the first one is set, empty (`Workspace.addFile`,
 * as for "New file"); its first lines come with the edit, and an Undo leaves it empty.
 *
 * - A new one goes at the end, so that two of them are two places in the text. Its id
 *   is made from the time it was set and its name.
 * - `id-collision` for a name the plan has already; `invalid-value` for an empty name or no tasks;
 *   `unknown-target` for a baseline that is not there, or without the file.
 *
 * Loads with the view that needs it: importing this module registers the handlers, as bookings.ts does.
 */
import { FILE_HEAD, parseBaselines, printBaseline, type Baseline } from '../../baselines/file';
import { baselinesPath } from '../../baselines/path';
import type { TjpFile } from '../document';
import { addHandlers } from './apply';
import { fileText, lineBreakNear } from './lines';
import { refused, type EditContext, type EditOp, type IntentOf, type IntentPlan } from './types';
import { lateEditNames } from '../../strings-edit-names';

const fileOf = (ctx: EditContext): TjpFile | undefined =>
	ctx.ws.files.get(baselinesPath(ctx.ws.entry));

const op = (f: TjpFile, from: number, to: number, insert: string): EditOp => ({
	file: f.path,
	from,
	to,
	insert,
	element: { from, to },
});

/** Two names a person would not tell apart. */
const same = (a: string, b: string): boolean =>
	a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

function planSet(ctx: EditContext, intent: IntentOf<'setBaseline'>): IntentPlan {
	const f = fileOf(ctx);
	if (!f) return refused('unknown-target');
	const name = intent.name.trim();
	if (name === '' || intent.tasks.length === 0) return refused('invalid-value');
	const text = fileText(f);
	const has = parseBaselines(text);
	if (has.some((b) => same(b.name, name))) return refused('id-collision');
	// Made from the time and the name, so that two people's baselines are two after a merge. Any id in the
	// text is taken, also one that does not read.
	let [id, sum] = ['', 0];
	for (const c of name) sum = (sum * 31 + (c.codePointAt(0) ?? 0)) % 36 ** 2;
	const tail = sum.toString(36).padStart(2, '0');
	for (let n = intent.at; id === '' || new RegExp(`#\\s*baseline\\s+${id}\\b`).test(text); n++)
		id = `b${n.toString(36)}${tail}`;
	const eol = text === '' ? '\n' : lineBreakNear(text, 0);
	const lines = [
		...(text.trim() === '' ? FILE_HEAD(ctx.ws.entry) : []),
		...printBaseline({ id, name, at: intent.at, tasks: intent.tasks }),
	];
	const gap = text === '' || text.endsWith('\n') ? '' : eol;
	return [op(f, text.length, text.length, gap + lines.join(eol) + eol)];
}

/** The baseline an intent names, with its file. */
function find(
	ctx: EditContext,
	id: string,
): readonly [TjpFile, Baseline, readonly Baseline[]] | null {
	const f = fileOf(ctx);
	const all = f ? parseBaselines(fileText(f)) : [];
	const b = all.find((x) => x.id === id);
	return f && b ? [f, b, all] : null;
}

function planRename(ctx: EditContext, intent: IntentOf<'renameBaseline'>): IntentPlan {
	const at = find(ctx, intent.id);
	if (!at) return refused('unknown-target');
	const [f, b, all] = at;
	const name = intent.name.trim();
	if (name === '') return refused('invalid-value');
	if (all.some((x) => x !== b && same(x.name, name))) return refused('id-collision');
	return [op(f, b.nameAt.from, b.nameAt.to, JSON.stringify(name))];
}

function planDelete(ctx: EditContext, intent: IntentOf<'deleteBaseline'>): IntentPlan {
	const at = find(ctx, intent.id);
	return at ? [op(at[0], at[1].from, at[1].to, '')] : refused('unknown-target');
}

addHandlers(
	{
		setBaseline: { plan: planSet },
		renameBaseline: { plan: planRename },
		deleteBaseline: { plan: planDelete },
	},
	lateEditNames,
);
