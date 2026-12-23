// SPDX-License-Identifier: GPL-2.0-or-later
/** An import on the wasm engine, booted in Node by run-wasm.mjs. Only tests import it. */
import fs from 'node:fs';
import path from 'node:path';
import { bootNodeEngine, loadCorpus, planRequest } from '../../../../../engine/golden/run-wasm.mjs';
import { ROOT } from '../../../../../tests/grammar/corpus';
import type { ScheduleRequest, ScheduleResult } from '../../../../engine/protocol';
import { dateChanges } from '../compare';
import type { Imported } from '../types';

/** Whether these tests cannot run: without a built engine, unless TJP_EDIT_ENGINE=1 asks for them. */
export const NO_ENGINE =
	process.env['TJP_EDIT_ENGINE'] !== '1' &&
	!fs.existsSync(path.join(ROOT, 'public/engine/manifest.json'));

let revision = 0;
let booted: ReturnType<typeof bootNodeEngine> | null = null;

export async function schedule(i: Imported): Promise<ScheduleResult> {
	const [any] = loadCorpus();
	if (!any) throw new Error('no golden plan');
	const blank = planRequest(any.plan, any.golden, 0) as ScheduleRequest;
	const engine = await (booted ??= bootNodeEngine({ log: () => {} }));
	const files = Object.fromEntries(i.files);
	return engine.schedule({ ...blank, entry: i.entry, files, revision: ++revision });
}
export const refused = (r: ScheduleResult): string[] =>
	r.messages.filter((m) => m.level === 'error' || m.level === 'fatal').map((m) => m.text);

const when = (t: number): string =>
	new Date(t * 60_000).toISOString().slice(5, 16).replace('T', ' ');
/** The tasks with other dates than in Project, each with those it has: `03-02 08:00 > 03-02 17:00`. */
export const changesOf = (r: ScheduleResult, i: Imported): Record<string, string | null> =>
	Object.fromEntries(
		dateChanges(r, i.dates).map((c) => [
			c.task,
			c.now && `${when(c.now.start)} > ${when(c.now.end)}`,
		]),
	);
