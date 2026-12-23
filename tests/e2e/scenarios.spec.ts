// SPDX-License-Identifier: GPL-2.0-or-later
// Baselines and what-if scenarios (phase-5.md release 5b, ADR-0026), on the desktop, the Pixel 7 and the
// iPhone 14: a plan with neither has no switcher; a baseline has a name, keeps its dates and starts no
// run of the scheduler, and its ids follow a task; the list of what moved has every task whose dates differ,
// and no other; a size changed in a new scenario is that scenario's; the choices are kept over a reload.
// With DETAIL_SHOTS=<folder> it writes the pictures.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { compareScenarios } from '../../src/lib/schedule/compare';
import { chipStrings } from '../../src/lib/strings';
import { scenariosStrings as S } from '../../src/lib/strings-scenarios';
import { closePlanSettings, openPlanSettings, openSettings } from './lib/details-rig';
import { resultOf } from './lib/export-rig';
import { READY_TIMEOUT_MS, Rig } from './lib/gantt-rig';
import { kept } from './lib/stored';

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

/** Opens a row of the plan's settings: its baselines or its scenarios. */
async function manage(page: Page, what: 'baseline' | 'scenarios'): Promise<Locator> {
	const row = (await openPlanSettings(page)).locator(`[data-detail="${what}"]`);
	if ((await row.getAttribute('open')) === null) await row.locator('summary').click();
	return row;
}
async function setBaseline(page: Page, name: string): Promise<void> {
	const row = await manage(page, 'baseline');
	await row.getByRole('textbox', { name: S.newOne.baseline }).fill(name);
	await row.getByTestId('set-baseline').click();
	await expect(row.locator('li').filter({ hasText: name })).toBeVisible();
	await closePlanSettings(page);
}
/** Gives a task another size in its details. */
async function resize(page: Page, rig: Rig, task: string, effort: string): Promise<void> {
	await rig.openDetails(task);
	const details = page
		.locator('[data-testid="inspector"], dialog[open]')
		.filter({ has: page.locator('[data-beside], [data-detail]') });
	await openSettings(details, 'size');
	const n = await rig.revision();
	const value = details.getByRole('textbox', { name: /effort|value/i }).first();
	await value.fill(effort);
	await value.press('Enter');
	await rig.rescheduled(n);
	await page.keyboard.press('Escape');
}
const baselineFile = (page: Page): Promise<string> =>
	page.evaluate(() => {
		type Win = { __mainspringEdits?: { text(path: string): string | null } };
		return (window as unknown as Win).__mainspringEdits?.text('plan.baselines.tji') ?? '';
	});

test.describe('a baseline', () => {
	test.setTimeout(READY_TIMEOUT_MS * 2);

	test('has a name and keeps its dates while the plan changes', async ({ page }, info) => {
		const rig = await Rig.open(page, info, 'week', 'visual', 'ui-people');
		await expect(chip(page)).toHaveCount(0);
		const plan = await rig.text();
		const planned = (await resultOf(page)).tasks.map((t) => [t.id, t.scenarios['plan']?.end]);

		await setBaseline(page, 'Approved in March');
		const file = await baselineFile(page);
		expect(file).toContain('"Approved in March"');
		expect(await rig.text()).toBe(plan);
		await expect(chip(page).locator('.name')).toHaveText(chipStrings.versus('Approved in March'));

		await resize(page, rig, 'discover.survey', '9d');
		expect(await baselineFile(page)).toBe(file);
		const now = await resultOf(page);
		const moved = now.tasks.filter(
			(t) => t.scenarios['plan']?.end !== planned.find(([id]) => id === t.id)?.[1],
		);
		expect(moved.length).toBeGreaterThan(3);
		await shot(page, info, 'chart');

		await chip(page).click();
		await axe(page, '[data-testid="scenario-card"]');
		await shot(page, info, 'card');
		await page.getByTestId('scenario-moved').click();
		const rows = list(page).locator('li[data-task]');
		await expect(rows.first()).toBeVisible();
		const ids = await rows.evaluateAll((l) => l.map((x) => (x as HTMLElement).dataset['task']));
		expect(ids).toEqual(expect.arrayContaining(moved.map((t) => t.id)));
		const first = list(page).locator('[data-task="discover.survey"]');
		await expect(first.locator('.by')).toContainText('+');
		await first.locator('.row').click();
		await expect(first.locator('dl')).toContainText('→');
		await axe(page, '[data-testid="moved-list"]');
		await shot(page, info, 'moved');
		await page.keyboard.press('Escape');
		await expect(list(page)).toBeHidden();

		// A second one, a new name for the first, and the choice of what to compare with, over a reload.
		await setBaseline(page, 'After the survey');
		await expect(chip(page).locator('.name')).toHaveText(chipStrings.versus('After the survey'));
		const row = await manage(page, 'baseline');
		const line = row.locator('li').first();
		await line.locator('.row').click();
		await axe(page, '[data-testid="manage-baseline"]');
		await shot(page, info, 'manage');
		await line.locator('input').fill('Approved');
		await line.getByRole('button', { name: S.rename }).click();
		await expect(line.locator('.name')).toHaveText('Approved');
		await closePlanSettings(page);
		await chip(page).click();
		await page.getByTestId('compare-with').selectOption({ label: 'Approved' });
		await page.keyboard.press('Escape');
		await expect(chip(page).locator('.name')).toHaveText(chipStrings.versus('Approved'));
		await expect(page).not.toHaveURL(/sample=/);
		await kept(page, '"Approved"');
		await page.reload();
		await expect(chip(page).locator('.name')).toHaveText(chipStrings.versus('Approved'), {
			timeout: READY_TIMEOUT_MS,
		});
		expect(await baselineFile(page)).toContain('"After the survey"');
	});

	test('lists a deleted task as removed', async ({ page }, info) => {
		const rig = await Rig.open(page, info, 'week', 'visual', 'ui-people');
		await setBaseline(page, 'First');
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
		await chip(page).click();
		await page.getByTestId('scenario-moved').click();
		await expect(list(page).locator('[data-task="discover.survey"] .by')).toHaveText(S.removed);
	});
});

