// SPDX-License-Identifier: GPL-2.0-or-later
/** "Add to plan" (ADR-0031 #3): one edit and one Undo. Loaded with the Reports view. */
import { InspectorActions } from '../inspector/actions';
import type { ReadyKind, ReadyOptions } from '../reports/ready';
import { reportsStrings as S } from '../strings-reports';
import type { AppState } from './app.svelte';

/** True when the plan has it now. `taken`: the names of the plan's reports, as the engine read them. */
export async function addReport(
	app: Pick<AppState, 'edits' | 'inspector'>,
	report: ReadyKind,
	options: ReadyOptions,
	taken: readonly string[],
	phone: boolean,
): Promise<boolean> {
	try {
		await import('../tjp/edit/add-report');
	} catch {
		app.edits?.say(S.addFailed, true);
		return false;
	}
	const actions = new InspectorActions({
		edits: () => app.edits,
		view: () => app.inspector.view,
	});
	const o = await actions.edit({
		intent: { type: 'addReport', report, options, taken },
		label: { text: S.added, approx: false },
	});
	if (o.status !== 'applied') return false;
	// A phone says nothing of an edit that went well: one sees it (Toasts.svelte). Not this one.
	if (phone) app.edits?.say(S.added, false);
	return true;
}
