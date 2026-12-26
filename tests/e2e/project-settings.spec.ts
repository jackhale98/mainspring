// SPDX-License-Identifier: GPL-2.0-or-later
// The project settings (phase-4.md 47) on the desktop, the Pixel 7 and the iPhone 14: Settings in
// the side panel, with this browser's, or a sheet of short rows with every setting offered; the project's dates with the
// browser's picker, and its end as a date or as a length. With DETAIL_SHOTS=<folder> it writes the
// pictures.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { costsViewStrings as costs } from '../../src/lib/strings-costs-view';
import { PROJECT_MAIN, PROJECT_OTHER } from '../../src/lib/inspector/project-rows';
import { strings } from '../../src/lib/strings';
import { projectSheetStrings as P } from '../../src/lib/strings-project-sheet';
import { detailStrings as D } from '../../src/lib/strings-details';
import { settingsStrings as S } from '../../src/lib/strings-settings';
import { openPlanSettings, openSettings } from './lib/details-rig';
import { openRows } from './lib/settings-rig';
import { READY_TIMEOUT_MS, openPlan, phone, show, text } from './lib/new-file-rig';

async function settings(page: Page, info: TestInfo): Promise<Locator> {
	await openPlan(page, 'ui-multifile');
	await show(page, info, 'gantt');
	const box = await openPlanSettings(page);
	if (phone(info)) await expect(box.getByLabel(P.name, { exact: true })).toBeVisible();
	await box.evaluate((d) =>
		Promise.all(d.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => null))),
	);
	return box;
}
async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['DETAIL_SHOTS'];
	if (dir) await page.screenshot({ path: `${dir}/project-${name}-${info.project.name}.png` });
}
async function axe(page: Page): Promise<void> {
	const r = await new AxeBuilder({ page })
		.include('[data-testid="inspector"], dialog[open]')
		.disableRules(['landmark-no-duplicate-banner'])
		.analyze();
	expect(r.violations.map((v) => v.id)).toEqual([]);
}

