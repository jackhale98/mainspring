// SPDX-License-Identifier: GPL-2.0-or-later
// The desktop's layout (ADR-0025, T26): the labelled bar on the left, one bar on top without a footer,
// a side panel that is there only while something is selected or Health is open, the Gantt's narrow
// table, and the keyboard shortcuts with their list. The bar's own names and sizes are in
// people-shell.spec.ts, the toolbar's fit in gantt-toolbar-fit.spec.ts. DETAIL_SHOTS=<dir> also
// writes the pictures the gate shows.
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { closeCell } from './lib/rebalance-rig';
import { expect, test, type Page } from '@playwright/test';
import { READY_TIMEOUT_MS, Rig, isTouch } from './lib/gantt-rig';
import { animationsDone, appSettled, pictureReady } from './lib/settle';
import { busyCell, pointOf } from './lib/workload-heat';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const SHOTS = process.env['DETAIL_SHOTS'];

async function open(page: Page, query = 'sample=ui-people&mode=visual'): Promise<void> {
	await page.goto(`/app?${query}`);
	await expect(page.getByRole('group', { name: 'Plan status' })).toContainText('Scheduled', {
		timeout: READY_TIMEOUT_MS,
	});
	await appSettled(page);
}
const taskRow = (page: Page, i: number) =>
	page.locator('[role="treegrid"] [role="row"][data-key]').nth(i);
const panel = (page: Page) => page.getByTestId('inspector');
const view = (page: Page, name: string) =>
	page.getByRole('radiogroup', { name: 'Views' }).getByRole('radio', { name, exact: true });
/** Presses keys one after the other, as `G` and then a letter. */
async function keys(page: Page, ...list: string[]): Promise<void> {
	for (const k of list) await page.keyboard.press(k);
}

