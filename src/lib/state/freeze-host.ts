// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The open app as the freeze screens see it (freeze-flow.svelte.ts `FreezeHost`, freeze-way-flow.svelte.ts
 * `WayHost`), and what the status date's place says of a frozen plan. Loaded with those screens.
 */
import { createTimeZoneHost } from '../../engine/timezone';
import { memoZones } from '../gantt/zones';
import { freezeStrings } from '../strings-freeze';
import { planContext } from '../tjp/edit/freeze';
import { freezeState, lastFreezeDay } from '../tjp/edit/freeze-plan';
import type { EditIntent } from '../tjp/edit/types';
import type { SymbolIndex } from '../tjp/index';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import type { AppState } from './app.svelte';
import type { FreezeBasis, FreezeHost, NoBasis, Written } from './freeze-flow.svelte';
import type { WayHost } from './freeze-way-flow.svelte';

export type FreezeApp = Pick<
	AppState,
	'run' | 'workspace' | 'edits' | 'ensureIndex' | 'checkNow' | 'scheduleOther' | 'readOnly'
>;

/** A day is the plan's zone's, not this device's. */
const zones = memoZones(createTimeZoneHost());

/** The index of the text as it is now. */
function indexNow(app: FreezeApp, ws: WorkspaceSnapshot): SymbolIndex | null {
	const run = app.run;
	return run && run.indexVersion === ws.version ? run.index : app.ensureIndex();
}

export function basisOf(app: FreezeApp): FreezeBasis | NoBasis {
	// `run` is what changes when anything does; the workspace itself is not reactive.
	const run = app.run;
	const ws = app.workspace?.snapshot();
	if (!run || !ws || run.pending || run.version !== ws.version) return 'waiting';
	if (run.status === 'errors' || run.status === 'failed' || run.outdated) return 'errors';
	const index = indexNow(app, ws);
	return run.lastGood && index ? { ws, index, result: run.lastGood.result } : 'waiting';
}

/** What is frozen: null when nothing is; '' when the day cannot be told (the status date is a macro). */
export function frozenDay(app: FreezeApp): string | null {
	void app.run;
	const ws = app.workspace?.snapshot();
	const index = ws ? indexNow(app, ws) : null;
	if (!ws || !index) return null;
	const state = freezeState(ws, index);
	if (!state.frozen) return null;
	if (state.now === null) return '';
	return lastFreezeDay({ timezone: planContext({ ws, index }).zone }, state.now, zones);
}

/** The last day that may be asked for: today in the plan's zone. */
export function todayOf(app: FreezeApp, at: number = Date.now() / 1000): string {
	const ws = app.workspace?.snapshot();
	const index = ws ? indexNow(app, ws) : null;
	const zone = ws && index ? planContext({ ws, index }).zone : null;
	return lastFreezeDay({ timezone: zone }, at, zones);
}

async function write(app: FreezeApp, intent: EditIntent, label: string): Promise<Written> {
	const o = await app.edits?.dispatch(intent, { label: { text: label, approx: false } });
	return o ?? { status: 'cancelled' };
}

/** Takes the recorded work out again: one edit, with its Undo. */
export const unfreeze = (app: FreezeApp): Promise<Written> =>
	write(app, { type: 'unfreeze' }, freezeStrings.edit.unfreeze);

function schedule(app: FreezeApp): FreezeHost['schedule'] {
	// Cancelled, the answer is no longer waited for; the engine finishes what it has begun.
	return (files, entry, signal) =>
		Promise.race([
			app.scheduleOther(files, entry, signal),
			new Promise<null>((done) =>
				signal.addEventListener('abort', () => done(null), { once: true }),
			),
		]);
}

/**
 * Whether the open plan's text is another than `was`; an empty file that was added is no change. By the text,
 * not by its version: every plan counts its versions from 0, and another may have been opened meanwhile.
 */
function changedSince(app: FreezeApp, was: WorkspaceSnapshot): boolean {
	const now = app.workspace?.snapshot();
	if (!now || now.entry !== was.entry) return true;
	for (const path of was.files.keys()) if (!now.files.has(path)) return true;
	for (const [path, { text }] of now.files) {
		const old = was.files.get(path)?.text;
		if (old ? old !== text && !old.eq(text) : text.length > 0) return true;
	}
	return false;
}

export function freezeHost(app: FreezeApp): FreezeHost {
	return {
		basis: () => basisOf(app),
		async settled() {
			const check = await app.checkNow();
			const ws = app.workspace?.snapshot();
			if (!check || !ws || ws.version !== check.version) return 'waiting';
			if (!check.ok || !check.record) return 'errors';
			const index = indexNow(app, ws);
			return index ? { ws, index, result: check.record.result } : 'waiting';
		},
		schedule: schedule(app),
		changedSince: (was) => changedSince(app, was),
		ensureFile(path) {
			const ws = app.workspace;
			if (!ws || app.readOnly) return false;
			return ws.snapshot().files.has(path) || ws.addFile(path, '') === 'added';
		},
		dispatch: (intent, label) => write(app, intent, label),
	};
}

export function wayHost(app: FreezeApp): WayHost {
	return {
		stopped() {
			const run = app.run;
			const ws = app.workspace?.snapshot();
			if (!run || !ws || run.pending || run.latest?.workspaceVersion !== ws.version) return null;
			const message = run.latest.result.messages.find(
				(m) => m.level === 'error' || m.level === 'fatal',
			);
			const index = indexNow(app, ws);
			return message && index ? { ws, index, message } : null;
		},
		schedule: schedule(app),
		changedSince: (was) => changedSince(app, was),
		dispatch: (intent, label) => write(app, intent, label),
	};
}