test.describe('the project settings', () => {
	test.setTimeout(READY_TIMEOUT_MS * 2);

	test('has every setting, in rows, in the side panel and in a phone’s sheet', async ({
		page,
	}, info) => {
		const box = await settings(page, info);
		await shot(page, info, 'settings');
		if (!phone(info)) {
			// Settings is one panel in two parts (ADR-0025 #5): every setting has its row, with its value.
			const names = (part: string) =>
				box
					.getByRole('region', { name: part })
					.getByRole('heading', { level: 4 })
					.allTextContents();
			const rows = (
				['dates', 'now', 'baseline', 'scenarios', 'hours', 'timezone', 'format', 'checks'] as const
			).map((k): string => S.row[k]);
			// Costs has its own row after Scenarios (ADR-0030; costs.spec.ts).
			rows.splice(rows.indexOf(S.row.scenarios) + 1, 0, costs.title);
			expect(await names(S.plan)).toEqual(rows);
			const browser = await names(S.browser);
			for (const k of [
				'theme',
				'editor',
				'move',
				'github',
				'keys',
				'storage',
				'updates',
				'engine',
			] as const)
				expect(browser).toContain(S.row[k]);
			await expect(box.locator('[data-detail="theme"] .value')).toHaveText('System');
			await openSettings(box, ...PROJECT_MAIN, ...PROJECT_OTHER);
			for (const name of [P.start, P.end, P.now, P.timezone, 'Time format', 'Currency'])
				await expect(box.getByLabel(name, { exact: true })).toBeVisible();
			await expect(box.getByTestId('working-hours')).toBeVisible();
			await expect(box.getByRole('radio')).toHaveCount(3);
			for (const row of await box.locator('details[data-detail]:not([open]) > summary').all())
				await expect(row).toBeVisible();
			await openRows(page);
			await shot(page, info, 'open');
			// The panel around it is what would scroll sideways.
			const wide = await box.evaluate((e) => {
				const at = e.closest('.scroll') ?? e;
				return at.scrollWidth - at.clientWidth;
			});
			expect(wide).toBe(0);
			await axe(page);
			// The theme is chosen here too, and the plan checks are plan health's.
			await box.getByRole('radio', { name: 'Dark' }).check();
			await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
			await expect(box.getByTestId('health-settings')).toBeVisible();
			return;
		}
		for (const key of PROJECT_MAIN)
			await expect(box.locator(`[data-detail="${key}"]`)).toBeAttached();
		await box.getByRole('button', { name: D.add }).click();
		for (const key of PROJECT_OTHER)
			await expect(box.locator(`[data-detail="${key}"], [data-offer="${key}"]`), key).toHaveCount(
				1,
			);
		await box.getByRole('button', { name: D.addLess }).click();
		await openSettings(box, 'dates', 'move');
		await shot(page, info, 'open');
		await openSettings(box, ...PROJECT_MAIN, ...PROJECT_OTHER);
		await axe(page);
		expect(await box.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
	});

	test('the panel: open rows are remembered, and Health or a selected task takes its place', async ({
		page,
	}, info) => {
		test.skip(phone(info), 'the side panel');
		const box = await settings(page, info);
		const button = page.getByTestId('settings-button');
		await openSettings(box, 'timezone');
		await button.click();
		await expect(box).toBeHidden();
		await button.click();
		await expect(box.locator('[data-detail="timezone"]')).toHaveAttribute('open', '');
		await expect(box.locator('[data-detail="now"]')).not.toHaveAttribute('open', '');

		await page.getByTestId('health-button').click();
		await expect(page.getByTestId('health-panel')).toBeVisible();
		await expect(box).toBeHidden();
		await expect(button).toHaveAttribute('aria-expanded', 'false');
		await button.click();
		await expect(box).toBeVisible();
		await expect(page.getByTestId('health-panel')).toHaveCount(0);

		await page.locator('[role="treegrid"] [data-col="name"]').nth(2).click();
		await expect(box).toBeHidden();
		const details = page.getByTestId('inspector');
		await expect(details.getByRole('tab', { name: 'Details' })).toBeVisible();
		// Closed again, Settings gives the panel back to the details it covered.
		await button.click();
		await expect(box).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(box).toBeHidden();
		await expect(details.getByRole('tab', { name: 'Details' })).toBeVisible();
	});

	test('the dates have the browser’s picker, and the end can be a length', async ({
		page,
	}, info) => {
		const box = await settings(page, info);
		await openSettings(box, 'dates');
		const start = box.getByLabel(P.start, { exact: true });
		const end = box.getByLabel(P.end, { exact: true });
		await expect(start).toHaveAttribute('type', 'date');
		// The project needs both dates: there is no cross on them.
		await expect(box.getByRole('button', { name: D.clearDate(P.start) })).toHaveCount(0);
		const day = await start.inputValue();
		if ((await end.getAttribute('type')) !== 'date')
			await box.getByRole('button', { name: P.useDate }).click();
		await end.fill('2027-06-30');
		await end.press('Enter');
		await expect.poll(() => text(page, 'plan.tjp')).toContain(`${day} - 2027-06-30`);
		await box.getByRole('button', { name: P.useLength }).click();
		await end.fill('+40w');
		await end.press('Enter');
		await expect.poll(() => text(page, 'plan.tjp')).toContain(`${day} +40w`);
		await expect(end).toHaveValue('+40w');
		// And back: a date typed in place of a length is written as a date.
		await box.getByRole('button', { name: P.useDate }).click();
		await end.fill('2027-01-29');
		await end.press('Enter');
		await expect.poll(() => text(page, 'plan.tjp')).toContain(`${day} - 2027-01-29`);
		await expect(end).toHaveAttribute('type', 'date');
		// The time zone, on a plan that has none: a setting to add on a phone.
		await openSettings(box, 'timezone');
		await box.getByLabel(P.timezone, { exact: true }).fill('America/New_York');
		await box.getByLabel(P.timezone, { exact: true }).press('Enter');
		await expect.poll(() => text(page, 'plan.tjp')).toContain('timezone "America/New_York"');
	});

	test('says so when its code does not load, and opens once it does', async ({
		page,
		browserName,
	}, info) => {
		test.skip(!phone(info), 'the panel of a desktop closes itself and can be pressed again');
		let refused = 0;
		await page.route(/\/ProjectSheet\.[^/]*\.js(\?|$)/, (route) =>
			refused++ === 0 ? route.fulfill({ status: 503, body: '' }) : route.continue(),
		);
		await openPlan(page, 'ui-multifile');
		await show(page, info, 'gantt');
		const button = page.getByRole('button', { name: strings.inspector.projectSettings });
		await button.tap();
		await expect(page.getByText(strings.keep.loadFailed)).toBeVisible();
		// WebKit keeps an answer of 503 for as long as the tab lives: there the message is all there is.
		if (browserName === 'webkit') return;
		await expect(page.getByTestId('project-settings').getByLabel(P.name)).toBeVisible({
			timeout: READY_TIMEOUT_MS,
		});
	});
});