test.describe('the desktop layout', () => {
	test.setTimeout(READY_TIMEOUT_MS * 2);
	test.beforeEach(({ browserName: _b }, info) => {
		test.skip(isTouch(info), 'a desktop');
	});

	test('at 1440 the chart has at least 850 px and the whole plan shows', async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await open(page);
		const chart = await page.getByTestId('gantt-overlay').boundingBox();
		expect(chart?.width ?? 0).toBeGreaterThanOrEqual(850);
		const rows = page.locator('[role="treegrid"] [role="row"][data-key]');
		const last = await rows.last().boundingBox();
		expect(Number(await rows.last().getAttribute('aria-rowindex'))).toBe((await rows.count()) + 1);
		expect((last?.y ?? 1e4) + (last?.height ?? 0)).toBeLessThanOrEqual(900);
		// The dates and the sizes are whole.
		const cut = await page
			.locator('[role="treegrid"] [data-col="start"], [role="treegrid"] [data-col="effort"]')
			.evaluateAll((els) =>
				els.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent),
			);
		expect(cut).toEqual([]);
	});

	test('the panel opens with a selection, closes, and opens with the next one', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await open(page);
		await expect(panel(page)).toHaveCount(0);
		const before = await page.getByTestId('gantt').boundingBox();
		const top = await taskRow(page, 2).boundingBox();
		await taskRow(page, 2).locator('[data-col="name"]').click();
		await expect(panel(page)).toBeVisible();
		// The row that was clicked stays where it was.
		expect((await taskRow(page, 2).boundingBox())?.y).toBe(top?.y);
		await panel(page).getByRole('button', { name: 'Hide details' }).click();
		await expect(panel(page)).toHaveCount(0);
		expect((await page.getByTestId('gantt').boundingBox())?.width).toBe(before?.width);
		await expect(taskRow(page, 2)).toHaveAttribute('aria-selected', 'true');
		await taskRow(page, 3).locator('[data-col="name"]').click();
		await expect(panel(page)).toBeVisible();
	});

	test('a bar clicked where the panel opens stays in view', async ({ page }, info) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		const rig = await Rig.open(page, info, 'week', 'visual', 'ui-people');
		const pane = (await page.getByTestId('gantt').boundingBox())!;
		const right = pane.x + pane.width;
		// A task whose bar starts in the last 370 px, which the panel takes.
		const keys = await page
			.locator('[role="treegrid"] [role="row"][data-key^="task:"]')
			.evaluateAll((els) => els.map((e) => e.getAttribute('data-key')!.slice('task:'.length)));
		let at: { task: string; x: number; y: number } | null = null;
		for (const task of keys) {
			const { box } = await rig.peek(task).catch(() => ({ box: null }));
			if (box && box.x > right - 370 && box.x < right - 20)
				at = { task, x: box.x + 4, y: box.y + box.h / 2 };
		}
		expect(at).not.toBeNull();
		await page.mouse.click(at!.x, at!.y);
		await expect(panel(page)).toBeVisible();
		await rig.layoutSettled();
		const { box } = await rig.peek(at!.task);
		const edge = (await panel(page).boundingBox())!.x;
		expect(box.x).toBeLessThan(edge - 20);
	});

	test('the cursor in the text selects without opening the panel', async ({ page }) => {
		await page.setViewportSize({ width: 1600, height: 900 });
		await open(page, 'sample=gantt-manipulation&mode=split');
		await page
			.locator('.cm-line')
			.filter({ hasText: /^\s*task / })
			.first()
			.click();
		await expect(page.locator('[role="treegrid"] [aria-selected="true"]')).toHaveCount(1);
		await expect(panel(page)).toHaveCount(0);
	});

	test('every view, Health, Settings, the filter and the details have a shortcut', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await open(page);
		for (const [key, name] of [
			['w', 'Work'],
			['l', 'Workload'],
			['p', 'People'],
			['c', 'Calendar'],
			['r', 'Reports'],
			['g', 'Gantt'],
		] as const) {
			await keys(page, 'g', key);
			await expect(view(page, name)).toBeChecked();
		}
		await keys(page, 'g', 'h');
		await expect(panel(page).getByRole('heading', { name: 'Plan health' })).toBeVisible();
		await keys(page, 'd');
		await expect(panel(page)).toHaveCount(0);
		await keys(page, 'g', 's');
		await expect(panel(page).getByRole('heading', { name: 'This plan' })).toBeVisible();
		// Its first row has the focus, and Escape gives it back to the button.
		await expect(panel(page).locator('summary').first()).toBeFocused();
		await keys(page, 'Escape');
		await expect(panel(page)).toHaveCount(0);
		await expect(page.getByTestId('settings-button')).toBeFocused();
		await keys(page, '/');
		await expect(page.getByTestId('filter-panel')).toBeVisible();
		await keys(page, 'Escape');

		// From the task list, whose own keys stay its own: L there starts a link, G then L goes on.
		await taskRow(page, 2).locator('[data-col="name"]').click();
		await keys(page, 'd');
		await expect(panel(page)).toHaveCount(0);
		await keys(page, 'd');
		await expect(panel(page)).toBeVisible();
		// The focus stayed on the row, so the same key closes it again and is typed nowhere.
		await keys(page, 'd');
		await expect(panel(page)).toHaveCount(0);
		await keys(page, 'd');
		// Closed with the focus in the panel, the focus goes back to the row.
		await panel(page).getByRole('button', { name: 'Hide details' }).focus();
		await keys(page, 'd');
		await expect(panel(page)).toHaveCount(0);
		await expect(taskRow(page, 2)).toBeFocused();
		await keys(page, 'g', 'l');
		await expect(view(page, 'Workload')).toBeChecked();
	});

	test('a cell of the Workload has the panel until the view is left', async ({ page }) => {
		await page.setViewportSize({ width: 1600, height: 900 });
		await open(page, 'sample=gantt-manipulation&mode=split&hooks=edits,gantt,workload');
		await taskRow(page, 2).locator('[data-col="name"]').click();
		await expect(panel(page)).toBeVisible();
		await keys(page, 'g', 'l');
		await expect(page.getByTestId('heat-cell').first()).toBeAttached({ timeout: READY_TIMEOUT_MS });
		const busy = await busyCell(page);
		const at = await pointOf(page, busy.person, busy.col);
		await page.mouse.click(at.x, at.y);
		await expect(page.getByTestId('cell-details')).toBeVisible();
		await keys(page, 'g', 'g');
		// The person's own file is on screen now.
		await page.getByRole('tab', { name: 'plan.tjp' }).click();
		await page
			.locator('.cm-line')
			.filter({ hasText: /^\s*task / })
			.first()
			.click();
		await expect(page.locator('[role="treegrid"] [aria-selected="true"]')).toHaveCount(1);
		await expect(panel(page)).toHaveCount(0);
	});

	test('a cell of the Workload shares the panel with Health, and leads to the person', async ({
		page,
	}) => {
		await open(page, 'sample=ui-people&mode=visual&view=workload&hooks=workload');
		await expect(page.getByTestId('heat-cell').first()).toBeAttached({ timeout: READY_TIMEOUT_MS });
		const at = await pointOf(page, 'ben', 2);
		await page.mouse.click(at.x, at.y);
		const details = panel(page).getByTestId('cell-details');
		await expect(details.getByRole('heading', { level: 2 })).toContainText('Ben');
		await panel(page).getByTestId('tab-health').click();
		await expect(details).toBeHidden();
		// Another cell takes the panel back.
		const next = await pointOf(page, 'ana', 0);
		await page.mouse.click(next.x, next.y);
		await expect(details.getByRole('heading', { level: 2 })).toContainText('Ana');
		await closeCell(page);
		await expect(panel(page)).toHaveCount(0);
		await page.mouse.click(next.x, next.y);
		await details.getByTestId('cell-person').click();
		await expect(view(page, 'People')).toBeChecked();
		await expect(panel(page)).toContainText(/\bana\b/);
		await expect(details).toHaveCount(0);
		// The name beside the cells leads there too.
		await view(page, 'Workload').click();
		await page.getByTestId('heat-names').getByRole('button', { name: 'Ben' }).click();
		await expect(view(page, 'People')).toBeChecked();
		await expect(panel(page)).toContainText(/\bben\b/);
	});

	test('an open cell stays out of the way: Settings and Health keep the panel, the outline takes it', async ({
		page,
	}) => {
		await open(page, 'sample=ui-people&mode=visual&view=workload&hooks=workload');
		await expect(page.getByTestId('heat-cell').first()).toBeAttached({ timeout: READY_TIMEOUT_MS });
		const at = await pointOf(page, 'ben', 2);
		const details = panel(page).getByTestId('cell-details');
		await page.mouse.click(at.x, at.y);
		await expect(details).toBeVisible();
		// Closed with its cross, the focus is in the cells again, not lost.
		await panel(page).getByRole('button', { name: 'Hide details' }).click();
		await expect(panel(page)).toHaveCount(0);
		await expect
			.poll(() =>
				page.evaluate(() => !!document.activeElement?.closest('[data-testid="heat-grid"]')),
			)
			.toBe(true);
		// A new model (another zoom) does not bring the cell back over Health.
		await page.mouse.click(at.x, at.y);
		await panel(page).getByTestId('tab-health').click();
		await expect(details).toBeHidden();
		await page.getByRole('radio', { name: 'Month' }).click();
		await expect(page.getByRole('radio', { name: 'Month' })).toBeChecked();
		await expect(panel(page).getByTestId('tab-health')).toHaveAttribute('aria-selected', 'true');
		await expect(details).toBeHidden();
		await panel(page).getByRole('tab', { name: 'Details' }).click();
		await expect(details).toBeVisible();
		// What is chosen in the outline after it is what the panel shows.
		await page.getByRole('button', { name: 'Outline' }).click();
		await page
			.getByRole('treeitem', { name: /Survey/ })
			.first()
			.click();
		await expect(details).toHaveCount(0);
	});

	test('N waits while a link is made, and leaving the Gantt ends the link', async ({ page }) => {
		await open(page);
		await taskRow(page, 2).focus();
		await keys(page, 'l');
		const banner = page.getByTestId('link-banner');
		await expect(banner).toBeVisible();
		const rows = await page.locator('[role="treegrid"]').getAttribute('aria-rowcount');
		await keys(page, 'n');
		await expect(banner).toBeVisible();
		await expect(page.locator('[role="treegrid"]')).toHaveAttribute('aria-rowcount', rows ?? '');
		await keys(page, 'g', 'w', 'g', 'g');
		await expect(view(page, 'Gantt')).toBeChecked();
		await expect(banner).toHaveCount(0);
	});

	test('on a tablet the shortcuts move the focus into Health, and D closes the sheet from inside', async ({
		page,
	}) => {
		await page.setViewportSize({ width: 768, height: 1024 });
		await open(page);
		await taskRow(page, 2).focus();
		await keys(page, 'g', 'h');
		const health = page.getByRole('dialog', { name: 'Plan health' });
		await expect(health.getByRole('button').first()).toBeFocused();
		await keys(page, 'd');
		await expect(health).toBeHidden();
	});

	test('N adds what the view adds', async ({ page }) => {
		await open(page);
		await keys(page, 'n');
		// Nothing is selected: a task at the end, its name ready to be typed.
		await expect(panel(page).getByLabel('Name', { exact: true })).toBeFocused();
		await keys(page, 'Escape');
		await keys(page, 'g', 'p');
		await expect(page.getByTestId('add-person-row')).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await keys(page, 'n');
		await expect(page.locator('[data-testid="add-form"] input:focus')).toHaveCount(1);
		await keys(page, 'Escape', 'g', 'c');
		await expect(page.getByTestId('cal-mode-paint')).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await keys(page, 'n');
		await expect(page.getByTestId('cal-mode-paint')).toBeChecked();
		// A radio takes no letters: the shortcuts go on from it.
		await keys(page, 'g', 'g');
		await expect(view(page, 'Gantt')).toBeChecked();
	});

	test('none fires while typing, and the letters can be turned off', async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await open(page);
		await taskRow(page, 2).locator('[data-col="name"]').click();
		const name = panel(page).getByLabel('Name', { exact: true });
		await name.fill('');
		await name.pressSequentially('gwn/?d');
		await expect(name).toHaveValue('gwn/?d');
		await expect(view(page, 'Gantt')).toBeChecked();
		await expect(page.getByTestId('shortcuts')).toHaveCount(0);
		await keys(page, 'Escape');

		await view(page, 'Gantt').focus();
		await keys(page, '?');
		const list = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
		await expect(list).toBeVisible();
		await expect(page.getByTestId('add-task')).toHaveAttribute('title', /\(N\)$/);
		await list.getByTestId('letter-keys').uncheck();
		await keys(page, 'Escape');
		await expect(list).toBeHidden();
		await keys(page, 'g', 'w');
		await expect(view(page, 'Gantt')).toBeChecked();
		await expect(page.getByTestId('add-task')).not.toHaveAttribute('title', /\(N\)$/);
		await page.reload();
		await expect(page.getByTestId('add-task')).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await expect(page.getByTestId('add-task')).not.toHaveAttribute('title', /\(N\)$/);
	});

	for (const scheme of ['light', 'dark'] as const) {
		test(`nothing in the bars is cut at any width, and axe finds nothing (${scheme})`, async ({
			page,
		}) => {
			await page.emulateMedia({ colorScheme: scheme });
			await page.setViewportSize({ width: 1440, height: 900 });
			await open(page);
			for (const width of [1920, 1440, 1280, 1024]) {
				await page.setViewportSize({ width, height: 900 });
				await pictureReady(page);
				const cut = await page.locator('header, nav[data-testid="side-bar"]').evaluateAll((bars) =>
					bars.flatMap((bar) =>
						[bar, ...bar.querySelectorAll('*')]
							.filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 1)
							.filter((e) => getComputedStyle(e).overflowX !== 'visible')
							.map((e) => `${e.tagName}.${e.className}: ${e.textContent?.trim().slice(0, 30)}`),
					),
				);
				expect(cut, `${width} px`).toEqual([]);
				if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `desk-${width}-${scheme}.png`) });
			}
			await page.setViewportSize({ width: 1440, height: 900 });
			await taskRow(page, 2).locator('[data-col="name"]').click();
			await expect(panel(page)).toBeVisible();
			await keys(page, '?');
			await expect(page.getByTestId('shortcuts')).toBeVisible();
			for (const state of ['the shortcuts', 'a task selected', 'the status card']) {
				if (state === 'a task selected') await keys(page, 'Escape');
				if (state === 'the status card') await page.getByTestId('status-button').click();
				await animationsDone(page, 3);
				const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
				const found = r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' '))}`);
				expect.soft(found, state).toEqual([]);
				if (SHOTS)
					await page.screenshot({
						path: path.join(SHOTS, `desk-${state.replaceAll(' ', '-')}-${scheme}.png`),
					});
			}
		});
	}
});

test('a phone has neither the bar nor the letters', async ({ page }, info) => {
	test.setTimeout(READY_TIMEOUT_MS * 2);
	test.skip(!isTouch(info), 'a phone');
	await open(page);
	await expect(page.getByTestId('side-bar')).toHaveCount(0);
	await page.locator('body').press('?');
	await page.locator('body').press('n');
	await animationsDone(page, 3);
	await expect(page.getByTestId('shortcuts')).toHaveCount(0);
	await expect(page.getByRole('menu')).toHaveCount(0);
});
