// SPDX-License-Identifier: GPL-2.0-or-later
// The short task details and the date fields (phase-4.md 39, T34) on the desktop, the Pixel 7 and the
// iPhone 14: rows that open to the same editors in a sheet, every setting offered, a side panel with
// all of them open; the browser's own date picker. With DETAIL_SHOTS=<folder> it writes the pictures.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { MAIN_ROWS, OTHER_ROWS } from '../../src/lib/inspector/rows';
import { detailStrings as D } from '../../src/lib/strings-details';
import { openSettings } from './lib/details-rig';
import { READY_TIMEOUT_MS, openPlan, phone, press, show, text } from './lib/new-file-rig';

async function details(page: Page, info: TestInfo, key = 'task:delivery.test'): Promise<Locator> {
	await openPlan(page, 'ui-multifile');
	await show(page, info, 'gantt');
	const row = page.locator(`[role="row"][data-key="${key}"]`);
	await expect(row).toBeVisible({ timeout: READY_TIMEOUT_MS });
	await press(info, row);
	await row.press('Enter');
	const panel = phone(info)
		? page.getByRole('dialog', { name: 'Task details' })
		: page.getByRole('complementary', { name: 'Details' });
	await expect(panel.getByLabel('Name', { exact: true })).toBeVisible();
	await panel.evaluate((d) =>
		Promise.all(d.getAnimations().map((a) => a.finished.catch(() => null))),
	);
	return panel;
}
async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['DETAIL_SHOTS'];
	if (dir) await page.screenshot({ path: `${dir}/${name}-${info.project.name}.png` });
}
/** A sheet's head is a `header` in a modal dialog, over the page's own. */
const SHEET = ['landmark-no-duplicate-banner'];
/** A plan that is not on GitHub has no issue to link (issue-plan.spec.ts has one). */
const OTHERS = OTHER_ROWS.filter((k) => k !== 'issue');
const plan = (page: Page): Promise<string> => text(page, 'tasks/delivery.tji');

test.describe('the task details', () => {
	test.setTimeout(READY_TIMEOUT_MS * 2);

	test('has every setting, short in a sheet and open in the side panel', async ({ page }, info) => {
		const panel = await details(page, info);
		await shot(page, info, 'details');
		if (!phone(info)) {
			await expect(panel.locator('[data-detail]')).toHaveCount(0);
			await openSettings(panel, ...OTHERS);
			for (const name of ['Kind of size', 'Start', 'Not after', 'Priority', 'Note'])
				await expect(panel.getByLabel(name, { exact: true }).last()).toBeAttached();
			return;
		}
		await panel.getByRole('button', { name: /Details height/ }).click();
		for (const key of MAIN_ROWS)
			await expect(panel.locator(`[data-detail="${key}"]`)).toBeAttached();
		await panel.getByRole('button', { name: D.add }).click();
		await expect(panel.locator('[data-offer="issue"]')).toHaveCount(0);
		for (const key of OTHERS)
			await expect(panel.locator(`[data-detail="${key}"], [data-offer="${key}"]`), key).toHaveCount(
				1,
			);
		await panel.getByRole('button', { name: D.addLess }).click();
		await openSettings(panel, ...MAIN_ROWS, ...OTHERS);
		await shot(page, info, 'open');
		const axe = await new AxeBuilder({ page })
			.include('dialog[open]')
			.disableRules(SHEET)
			.analyze();
		expect(axe.violations.map((v) => v.id)).toEqual([]);
	});

	test('a date has the browser’s picker and an optional time, and the cross removes it', async ({
		page,
	}, info) => {
		await page.addInitScript(() => {
			const seen: string[] = [];
			Object.assign(window, { pickers: seen });
			HTMLInputElement.prototype.showPicker = function () {
				seen.push(this.type);
			};
		});
		const panel = await details(page, info);
		const before = await plan(page);
		await openSettings(panel, 'minstart');
		const field = panel.getByLabel('Not before', { exact: true });
		await expect(field).toHaveAttribute('type', 'date');
		await field.click();
		expect(await page.evaluate(() => (window as unknown as { pickers: string[] }).pickers)).toEqual(
			['date'],
		);
		// A day from the picker (no key is pressed) is written without leaving the field.
		await field.fill('2026-03-25');
		await expect.poll(() => plan(page)).toMatch(/minstart 2026-03-25\n/);
		await expect(field).toHaveValue('2026-03-25');
		await panel.getByLabel(D.time('Not before')).fill('09:00');
		await expect.poll(() => plan(page)).toMatch(/minstart 2026-03-25-09:00\n/);
		await field.scrollIntoViewIfNeeded();
		await shot(page, info, 'date');
		const axe = await new AxeBuilder({ page })
			.include(phone(info) ? 'dialog[open]' : '[data-testid="inspector"]')
			.disableRules(SHEET)
			.analyze();
		expect(axe.violations.map((v) => v.id)).toEqual([]);
		await panel.getByRole('button', { name: D.clearDate('Not before') }).click();
		await expect.poll(() => plan(page)).toBe(before);
		await expect(field).toHaveValue('');
	});
});
