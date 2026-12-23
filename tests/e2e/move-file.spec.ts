// SPDX-License-Identifier: GPL-2.0-or-later
// "Move to file…" (phase-4.md 38) on the desktop, the Pixel 7 and the iPhone 14: a person goes to a
// new file and a task to a file of the plan from their details, the schedule stays, one Undo takes a
// move back, a move that would break the plan says why and is off, and axe finds nothing. With
// MOVE_SHOTS=<folder> it also writes the pictures. What a move may do is file-move.test.ts.
import AxeBuilder from '@axe-core/playwright';
import { openSection, openSettings } from './lib/details-rig';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { moveFileStrings as M } from '../../src/lib/strings-movefile';
import { READY_TIMEOUT_MS, openPlan, phone, press, show, text } from './lib/new-file-rig';

const dialog = (page: Page) => page.getByTestId('move-file');
const move = (page: Page) => dialog(page).getByRole('button', { name: M.move, exact: true });
const status = (page: Page) => dialog(page).getByTestId('move-file-status');
const scheduled = (page: Page) =>
	expect(page.getByRole('group', { name: 'Plan status' })).toContainText('Scheduled', {
		timeout: READY_TIMEOUT_MS,
	});

async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['MOVE_SHOTS'];
	if (dir) await page.screenshot({ path: `${dir}/move-file-${name}-${info.project.name}.png` });
}

/** Opens the dialog from the details of a row of the Gantt or the Resources view. */
async function ask(page: Page, info: TestInfo, view: 'gantt' | 'resources', key: string) {
	await show(page, info, view);
	const row = page
		.locator(`[role="row"][data-key="${key}"], [data-testid="resource-row"][data-key="${key}"]`)
		.first();
	await expect(row).toBeVisible({ timeout: READY_TIMEOUT_MS });
	await press(info, row);
	const button = page.getByRole('button', { name: 'Move to file…' });
	if (phone(info)) {
		if (!(await button.isVisible())) await row.press('Enter');
		// A person's file actions are in their "Id and text" row (phase-5.md release 5c).
		if (view === 'resources') await openSettings(page.getByTestId('person-details'), 'text');
	} else {
		const details = page.getByTestId('inspector');
		await expect(details.locator('[data-section="text"]')).toBeVisible({ timeout: 30_000 });
		await openSection(details, 'text');
	}
	await button.scrollIntoViewIfNeeded();
	await press(info, button);
	await expect(dialog(page)).toBeVisible();
	// Its slide in: the pictures and the taps are of the sheet at rest.
	await dialog(page).evaluate((d) =>
		Promise.all(d.getAnimations().map((a) => a.finished.catch(() => null))),
	);
}

test.describe('Move to file…', () => {
	test.setTimeout(READY_TIMEOUT_MS * 2);

	test('a person goes to a new file, and Undo brings them back', async ({ page }, info) => {
		await openPlan(page);
		await scheduled(page);
		const before = await text(page);
		const id = /^resource (\w+)/m.exec(before)?.[1] ?? '';
		await ask(page, info, 'resources', `resource:${id}`);
		// Nothing else to pick in a plan of one file: the new file's name is asked at once.
		await expect(move(page)).toBeDisabled();
		await dialog(page).getByLabel('Name', { exact: true }).fill('people');
		await expect(status(page)).toContainText('people.tji');
		await expect(status(page)).toContainText(M.kept);
		await expect(move(page)).toBeEnabled();
		await shot(page, info, 'new');
		const axe = await new AxeBuilder({ page }).include('[data-testid="move-file"]').analyze();
		expect(axe.violations.map((v) => v.id)).toEqual([]);
		if (phone(info)) {
			for (const b of await dialog(page).locator('form button, .choice').all())
				expect((await b.boundingBox())?.height).toBeGreaterThanOrEqual(44);
		}
		await press(info, move(page));
		await expect(dialog(page)).toBeHidden();
		await expect.poll(() => text(page, 'people.tji')).toContain(`resource ${id}`);
		expect(await text(page)).toContain('include "people.tji"');
		await scheduled(page);

		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.getByRole('button', { name: /^Undo/ }).first().click();
		await expect.poll(() => text(page)).toBe(before);
	});

	test('a task goes to another file of the plan, which says the dates can shift', async ({
		page,
	}, info) => {
		await openPlan(page, 'ui-multifile');
		await scheduled(page);
		await ask(page, info, 'gantt', 'task:delivery.test');
		await press(info, dialog(page).getByRole('radio', { name: /support\.tji/ }));
		await expect(status(page)).toHaveText(M.reordered);
		await shot(page, info, 'task');
		await press(info, move(page));
		await expect(dialog(page)).toBeHidden();
		await expect
			.poll(() => text(page, 'tasks/support.tji'))
			.toContain('supplement task delivery {');
		expect(await text(page)).not.toContain('supplement task delivery {');
		await scheduled(page);
	});

	test('a move that breaks the plan says why, and stays off', async ({ page }, info) => {
		await openPlan(page);
		await scheduled(page);
		await ask(
			page,
			info,
			'resources',
			`resource:${/^resource (\w+)/m.exec(await text(page))?.[1]}`,
		);
		await dialog(page).getByLabel('Name', { exact: true }).fill('a//b.tji');
		await expect(status(page)).toHaveClass(/problem/);
		await expect(move(page)).toBeDisabled();
		await page.keyboard.press('Escape');
		await expect(dialog(page)).toBeHidden();
		expect(await text(page, 'a//b.tji')).toBe('');
	});
});
