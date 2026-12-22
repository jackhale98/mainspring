// SPDX-License-Identifier: GPL-2.0-or-later
// The filter by person and flag on the phone's Plan tab (phase-4.md 41, T31): the Gantt's own, shared.
// With DETAIL_SHOTS=<folder> it writes the pictures.
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { READY_TIMEOUT_MS, openPlan, phone } from './lib/new-file-rig';
import { pictureReady } from './lib/settle';

test('one filter for the Plan tab and the Gantt; clearing it brings the tree back', async ({
	page,
}, info) => {
	test.skip(!phone(info), 'the Plan tab is the phone layout');
	test.setTimeout(READY_TIMEOUT_MS * 2);
	await openPlan(page, 'ui-multifile');
	const tab = (name: string) => page.getByRole('tab', { name, exact: true });
	await tab('Plan').tap();
	const plan = page.locator('#panel-plan');
	const keys = () =>
		plan
			.getByRole('treeitem')
			.evaluateAll((rows) => rows.map((r) => r.getAttribute('data-key') ?? ''));
	await expect(plan.getByTestId('filter-button')).toBeVisible({ timeout: READY_TIMEOUT_MS });
	await expect.poll(async () => (await keys()).length).toBeGreaterThan(5);
	const all = await keys();

	await plan.getByTestId('filter-button').tap();
	const panel = plan.getByTestId('filter-panel');
	await expect(panel).toBeVisible();
	const box = await panel.boundingBox();
	const list = await plan.boundingBox();
	expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(
		(list?.y ?? 0) + (list?.height ?? 0) + 1,
	);
	await panel.getByRole('option', { name: /Ben/ }).tap();
	await expect.poll(async () => (await keys()).length).toBeLessThan(all.length);
	const some = await keys();
	expect(some.length).toBeGreaterThan(1);
	await expect(plan.getByTestId('plan-filter-note')).toContainText(/Ben . \d+ tasks?/);
	const dir = process.env['DETAIL_SHOTS'];
	if (dir) {
		await pictureReady(page);
		await page.screenshot({ path: `${dir}/plan-filter-${info.project.name}.png` });
	}
	const axe = await new AxeBuilder({ page })
		.include('#panel-plan')
		.disableRules(['heading-order'])
		.analyze();
	expect(axe.violations.map((v) => v.id)).toEqual([]);
	await panel.getByRole('button', { name: 'Done' }).tap();
	await expect(panel).toHaveCount(0);

	// The Gantt shows the same rows.
	await tab('Gantt').tap();
	const rows = page.locator('[role="treegrid"] [role="row"][data-key]');
	await expect
		.poll(() => rows.evaluateAll((r) => r.map((x) => x.getAttribute('data-key'))))
		.toEqual(some);
	await tab('Plan').tap();
	await expect.poll(keys).toEqual(some);
	await plan.locator('.filter-line').getByRole('button', { name: 'Clear filter' }).tap();
	await expect.poll(keys).toEqual(all);
});
