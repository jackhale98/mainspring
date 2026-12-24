// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it, vi } from 'vitest';
import { costEdit, openCosts } from './costs-actions';
import { costsView } from './costs-view.svelte';

describe('openCosts', () => {
	it('shows the view, closes what is over it and remembers the tab', () => {
		const showView = vi.fn();
		const app = {
			inspector: { projectOpen: true },
			shell: { showView },
			phoneTab: 'plan',
		} as unknown as Parameters<typeof openCosts>[0];
		openCosts(app);
		expect(showView).toHaveBeenCalledWith('costs');
		expect(app.inspector.projectOpen).toBe(false);
		expect(costsView.from).toBe('plan');
		expect(costsView.focus).toBe(true);
		app.phoneTab = 'costs';
		openCosts(app);
		expect(costsView.from).toBe('plan');
	});
});

describe('costEdit', () => {
	it('is false when there is nothing to edit with', async () => {
		const app = { edits: null, inspector: { view: null } } as unknown as Parameters<
			typeof costEdit
		>[0];
		await expect(costEdit(app, { type: 'turnOffCosts' }, 'Costs turned off')).resolves.toBe(false);
	});
});
