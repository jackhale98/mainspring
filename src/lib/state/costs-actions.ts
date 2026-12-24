// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the screens of costs do (ADR-0030): an edit, with the handlers of costs loaded before the first one,
 * and the way to the Costs view. Loaded with those screens.
 */
import type { Edit } from '../inspector/edit';
import { InspectorActions } from '../inspector/actions';
import { costsViewStrings as S } from '../strings-costs-view';
import type { EditIntent } from '../tjp/edit/types';
import type { AppState } from './app.svelte';
import { costsView } from './costs-view.svelte';

type Host = Pick<AppState, 'edits' | 'inspector'>;

/** One edit and one Undo, named `text` in the history. False when the plan did not change. */
export async function costEdit(app: Host, intent: EditIntent, text: string): Promise<boolean> {
	try {
		await import('../tjp/edit/costs');
	} catch {
		app.edits?.say(S.loadFailed, true);
		return false;
	}
	const actions = new InspectorActions({
		edits: () => app.edits,
		view: () => app.inspector.view,
	});
	const edit: Edit = { intent, label: { text, approx: false } };
	const o = await actions.edit(edit);
	return o.status === 'applied';
}

/** The Costs view, from Settings and the plan's menu: what was open over the views closes. */
export function openCosts(app: Pick<AppState, 'inspector' | 'shell' | 'phoneTab'>): void {
	if (app.phoneTab !== 'costs') costsView.from = app.phoneTab;
	app.inspector.projectOpen = false;
	costsView.focus = true;
	app.shell?.showView?.('costs');
}
