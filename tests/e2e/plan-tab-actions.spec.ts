// SPDX-License-Identifier: GPL-2.0-or-later
// The phone's Plan tab (phase-4.md sections 36 and 37, T32 and T33): each row says when the task
// runs, how big it is and how far along it is; the selected task has a bar to move it, take it a
// level in or out, delete it and open its details, each one undo step in the text.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { READY_TIMEOUT_MS, Rig, isTouch } from './lib/gantt-rig';
import { pictureReady } from './lib/settle';

test.setTimeout(READY_TIMEOUT_MS * 2);

const LEAF = 'task:design.research';

async function plan(page: Page, info: TestInfo) {
	test.skip(!isTouch(info), 'phones have the Plan tab');
	const rig = await Rig.open(page, info);
	await page.getByRole('tab', { name: 'Plan', exact: true }).tap();
	const panel = page.locator('#panel-plan');
	const item = (key: string) => panel.locator(`[role="treeitem"][data-key="${key}"]`);
	await expect(item('task:design')).toBeVisible();
	const keys = () =>
		panel.getByRole('treeitem').evaluateAll((els) => els.map((e) => e.getAttribute('data-key')));
	return { rig, panel, item, keys, bar: page.getByTestId('plan-actions') };
}

test('a row says when, how big and how far along; the same dates as the Gantt', async ({
	page,
}, info) => {
	const { rig, panel, item } = await plan(page, info);
	const words = item(LEAF).locator('.facts');
	await expect(words).toContainText(/\d/);
	await expect(words).toContainText('effort');
	// Every row is as high as the first: the list's window counts on it.
	const heights = await panel
		.getByRole('treeitem')
		.evaluateAll((els) => [...new Set(els.map((e) => (e as HTMLElement).offsetHeight))]);
	expect(heights).toHaveLength(1);
	const line = (await words.locator('.dates').textContent()) ?? '';
	await page.getByRole('tab', { name: 'Gantt', exact: true }).tap();
	const start = await rig.row(LEAF).innerText();
	expect(start).toContain(/^\w+ \d+/.exec(line)?.[0] ?? 'no date');
});

test('the actions open under the tapped task; move and delete are one undo step each', async ({
	page,
}, info) => {
	const { rig, item, keys, bar } = await plan(page, info);
	const before = await rig.text();
	const order = await keys();
	await expect(bar).toHaveCount(0);
	await item('task:design').tap();
	await expect(bar).toBeVisible();
	const row = await item('task:design').boundingBox();
	const at = await bar.boundingBox();
	expect(at!.y).toBeGreaterThan(row!.y);
	expect(at!.y + at!.height).toBeLessThanOrEqual(row!.y + row!.height + 1);
	const undo = page.getByRole('button', { name: /^Undo/ }).first();

	const down = bar.getByRole('button', { name: 'Move down', exact: true });
	const up = bar.getByRole('button', { name: 'Move up', exact: true });
	const step = (await down.getAttribute('aria-disabled')) === 'true' ? up : down;
	await step.tap();
	await expect.poll(keys).not.toEqual(order);
	await expect(item('task:design')).toHaveAttribute('aria-selected', 'true');
	await undo.tap();
	await expect.poll(() => rig.text()).toBe(before);

	await bar.getByRole('button', { name: 'Delete', exact: true }).tap();
	await expect(item('task:design')).toHaveCount(0);
	await expect(bar).toHaveCount(0);
	await undo.tap();
	await expect.poll(() => rig.text()).toBe(before);
	await expect(item('task:design')).toBeVisible();
});

test('another tap on the task closes them again, and the sheet with them', async ({
	page,
}, info) => {
	const { rig, item, bar } = await plan(page, info);
	const before = await rig.text();
	const row = item('task:design');
	const height = (await row.boundingBox())!.height;
	const words = row.locator('.words');
	await words.tap();
	await expect(bar).toBeVisible();
	await expect(row).toHaveAttribute('aria-selected', 'true');
	await words.tap();
	await expect(bar).toHaveCount(0);
	await expect(row).toHaveAttribute('aria-selected', 'false');
	await expect.poll(async () => (await row.boundingBox())!.height).toBe(height);
	// It looks like the others again: no shade is left where the finger was.
	const shade = (key: string) => item(key).evaluate((e) => getComputedStyle(e).backgroundColor);
	await expect.poll(() => shade('task:design')).toBe(await shade(LEAF));
	// It stays closed in the other tabs and back, and opens again.
	await page.getByRole('tab', { name: 'Gantt', exact: true }).tap();
	await page.getByRole('tab', { name: 'Plan', exact: true }).tap();
	await expect(row).toHaveAttribute('aria-selected', 'false');
	await expect(bar).toHaveCount(0);
	await words.tap();
	await expect(bar).toBeVisible();
	// A tap on another task moves them there.
	await item(LEAF).locator('.words').tap();
	await expect(item(LEAF)).toHaveAttribute('aria-selected', 'true');
	await expect(bar).toHaveCount(1);
	await words.tap();

	const sheet = page.getByRole('dialog', { name: 'Task details' });
	await bar.getByRole('button', { name: 'Details', exact: true }).tap();
	await expect(sheet).toBeVisible();
	await words.tap();
	await expect(sheet).toBeHidden();
	await expect(bar).toHaveCount(0);

	// The name of a new task being typed there is not lost to a tap.
	await words.tap();
	await page.locator('#panel-plan').getByTestId('add-task').tap();
	await page.getByRole('menuitem', { name: 'Add task after', exact: true }).tap();
	const name = page.locator('#panel-plan').getByRole('textbox');
	await name.fill('Half a na');
	await words.tap();
	await expect(name).toHaveValue('Half a na');
	expect(await rig.text()).toBe(before);
});

