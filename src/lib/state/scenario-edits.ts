// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the plan's settings do with its baselines and scenarios (ADR-0026): set, add, rename and delete, each
 * one edit and one Undo. Apart from the state (scenarios.svelte.ts), as only that is in the first load.
 */
import type { EditIntent } from '../tjp/edit/types';
import { baselinesPath } from '../baselines/path';
import { scenariosStrings } from '../strings-scenarios';
import type { AppState } from './app.svelte';
import type { DispatchOutcome } from './edits-types';

type Host = Pick<AppState, 'run' | 'index' | 'edits' | 'workspace' | 'scenarios'>;
const S = scenariosStrings.edit;
/** Null when it was done, else why not, in words. */
export type Problem = string | null;
export type ManageIntent = Extract<
	EditIntent,
	{ type: 'renameBaseline' | 'deleteBaseline' | 'renameScenario' | 'deleteScenario' }
>;
/** Two names a person would not tell apart. */
const same = (a: string | null, b: string): boolean =>
	a?.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** Why an edit was refused, where there is something to do about it. */
function problem(o: DispatchOutcome | undefined): string {
	const why: Readonly<Record<string, string>> = scenariosStrings.refused;
	return (o?.status === 'refused' && why[o.reason]) || scenariosStrings.failed;
}

/** Keeps the dates on screen as a baseline, and compares with it. */
export async function setBaseline(app: Host, name: string): Promise<Problem> {
	const { workspace: ws, edits, run } = app;
	const result = run?.lastGood?.result;
	if (!ws || !edits || !result || run?.pending) return scenariosStrings.wait;
	// The dates on screen are of an earlier text.
	if (run?.outdated) return scenariosStrings.errors;
	const m = await Promise.all([
		import('../baselines/snapshot'),
		import('../baselines/file'),
		import('../tjp/edit/baselines'),
	]).catch(() => null);
	if (!m) return scenariosStrings.failed;
	const path = baselinesPath(ws.snapshot().entry);
	if (!ws.snapshot().files.has(path) && ws.addFile(path, '') !== 'added')
		return scenariosStrings.failed;
	const at = Math.floor(Date.now() / 60_000);
	const o = await edits.dispatch(
		{ type: 'setBaseline', name, at, tasks: m[0].snapshotOf(result) },
		{ label: { text: S.set(name), approx: false } },
	);
	if (o.status === 'applied') {
		const all = m[1].parseBaselines(ws.texts()[path] ?? '');
		const id = all[all.length - 1]?.id;
		if (id) app.scenarios.compare(`baseline:${id}`);
		return null;
	}
	return problem(o);
}

/** A new name for a baseline or a scenario there is, or its removal. */
export async function change(app: Host, i: ManageIntent): Promise<Problem> {
	const baseline = i.type === 'renameBaseline' || i.type === 'deleteBaseline';
	const scenarios = app.index?.scenarios ?? [];
	const all = baseline ? app.scenarios.baselines : scenarios;
	const was = all.find((x) => x.id === i.id)?.name ?? i.id;
	// The scenarios' edit takes two of one name, as TaskJuggler does.
	if (i.type === 'renameScenario' && scenarios.some((s) => s.id !== i.id && same(s.name, i.name)))
		return scenariosStrings.taken;
	try {
		// Registers the edits, a chunk.
		await (baseline ? import('../tjp/edit/baselines') : import('../tjp/edit/scenarios-manage'));
	} catch {
		return scenariosStrings.failed;
	}
	const text = 'name' in i ? S.renamed(was, i.name) : S.deleted(was);
	const o = await app.edits?.dispatch(i, { label: { text, approx: false } });
	if (o?.status === 'applied' || o?.status === 'noop') return null;
	return problem(o);
}

/** A what-if: a scenario below the one on screen, with its dates. It is shown. */
export async function addScenario(app: Host, name: string): Promise<Problem> {
	try {
		await import('../tjp/edit/scenarios');
	} catch {
		return scenariosStrings.failed;
	}
	const has = app.index?.scenarios ?? [];
	if (has.some((s) => same(s.name, name))) return scenariosStrings.taken;
	const base =
		name
			.normalize('NFD')
			.replace(/\p{M}/gu, '')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '_')
			.replace(/^[^a-z]+|_+$/g, '') || 'scenario';
	const taken = new Set([app.scenarios.top, ...has.map((s) => s.id)]);
	let id = base;
	for (let n = 2; taken.has(id); n++) id = `${base}${n}`;
	const o = await app.edits?.dispatch(
		{
			type: 'addScenario',
			id,
			name: name.trim(),
			parent: app.scenarios.shown ?? app.scenarios.top,
		},
		{ label: { text: S.added(name.trim()), approx: false } },
	);
	if (o?.status !== 'applied') return scenariosStrings.failed;
	app.scenarios.choose(id);
	return null;
}
