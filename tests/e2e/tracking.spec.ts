// SPDX-License-Identifier: GPL-2.0-or-later
// Tracking (phase-5.md, release 4; ADR-0023) on the desktop, the Pixel 7 and the iPhone 14: the status date
// where progress is shown. With DETAIL_SHOTS=<folder> it writes the pictures.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { trackingStrings as T } from '../../src/lib/strings-tracking';
import { workStrings as W } from '../../src/lib/strings-work';
import { Rig } from './lib/gantt-rig';
import { READY_TIMEOUT_MS, phone, press, text } from './lib/new-file-rig';

async function openWork(page: Page, info: TestInfo): Promise<void> {
	await page.goto(
		`/app?sample=ui-people&hooks=edits${phone(info) ? '' : '&mode=visual&view=work'}`,
	);
	if (phone(info)) await page.locator('#tab-work').tap();
	await expect(page.getByTestId('work-slot')).toContainText('As of', { timeout: READY_TIMEOUT_MS });
}
async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['DETAIL_SHOTS'];
	if (dir) await page.screenshot({ path: `${dir}/track-${name}-${info.project.name}.png` });
}
async function axe(page: Page, on: string): Promise<void> {
	const r = await new AxeBuilder({ page }).include(on).analyze();
	expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}

test.describe('tracking', () => {
	test.setTimeout(READY_TIMEOUT_MS);

	test('the status date is set where progress is shown, and can follow today again', async ({
		page,
	}, info) => {
		await openWork(page, info);
		const before = await text(page);
		const button = page.getByTestId('status-date');
		const card = page.getByTestId('status-date-card');
		await press(info, button);
		await expect(card).toBeVisible();
		await shot(page, info, 'status-date');
		await axe(page, '[data-testid="status-date-card"]');
		const field = card.getByLabel(T.statusDate.title, { exact: true });
		await field.fill('2026-03-20');
		await field.press('Enter');
		await expect(button).toContainText('20', { timeout: READY_TIMEOUT_MS });
		expect(await text(page)).toContain('now 2026-03-20');
		await press(info, card.getByRole('button', { name: T.statusDate.follow }));
		await expect(card).toContainText(T.statusDate.follows);
		expect(await text(page)).not.toMatch(/^\s*now /m);
		await expect(page.getByTestId('work-slot')).not.toContainText(W.asOfPlan);
		await page.keyboard.press('Escape');
		const rig = new Rig(page, info);
		await rig.undoNewest();
		await rig.undoNewest();
		await expect.poll(() => text(page)).toBe(before);
	});
});
