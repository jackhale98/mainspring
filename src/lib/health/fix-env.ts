// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a finding's fix can do in the app (`FixEnv`, run-fix.ts), for the health panel and for a task's
 * own findings in its details. `leave` clears the way for what the fix opens, as each place needs.
 */
import { InspectorActions } from '../inspector/actions';
import type { AppState } from '../state/app.svelte';
import type { FixEnv } from './run-fix';

export function fixEnv(app: AppState, leave: FixEnv['leave']): FixEnv {
	const actions = new InspectorActions({
		edits: () => app.edits,
		view: () => app.inspector.view,
	});
	return {
		openDependencyPicker: (task, role) => app.openDependencyPicker(task, role),
		openInWorkload: (resource, at) => app.openInWorkload(resource, at),
		openInCalendar: (resource) => {
			app.selection.selectResource(resource, 'visual');
			app.shell?.showView?.('calendar');
		},
		showWhy: (task) => app.showWhy(task),
		showInText: (at) => (app.shell ? app.shell.showInText(at) : app.showRange(at)),
		edit: (e) => actions.edit(e),
		action: (a) => actions.action(a),
		say: (message) => app.edits?.say(message, true),
		leave,
	};
}
