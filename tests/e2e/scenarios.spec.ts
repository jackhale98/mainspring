// SPDX-License-Identifier: GPL-2.0-or-later
// The baseline and the scenario on screen (phase-5.md release 5, T16), on the desktop, the Pixel 7 and
// the iPhone 14: a plan with one scenario has no switcher; "Set baseline" is one edit and one Undo; a
// size changed while Actual is shown is Actual's, with every date of the baseline as it was; the list of
// what moved has every task whose dates differ, and no other; the choice is kept over a reload. With
// DETAIL_SHOTS=<folder> it writes the pictures.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { compareScenarios } from '../../src/lib/schedule/scenarios';
import { scenariosStrings as S } from '../../src/lib/strings-scenarios';
import { openPlanSettings, openSettings } from './lib/details-rig';
import { resultOf } from './lib/export-rig';
import { READY_TIMEOUT_MS, Rig } from './lib/gantt-rig';

const chip = (page: Page): Locator => page.getByTestId('scenario-chip');
const card = (page: Page): Locator => page.getByTestId('scenario-card');
const list = (page: Page): Locator => page.getByTestId('moved-list');

async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['DETAIL_SHOTS'];
	if (dir) await page.screenshot({ path: `${dir}/scenario-${name}-${info.project.name}.png` });
}
async function axe(page: Page, at: string): Promise<void> {
	const r = await new AxeBuilder({ page }).include(at).analyze();
	expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}
/** Every task's dates in a scenario, as the engine gave them. */
const datesOf = async (page: Page, scenario: string): Promise<unknown[]> =>
	(await resultOf(page)).tasks.map((t) => [
		t.id,
		t.scenarios[scenario]?.start,
		t.scenarios[scenario]?.end,
	]);

async function setBaseline(page: Page, info: TestInfo): Promise<void> {
	const settings = await openPlanSettings(page);
	const row = settings.locator('[data-detail="baseline"]');
	await row.locator('summary').click();
	await shot(page, info, 'set');
	await axe(page, '[data-testid="baseline"]');
	await row.getByTestId('set-baseline').click();
	await expect(chip(page).locator('.name')).toHaveText(S.actual, { timeout: READY_TIMEOUT_MS });
}

test.describe('the baseline', () => {
	test.setTimeout(READY_TIMEOUT_MS * 2);

	test('keeps its dates while Actual changes', async ({ page }, info) => {
		const rig = await Rig.open(page, info, 'week', 'visual', 'ui-people');
		await expect(chip(page)).toHaveCount(0);
		const before = await rig.text();
		const planned = await datesOf(page, 'plan');

		await setBaseline(page, info);
		if (!rig.touch) await page.keyboard.press('Escape');
		const tracking = await rig.text();
		expect(tracking).toMatch(/scenario plan "Baseline" \{\s+scenario actual "Actual"/);
		expect(await datesOf(page, 'actual')).toEqual(planned);

		// A size: Actual's own, beside the plan's.
		await rig.openDetails('discover.survey');
		const details = page
			.locator('[data-testid="inspector"], dialog[open]')
			.filter({ has: page.locator('[data-beside], [data-detail]') });
		await openSettings(details, 'size');
		await expect(details.getByText('Inherited from Baseline').first()).toBeAttached();
		const n = await rig.revision();
		const value = details.getByRole('textbox', { name: /effort|value/i }).first();
		await value.fill('9d');
		await value.press('Enter');
		await rig.rescheduled(n);
		const survey = /task survey "Survey" \{[^}]*\}/.exec(await rig.text())?.[0] ?? '';
		expect(survey).toContain('\n    effort 4d\n');
		expect(survey).toContain('\n    actual:effort 9d\n');
		expect(await datesOf(page, 'plan')).toEqual(planned);
		await page.keyboard.press('Escape');

		// What moved: every task whose dates differ, and no other.
		await chip(page).click();
		await expect(card(page).getByRole('radio')).toHaveCount(2);
		await axe(page, '[data-testid="scenario-card"]');
		await shot(page, info, 'card');
		await page.getByTestId('scenario-moved').click();
		const moved = compareScenarios(await resultOf(page), 'plan', 'actual').map((d) => d.task);
		expect(moved.length).toBeGreaterThan(3);
		const rows = list(page).locator('li[data-task]');
		await expect(rows).toHaveCount(moved.length);
		expect(await rows.evaluateAll((l) => l.map((x) => (x as HTMLElement).dataset['task']))).toEqual(
			moved,
		);
		const first = list(page).locator('[data-task="discover.survey"]');
		await first.locator('.row').click();
		await expect(first.locator('dl')).toContainText('→');
		await axe(page, '[data-testid="moved-list"]');
		await shot(page, info, 'moved');
		await page.keyboard.press('Escape');
		await expect(list(page)).toBeHidden();
		await shot(page, info, 'chart');

		// The plan itself is as it was, and the choice of what to show is kept.
		await chip(page).click();
		await card(page).getByRole('radio').first().check();
		await expect(chip(page).locator('.name')).not.toHaveText(S.actual);
		await page.keyboard.press('Escape');
		await rig.undoNewest();
		await expect.poll(() => rig.text()).toBe(tracking);
		await page.getByTestId('undo').click();
		await expect.poll(() => rig.text()).toBe(before);
		// It goes with the next schedule.
		await expect(chip(page)).toHaveCount(0, { timeout: READY_TIMEOUT_MS });
	});

	test('a deleted task goes from the baseline too and says so, and the choice survives a reload', async ({
		page,
	}, info) => {
		const rig = await Rig.open(page, info, 'week', 'visual', 'ui-people');
		await setBaseline(page, info);
		// Stored as the sample's copy: the address no longer names the sample.
		await expect(page).not.toHaveURL(/sample=/);
		await page.reload();
		await expect(chip(page).locator('.name')).toHaveText(S.actual, { timeout: READY_TIMEOUT_MS });
		const n = await rig.revision();
		const row = rig.row('task:discover.survey');
		if (rig.touch) {
			await row.locator('.label').tap();
			await expect(row).toHaveAttribute('aria-selected', 'true');
			await page.getByTestId('row-menu').tap();
			await page.getByRole('menuitem', { name: 'Delete' }).tap();
		} else {
			await row.focus();
			await page.keyboard.press('Delete');
		}
		await rig.rescheduled(n);
		await expect(rig.edited.last()).toContainText('also in baseline');
	});
});
