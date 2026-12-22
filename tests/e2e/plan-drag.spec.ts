// SPDX-License-Identifier: GPL-2.0-or-later
// Dragging a task on the phone's Plan tab (phase-4.md 42): the grip of the selected row, a long-press, the
// line where it would go, one text patch and one undo step. With DETAIL_SHOTS=<folder> it writes the
// picture of a row held over its new place.
import { expect, test } from '@playwright/test';
import { READY_TIMEOUT_MS, Rig, isTouch } from './lib/gantt-rig';

test('a task is dragged by its grip to a new place, past its own open actions', async ({
	page,
}, info) => {
	test.skip(!isTouch(info), 'phones have the Plan tab');
	test.setTimeout(READY_TIMEOUT_MS * 2);
	const rig = await Rig.open(page, info);
	await page.getByRole('tab', { name: 'Plan', exact: true }).tap();
	const panel = page.locator('#panel-plan');
	const item = (key: string) => panel.locator(`[role="treeitem"][data-key="${key}"]`);
	const keys = () =>
		panel.getByRole('treeitem').evaluateAll((els) => els.map((e) => e.getAttribute('data-key')));
	await item('task:design.research').tap();
	await expect(panel.getByTestId('plan-actions')).toBeVisible();
	// The grip leaves the words whole, how far along it is included.
	const facts = item('task:design.research').locator('.facts');
	expect(await facts.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
	const before = await rig.text();
	const order = await keys();
	const from = order.indexOf('task:design.research');
	const next = order[from + 1] as string;
	expect(next).toMatch(/^task:design\./);

	const grip = await panel.getByTestId('plan-grip').boundingBox();
	const under = await item(next).boundingBox();
	if (!grip || !under) throw new Error('no grip or row');
	expect(grip.width).toBeGreaterThanOrEqual(44);
	const at = { x: grip.x + grip.width / 2, y: grip.y + 20 };
	// Just above the lower edge of the row after it: the place after that row.
	await rig.drag(
		at,
		{ x: at.x, y: under.y + under.height - 4 },
		{
			hold: rig.hold,
			pause: async () => {
				const line = await panel.getByTestId('row-drop-line').boundingBox();
				expect(Math.abs((line?.y ?? 0) - (under.y + under.height))).toBeLessThan(4);
				const dir = process.env['DETAIL_SHOTS'];
				if (dir) await page.screenshot({ path: `${dir}/plan-drag-${info.project.name}.png` });
			},
		},
	);
	await expect
		.poll(async () => (await keys()).slice(from, from + 2))
		.toEqual([next, 'task:design.research']);
	await expect(item('task:design.research')).toHaveAttribute('aria-selected', 'true');
	await page.getByRole('button', { name: /^Undo/ }).first().tap();
	await expect.poll(() => rig.text()).toBe(before);

	// A swipe that begins on the grip scrolls or does nothing; it never moves the task.
	await rig.drag(at, { x: at.x, y: at.y + 60 }, { steps: 4 });
	expect(await rig.text()).toBe(before);
	expect(await keys()).toEqual(order);
});
