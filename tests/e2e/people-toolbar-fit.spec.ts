// SPDX-License-Identifier: GPL-2.0-or-later
// Every control of the People and the Workload views' row of tools is inside the row (phase-5.md 4d, T27): in
// Visual and Split, with nothing selected, with a period selected and the details in the panel, and with
// the notice that an older schedule is shown, which is cut before any control is. A phone has its own row.
import { expect, test, type Page } from '@playwright/test';
import { READY_TIMEOUT_MS } from './lib/gantt-rig';
import { settledValue } from './lib/settle';

test.skip(({ isMobile }) => isMobile, 'a phone has its own row (gantt-toolbar-fit, workload.spec)');
test.setTimeout(READY_TIMEOUT_MS * 3);

/** What is cut off in the row, in the page. */
function cut(): string[] {
	const chips = document.querySelector('[data-toolbar="workload"]');
	const row = chips?.parentElement;
	if (!row) return ['no row of tools'];
	const box = row.getBoundingClientRect();
	const out: string[] = [];
	for (const el of row.querySelectorAll('button, select')) {
		const r = el.getBoundingClientRect();
		if (r.width === 0 || el.closest('[popover]')) continue;
		const name = el.getAttribute('aria-label') ?? el.textContent?.trim();
		if (r.right > box.right + 1 || r.left < box.left - 1)
			out.push(
				`${name}: ${r.left.toFixed(0)}-${r.right.toFixed(0)} in ${box.left.toFixed(0)}-${box.right.toFixed(0)}`,
			);
	}
	if (out.length === 0 && row.scrollWidth > row.clientWidth + 1) out.push('the row scrolls');
	return out;
}
async function fits(page: Page, what: string): Promise<void> {
	expect(await settledValue(page, cut, 4), what).toEqual([]);
}

for (const [view, heat] of [
	['resources', false],
	['workload', true],
] as const) {
	test(`the ${view} view's tools are all in the row`, async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto('/app?sample=ui-people&mode=split');
		await expect(page.getByRole('group', { name: 'Plan status' })).toContainText('Scheduled', {
			timeout: READY_TIMEOUT_MS,
		});
		await page.locator(`[data-choice="${view}"]`).click();
		await expect(page.locator('[data-toolbar="workload"]')).toBeVisible({ timeout: 30_000 });
		const mode = (name: string) => page.getByRole('button', { name, exact: true }).click();
		const every = async (state: string): Promise<void> => {
			for (const m of ['Split', 'Visual']) {
				await page.setViewportSize({ width: 1440, height: 900 });
				await mode(m);
				for (const width of [1920, 1440, 1280, 1024, 768, 600]) {
					await page.setViewportSize({ width, height: 900 });
					await fits(page, `${state}, ${m}, ${width} px`);
				}
			}
			await page.setViewportSize({ width: 1440, height: 900 });
		};
		await every('nothing selected');

		// A period of a person: its line in the row, and the person in the panel.
		await mode('Visual');
		if (heat) await page.locator('[role="gridcell"]').first().focus();
		else await page.locator('[data-testid="resource-row"]').nth(1).click();
		await page.keyboard.press('Enter');
		await every('a person or a period selected');

		await mode('Split');
		await page.locator('.cm-content').click();
		await page.keyboard.press('ControlOrMeta+End');
		await page.keyboard.type('\ntask broken {');
		const stale = page.getByText('last good schedule', { exact: false });
		await expect(stale.first()).toBeAttached({ timeout: READY_TIMEOUT_MS });
		await every('an older schedule');
	});
}
