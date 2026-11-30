// SPDX-License-Identifier: GPL-2.0-or-later
// Phone behaviour from the Phase 2 polish list (docs/phases/phase-2-polish.md items 6 and 9): the
// Plan tab's outline is not in the page while another tab shows, and comes back where it was; the
// floating task pill leaves the last row a place to scroll to.
import { expect, test, type Page } from '@playwright/test';
import { isTouch } from './lib/gantt-rig';
import { chooseSample } from './lib/plan-chooser';

const READY_TIMEOUT_MS = 120_000;

async function open(page: Page, sample: string): Promise<void> {
	await page.goto(`/app?sample=${sample}`);
	await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
		timeout: READY_TIMEOUT_MS,
	});
	await expect(page.getByRole('group', { name: 'Plan status' })).toContainText('Scheduled', {
		timeout: READY_TIMEOUT_MS,
	});
	await expect(page.locator('[role="row"][data-key]').first()).toBeVisible();
}

test.describe('phone polish', () => {
	test.setTimeout(READY_TIMEOUT_MS + 60_000);

	test('the hidden Plan tab has no outline mounted, and the tab keeps its scroll', async ({
		page,
	}, info) => {
		test.skip(!isTouch(info), 'the phone layout');
		await open(page, 'gantt-500');
		const trees = page.locator('#panel-plan [role="tree"]');
		await expect(trees).toHaveCount(0);

		await page.getByRole('tab', { name: 'Plan', exact: true }).click();
		const tasks = page.getByRole('tree', { name: 'Tasks' });
		await expect(tasks).toBeVisible();
		const scroller = tasks.locator('xpath=..');
		await scroller.evaluate((el) => (el.scrollTop = 900));
		await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(900);
		// A row in view; selecting it shows its declaration: the phone moves to the Text tab.
		// The outline draws the rows in view on the scroll event, a frame after the scroll: wait for one.
		let selectedKey = '';
		await expect
			.poll(async () => {
				selectedKey = await scroller.evaluate((el) => {
					const top = el.getBoundingClientRect().top;
					const rows = [...el.querySelectorAll<HTMLElement>('[role="treeitem"]')];
					return rows.find((r) => r.getBoundingClientRect().top > top + 20)?.dataset['key'] ?? '';
				});
				return selectedKey;
			})
			.not.toBe('');
		await tasks.locator(`[data-key="${selectedKey}"]`).click();

		await page.getByRole('tab', { name: 'Gantt', exact: true }).click();
		await expect(page.locator('#panel-gantt')).toBeVisible();
		await expect(trees).toHaveCount(0);
		// The page is far smaller without it: the plan's 500 rows are not in it twice.
		expect(await page.evaluate(() => document.querySelectorAll('*').length)).toBeLessThan(2500);

		await page.getByRole('tab', { name: 'Plan', exact: true }).click();
		const back = page.getByRole('tree', { name: 'Tasks' });
		await expect(back).toBeVisible();
		await expect
			.poll(() => back.locator('xpath=..').evaluate((el) => el.scrollTop))
			.toBeGreaterThan(890);
		await expect(back.locator('[aria-selected="true"]')).toHaveAttribute('data-key', selectedKey);
	});

	test('another plan starts with its own outline, at the top and nothing selected', async ({
		page,
	}, info) => {
		test.skip(!isTouch(info), 'the phone layout');
		await open(page, 'gantt-500');
		await page.getByRole('tab', { name: 'Plan', exact: true }).click();
		const scroller = page.getByRole('tree', { name: 'Tasks' }).locator('xpath=..');
		await scroller.evaluate((el) => (el.scrollTop = 900));
		await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(900);
		await page.getByRole('tab', { name: 'Gantt', exact: true }).click();
		await chooseSample(page, 'upstream-tutorial');
		await expect(page.getByRole('group', { name: 'Plan status' })).toContainText('Scheduled', {
			timeout: READY_TIMEOUT_MS,
		});
		await page.getByRole('tab', { name: 'Plan', exact: true }).click();
		const again = page.getByRole('tree', { name: 'Tasks' });
		await expect(again).toBeVisible();
		expect(await again.locator('xpath=..').evaluate((el) => el.scrollTop)).toBe(0);
		await expect(again.locator('[aria-selected="true"]')).toHaveCount(0);
	});

	test('the task pill leaves room to scroll the last row clear of it', async ({ page }, info) => {
		test.skip(!isTouch(info), 'the phone layout');
		await open(page, 'upstream-fedora-20');
		const gantt = page.getByTestId('gantt');
		// Nothing selected: the pill says the whole critical path is before the status date.
		const pill = gantt.locator('p.task[role="status"]:not(.sr-only)');
		await expect(pill).toBeVisible();
		// Scrolled to the end, the last row's bottom is above the pill's top. The rows mount as the
		// list scrolls (and the scroll height can grow as they do), so it scrolls to the end again and
		// reads the last mounted row until that holds, instead of reading once after a fixed time.
		const gap = (): Promise<number | null> =>
			gantt.evaluate((g) => {
				const s = g.querySelector<HTMLElement>('.scroller');
				if (s) s.scrollTop = s.scrollHeight;
				const rows = g.querySelectorAll('[role="row"][data-key]');
				const row = rows[rows.length - 1]?.getBoundingClientRect();
				const pill = g
					.querySelector('p.task[role="status"]:not(.sr-only)')
					?.getBoundingClientRect();
				return row && pill ? pill.top + 1 - row.bottom : null;
			});
		await expect
			.poll(gap, { message: 'the last row ends above the pill', timeout: 10_000 })
			.toBeGreaterThanOrEqual(0);
	});
});