test.describe('a what-if scenario', () => {
	test.setTimeout(READY_TIMEOUT_MS * 2);

	test('starts with the dates of the plan, has its own sizes, and goes again', async ({
		page,
	}, info) => {
		const rig = await Rig.open(page, info, 'week', 'visual', 'ui-people');
		const before = await rig.text();
		const planned = await datesOf(page, 'plan');
		let row = await manage(page, 'scenarios');
		await row.getByRole('textbox', { name: S.newOne.scenario }).fill('Two weeks late');
		await axe(page, '[data-testid="manage-scenario"]');
		await row.getByTestId('add-scenario').click();
		await expect(row.locator('li')).toHaveCount(2);
		await closePlanSettings(page);
		await expect(chip(page).locator('.name')).toHaveText('Two weeks late', {
			timeout: READY_TIMEOUT_MS,
		});
		expect(await rig.text()).toMatch(
			/scenario plan "Plan" \{\s+scenario two_weeks_late "Two weeks late"/,
		);
		expect(await datesOf(page, 'two_weeks_late')).toEqual(planned);

		await resize(page, rig, 'discover.survey', '9d');
		const survey = /task survey "Survey" \{[^}]*\}/.exec(await rig.text())?.[0] ?? '';
		expect(survey).toContain('\n    effort 4d\n');
		expect(survey).toContain('\n    two_weeks_late:effort 9d\n');
		expect(await datesOf(page, 'plan')).toEqual(planned);

		await chip(page).click();
		await expect(card(page).getByRole('radio')).toHaveCount(2);
		await axe(page, '[data-testid="scenario-card"]');
		await shot(page, info, 'scenarios');
		await page.getByTestId('scenario-moved').click();
		const moved = compareScenarios(await resultOf(page), 'plan', 'two_weeks_late');
		const rows = list(page).locator('li[data-task]');
		await expect(rows).toHaveCount(moved.length);
		expect(await rows.evaluateAll((l) => l.map((x) => (x as HTMLElement).dataset['task']))).toEqual(
			moved.map((d) => d.task),
		);
		await page.keyboard.press('Escape');
		await expect(list(page)).toBeHidden();

		// It goes with everything written for it; the plan keeps its own name.
		row = await manage(page, 'scenarios');
		await row.locator('li[data-item="two_weeks_late"] .row').click();
		await row.getByRole('button', { name: S.delete }).click();
		await expect(row.locator('li')).toHaveCount(1);
		await closePlanSettings(page);
		await expect(chip(page)).toHaveCount(0, { timeout: READY_TIMEOUT_MS });
		const after = await rig.text();
		expect(after).not.toContain('two_weeks_late');
		expect(after.replace(/ *scenario plan "Plan"\n/, '')).toBe(before);
	});
});
