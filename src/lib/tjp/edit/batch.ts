// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `batch` (ADR-0024 #5): several intents as one edit, so what a person answered about five tasks in
 * three files is one change and one Undo. Only intents that name their target by its id and leave every
 * id as it is may be in one (`BatchIntent`): a range, or an id that an earlier step renames, would name
 * something else by the time its turn comes.
 *
 * Each step is planned on the text the steps before it gave, with an index of its own, so it goes
 * through every check it would go through alone, and two steps may write in the same place. The
 * change sets are composed per file. A step with nothing to change is left out; a refused one refuses the
 * batch, with its place in the text as it was before the batch. Nothing is half written. Text that
 * several tasks share is asked about once, with everything the steps would change.
 *
 * A freeze in it means the text as it was before the batch: `restamp`.
 *
 * Loads with the view that needs it: importing this module registers the handler, as bookings.ts does.
 */
import type { ChangeSet } from '@codemirror/state';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type { SymbolIndex } from '../index';
import { addHandlers, applyIntent, newEditId } from './apply';
import { afterChanges } from './task-verify';
import {
	noop,
	type EditContext,
	type EditIntent,
	type EditResult,
	type IntentOf,
	type Refused,
	type SourceRange,
	type TjpEdit,
	type WorkspacePath,
} from './types';
import { lateEditNames } from '../../strings-edit-names';

/** `r` in the text before `done`, for a refusal at a later step. */
function before(
	r: SourceRange,
	done: ReadonlyMap<WorkspacePath, ChangeSet>,
	ws: WorkspaceSnapshot,
) {
	const cs = done.get(r.file);
	const file = ws.files.get(r.file);
	if (!cs || !file) return r;
	const back = cs.invert(file.text);
	return { file: r.file, from: back.mapPos(r.from, -1), to: back.mapPos(r.to, 1) };
}

/** A freeze made from version `from`, for version `to`. Not a range (`at`): the steps before may move it. */
export function restamp<T extends EditIntent>(i: T, from: number, to: number): T {
	if (i.type === 'batch') return { ...i, intents: i.intents.map((x) => restamp(x, from, to)) };
	return i.type === 'freeze' && i.basedOn === from ? { ...i, basedOn: to } : i;
}

export function applyBatch(ctx: EditContext, intent: IntentOf<'batch'>): EditResult {
	let ws: WorkspaceSnapshot = ctx.ws;
	let index: SymbolIndex = ctx.index;
	const done = new Map<WorkspacePath, ChangeSet>();
	const targets = new Map<WorkspacePath, SourceRange[]>();
	const back = (r: SourceRange): SourceRange => before(r, done, ctx.ws);
	/** The first refusal for shared text, with what every step shares. */
	let shared: Refused | null = null;
	for (const [i, given] of intent.intents.entries()) {
		const step = restamp(given, ctx.index.version, index.version);
		let r = applyIntent(ws, index, step, { ...ctx.opts });
		if (r.status === 'refused' && r.reason === 'shared-declaration' && r.affects) {
			const affects: ReadonlySet<string> = new Set([...(shared?.affects ?? []), ...r.affects]);
			shared = { ...(shared ?? { ...r, at: r.at.map(back) }), affects: [...affects] };
			r = applyIntent(ws, index, step, { ...ctx.opts, confirmShared: true });
		}
		if (r.status === 'noop') continue;
		if (r.status === 'refused') return { ...r, at: r.at.map(back) };
		const changes = new Map(Object.entries(r.edit.changes));
		for (const [path, ranges] of Object.entries(r.edit.targets)) {
			targets.set(path, [...(targets.get(path) ?? []), ...ranges.map(back)]);
		}
		for (const [path, cs] of changes) done.set(path, done.get(path)?.compose(cs) ?? cs);
		if (i === intent.intents.length - 1) break;
		({ snap: ws, index } = afterChanges({ ws, index, opts: ctx.opts }, changes, (id) => id));
	}
	if (shared) return shared;
	const base: Record<WorkspacePath, number> = {};
	const changes: Record<WorkspacePath, ChangeSet> = {};
	const inverse: Record<WorkspacePath, ChangeSet> = {};
	for (const [path, cs] of done) {
		const file = ctx.ws.files.get(path);
		// Steps can take each other back.
		if (!file || cs.apply(file.text).eq(file.text)) continue;
		base[path] = file.version;
		changes[path] = cs;
		inverse[path] = cs.invert(file.text);
	}
	const paths = Object.keys(changes);
	if (paths.length === 0) return noop('already-set');
	const edit: TjpEdit = {
		id: ctx.opts.id ?? newEditId(),
		intent,
		base,
		changes,
		inverse,
		targets: Object.fromEntries(paths.map((p) => [p, targets.get(p) ?? []])),
		select: null,
	};
	return { status: 'edit', edit };
}

addHandlers({ batch: { apply: applyBatch } }, lateEditNames);
