// SPDX-License-Identifier: GPL-2.0-or-later
// Plan health within reach (phase-4.md 40, T35): the count beside the plan's name on a phone, a mark on
// the rows it is about, a task's own findings in its details, and one line per finding.
// With DETAIL_SHOTS=<folder> it writes the pictures.
import { pictureReady } from './lib/settle';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { openSettings } from './lib/details-rig';
import { READY_TIMEOUT_MS, openPlan, phone, press, show } from './lib/new-file-rig';

async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['DETAIL_SHOTS'];
	if (!dir) return;
	await pictureReady(page);
	await page.screenshot({ path: `${dir}/${name}-${info.project.name}.png` });
}

test.describe('plan health within reach', () => {
	test.setTimeout(READY_TIMEOUT_MS * 2);

	test('one press opens it, and each finding is one line that opens to its fixes', async ({
		page,
	}, info) => {
		await openPlan(page, 'ui-multifile');
		const button = page.getByTestId('health-button');
		await expect(button).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await expect(button).toHaveAccessibleName(/^Plan health: \d+ problems?$/);
		const box = await button.boundingBox();
		if (phone(info)) {
			expect(box?.width).toBeGreaterThanOrEqual(44);
			expect(box?.height).toBeGreaterThanOrEqual(44);
		}
		await shot(page, info, 'health-top');
		await press(info, button);
		const row = page.getByTestId('health-panel').getByTestId('finding').first();
		await expect(row).toBeVisible();
		await expect(row.getByRole('group', { name: 'Fixes' })).toHaveCount(0);
		await shot(page, info, 'health-lines');
		await press(info, row.locator('summary'));
		await expect(row.locator('[data-fix]').first()).toBeVisible();
		await shot(page, info, 'health-open');
	});

	test('a row is marked, and the task’s details have its findings', async ({ page }, info) => {
		await openPlan(page, 'ui-multifile');
		await show(page, info, 'gantt');
		await expect(page.getByTestId('health-button')).toHaveAttribute('data-count', /[1-9]/, {
			timeout: READY_TIMEOUT_MS,
		});
		await press(info, page.getByTestId('health-button'));
		const panel = page.getByTestId('health-panel');
		const task = await panel
			.locator('[data-testid="finding"][data-task]')
			.nth(1)
			.getAttribute('data-task');
		await press(info, page.getByTestId('health-button'));
		await expect(panel).toBeHidden();
		if (phone(info)) {
			await page.getByRole('tab', { name: 'Plan', exact: true }).tap();
			const row = page.locator(`#panel-plan [role="treeitem"][data-key="task:${task}"]`);
			await expect(row).toContainText(/Plan health: \d+ problem/);
			await row.locator('.words').tap();
			await row.getByRole('button', { name: 'Details', exact: true }).tap();
		} else {
			const row = page.locator(`[role="row"][data-key="task:${task}"]`);
			await row.click();
			await row.press('Enter');
		}
		const details = phone(info)
			? page.getByRole('dialog', { name: 'Task details' })
			: page.getByRole('complementary', { name: 'Details' });
		const own = details.getByTestId('task-health');
		await openSettings(details, 'health');
		await expect(own.getByTestId('task-finding').first()).toBeVisible();
		await press(info, own.locator('summary').first());
		await expect(own.locator('[data-fix]').first()).toBeVisible();
		await shot(page, info, 'health-task');
		const axe = await new AxeBuilder({ page }).include('[data-testid="task-health"]').analyze();
		expect(axe.violations.map((v) => v.id)).toEqual([]);
	});
});
