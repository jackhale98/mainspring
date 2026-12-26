// SPDX-License-Identifier: GPL-2.0-or-later
/** What leads to the Reports view and out of it into the plan (ADR-0031). A phone has no tab for the view: the plan's menu opens it. */
import type { AppState, PhoneTab } from './app.svelte';

/** Where the view was opened from, for its Back; and whether it takes the focus when it is there. */
export const reportsFrom: { tab: PhoneTab; focus: boolean } = { tab: 'gantt', focus: false };

export function openReports(app: Pick<AppState, 'inspector' | 'shell' | 'phoneTab'>): void {
	if (app.phoneTab !== 'reports') reportsFrom.tab = app.phoneTab;
	app.inspector.projectOpen = false;
	reportsFrom.focus = true;
	app.shell?.showView?.('reports');
}
