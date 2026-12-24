// SPDX-License-Identifier: GPL-2.0-or-later
/** Test helpers for the freeze: the engine in Node, the fixtures of tests/fixtures/freeze, and the plan's own way. */
import fs from 'node:fs';
import path from 'node:path';
import { bootNodeEngine, loadCorpus, planRequest } from '../../../../engine/golden/run-wasm.mjs';
import { ROOT } from '../../../../tests/grammar/corpus';
import type { ScheduleRequest, ScheduleResult } from '../../../engine/protocol';
import { createTimeZoneHost } from '../../../engine/timezone';
import { createWorkspace, type Workspace } from '../../workspace/workspace';
import { buildIndex, type SymbolIndex } from '../index';
import { applyIntent } from './apply';
import type { FreezeAsk } from './freeze-types';
import type { EditIntent, EditResult } from './types';

export const HAS_ENGINE =
	process.env['TJP_EDIT_ENGINE'] === '1' ||
	fs.existsSync(path.join(ROOT, 'public/engine/manifest.json'));
export const ZONES = createTimeZoneHost();
export const DIR = path.join(ROOT, 'tests/fixtures/freeze');

type Files = Record<string, string>;
type Engine = Awaited<ReturnType<typeof bootNodeEngine>>;
let booted: Promise<Engine> | null = null;
let revision = 0;

/** The options every golden plan is scheduled with. */
const [any] = loadCorpus();
const blank = planRequest(any!.plan, any!.golden, 0) as ScheduleRequest;

export async function run(files: Files, entry: string, base = blank): Promise<ScheduleResult> {
	booted ??= bootNodeEngine({ log: () => {} });
	return (await booted).schedule({ ...base, entry, files, revision: ++revision });
}

/** The answer of a planner that is not to refuse. */
export function must<T extends object>(r: T): Exclude<T, { status: 'refused' | 'noop' }> {
	if ('status' in r && (r.status === 'refused' || r.status === 'noop'))
		throw new Error(JSON.stringify(r));
	return r as Exclude<T, { status: 'refused' | 'noop' }>;
}

export const read = (file: string): string => fs.readFileSync(path.join(DIR, file), 'utf8');

export interface Plan {
	readonly workspace: Workspace;
	ask(result: ScheduleResult, day: string): FreezeAsk;
	index(): SymbolIndex;
	/** Runs an intent as the app does and keeps it. */
	apply(intent: EditIntent): EditResult;
}

export function planOf(files: Files, entry = 'plan.tjp'): Plan {
	const workspace = createWorkspace({ entry, files });
	const index = (): SymbolIndex =>
		buildIndex(workspace.snapshot(), undefined, { cache: null, zones: ZONES });
	return {
		workspace,
		index,
		ask: (result, day) => ({ ws: workspace.snapshot(), index: index(), result, day }),
		apply(intent) {
			const r = applyIntent(workspace.snapshot(), index(), intent);
			if (r.status === 'edit') workspace.apply(r.edit);
			return r;
		},
	};
}