test('the buttons stay under the finger while the task moves, in a long plan', async ({
	page,
}, info) => {
	test.skip(!isTouch(info), 'phones have the Plan tab');
	await Rig.open(page, info, undefined, 'visual', 'gantt-500');
	await page.getByRole('tab', { name: 'Plan', exact: true }).tap();
	const tree = page.getByRole('tree', { name: 'Tasks' });
	const scroller = tree.locator('xpath=..');
	await scroller.evaluate((el) => (el.scrollTop = 1800));
	const bar = page.getByTestId('plan-actions');
	const down = bar.getByRole('button', { name: 'Move down', exact: true });
	// A row in view whose task can go down: the first of a few.
	for (let i = 2; i < 7; i++) {
		const box = (await scroller.boundingBox())!;
		await page.touchscreen.tap(box.x + 120, box.y + i * 62);
		await expect(bar).toBeVisible();
		if ((await down.getAttribute('aria-disabled')) !== 'true') break;
	}
	await expect(down).toHaveAttribute('aria-disabled', 'false');
	const key = await tree.locator('[aria-selected="true"]').getAttribute('data-key');
	const order = () =>
		tree
			.getByRole('treeitem')
			.evaluateAll((els, k) => els.map((e) => e.getAttribute('data-key')).indexOf(k), key);
	const top = async () => Math.round((await down.boundingBox())!.y);
	const at = await top();
	const was = await tree.locator('[aria-selected="true"]').evaluate((e) => {
		const next = e.nextElementSibling;
		return next?.getAttribute('data-key') ?? null;
	});
	expect(await order()).toBeGreaterThanOrEqual(0);
	await down.tap();
	await expect
		.poll(() =>
			tree
				.locator('[aria-selected="true"]')
				.evaluate((e) => e.nextElementSibling?.getAttribute('data-key') ?? null),
		)
		.not.toBe(was);
	await expect.poll(async () => Math.abs((await top()) - at)).toBeLessThanOrEqual(2);
});

test('a move with nowhere to go changes nothing and says it is off', async ({ page }, info) => {
	const { rig, panel, bar } = await plan(page, info);
	const before = await rig.text();
	await panel.getByRole('treeitem').first().tap();
	const up = bar.getByRole('button', { name: 'Move up', exact: true });
	await expect(up).toHaveAttribute('aria-disabled', 'true');
	await up.tap({ force: true });
	expect(await rig.text()).toBe(before);
});

test('Details open over the Plan tab with the row clear of the sheet, and close back to it', async ({
	page,
}, info) => {
	const { panel, bar } = await plan(page, info);
	const last = panel.getByRole('treeitem').last();
	await last.tap();
	await bar.getByRole('button', { name: 'Details', exact: true }).tap();
	const sheet = page.getByRole('dialog', { name: 'Task details' });
	await expect(sheet).toBeVisible();
	await expect(page.getByRole('tab', { name: 'Plan', exact: true })).toHaveAttribute(
		'aria-selected',
		'true',
	);
	await expect(sheet.getByLabel('Name', { exact: true })).toBeVisible();
	await expect
		.poll(async () => {
			const r = await last.boundingBox();
			const s = await sheet.boundingBox();
			return r !== null && s !== null && r.y + r.height <= s.y;
		})
		.toBe(true);
	await sheet.getByRole('button', { name: 'Close', exact: true }).tap();
	await expect(sheet).toBeHidden();
	await expect(bar).toBeVisible();
	// Another tab forgets it: the sheet does not come back by itself.
	await page.getByRole('tab', { name: 'Text', exact: true }).tap();
	await page.getByRole('tab', { name: 'Plan', exact: true }).tap();
	await expect(sheet).toBeHidden();
});

test('the bar has whole tap targets that do not touch, and passes axe', async ({ page }, info) => {
	const { item, bar } = await plan(page, info);
	await item('task:design').tap();
	await expect(bar).toBeVisible();
	const boxes = await bar.getByRole('button').evaluateAll((els) =>
		els.map((e) => {
			const r = e.getBoundingClientRect();
			return { left: r.left, right: r.right, height: r.height, width: r.width };
		}),
	);
	expect(boxes).toHaveLength(6);
	for (const b of boxes) {
		expect(b.height).toBeGreaterThanOrEqual(44);
		expect(b.width).toBeGreaterThanOrEqual(40);
	}
	// The outlined ones, Details and Delete, stand clear of the frame between them.
	expect(boxes[1]!.left - boxes[0]!.right).toBeGreaterThanOrEqual(8);
	expect(boxes[5]!.left - boxes[4]!.right).toBeGreaterThanOrEqual(8);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	for (const colorScheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme });
		// The rows fade to the other theme's colours: contrast is measured after that.
		await pictureReady(page);
		// heading-order: the panel's own h3, as in gantt-add-task.spec.ts.
		const axe = await new AxeBuilder({ page })
			.include('#panel-plan')
			.disableRules(['heading-order'])
			.analyze();
		expect(axe.violations).toEqual([]);
	}
});
