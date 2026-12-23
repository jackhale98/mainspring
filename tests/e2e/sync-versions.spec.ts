// SPDX-License-Identifier: GPL-2.0-or-later
// Branches and past versions of a plan on GitHub (phase-4.md 44, T42), on desktop, Pixel 7 and iPhone 14,
// against the fake GitHub; everything after the sign-in and the opening is tapped for real:
// - another branch opens with a change not committed on the first, which is there on the way back;
// - a new branch takes the change along, and its commit reaches that branch only;
// - a past version opens read only with its own schedule, shows what its commit changed, and comes back
//   as one undo step, which a commit sends as an ordinary one.
import type { Page } from '@playwright/test';
import { expect, test } from './lib/fixtures';
import {
	axeClean,
	call,
	control,
	DIR,
	edit,
	openCommit,
	openPanel,
	openPlan,
	panel,
	PLAN,
	seed,
	sheet,
} from './lib/sync-rig';
import { READY_TIMEOUT_MS } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 2 + 90_000);

const REPO = 'octo/plans';
const EFFORT = { type: 'setAttr', task: 'x', attr: 'effort', value: '5d' } as const;
const plan = (page: Page) => call(page, 'texts').then((t) => t['plan.tjp'] ?? '');
const status = (page: Page, kind: string) =>
	expect(control(page)).toHaveAttribute('data-kind', kind, { timeout: 30_000 });

/** A picture for the gate, when asked for. */
async function shot(page: Page, name: string): Promise<void> {
	const dir = process.env['DETAIL_SHOTS'];
	if (dir) await page.screenshot({ path: `${dir}/${name}-${test.info().project.name}.png` });
}

/** Opens one of the panel's two lists with its row. */
async function openList(page: Page, which: 'branches' | 'versions') {
	await openPanel(page);
	await panel(page).locator(`[data-list="${which}"]`).click();
	const list = panel(page).getByTestId(which);
	await expect(list.locator('.row').first()).toBeVisible();
	return list;
}

test.beforeEach(({ github }) => seed(github));

test('another branch keeps its own changes: switch with one not committed, and find it again', async ({
	page,
	github,
}) => {
	github.branch(REPO, 'later');
	github.commit(REPO, {
		branch: 'later',
		files: { [`${DIR}/plan.tjp`]: PLAN.replace('effort 2d', 'effort 9d') },
	});
	await openPlan(page);
	expect(await edit(page, EFFORT)).toBe('applied');
	await status(page, 'changes');

	const list = await openList(page, 'branches');
	await expect(list.locator('[data-branch="main"]')).toContainText('Default');
	await expect(list.locator('[data-branch="main"]')).toHaveAttribute('aria-current', 'true');
	await axeClean(page, 'the branches');
	await shot(page, 'branches');
	// What is not committed stays behind: that is said before anything closes.
	await list.locator('[data-branch="later"]').click();
	const stay = list.getByRole('group', { name: 'Uncommitted changes' });
	await expect(stay).toContainText('stay on main');
	await expect(stay.getByRole('button', { name: 'Switch' })).toBeFocused();
	await axeClean(page, 'the question before a switch');
	await shot(page, 'branch-stay');
	await stay.getByRole('button', { name: 'Cancel' }).click();
	await expect(stay).toHaveCount(0);
	expect(await plan(page)).toContain('effort 5d');
	await list.locator('[data-branch="later"]').click();
	await stay.getByRole('button', { name: 'Switch' }).click();
	await expect(panel(page)).toBeHidden();
	await status(page, 'saved');
	expect(await plan(page)).toContain('effort 9d');
	expect(await plan(page)).not.toContain('effort 5d');

	await openPanel(page);
	await expect(panel(page).locator('[data-list="branches"]')).toContainText('later');
	const back = await openList(page, 'branches');
	await expect(back.locator('[data-branch="main"]')).toContainText('Uncommitted changes');
	await expect(back.locator('[data-branch="later"]')).not.toContainText('Uncommitted');
	// Nothing is left behind on this one: no question.
	await back.locator('[data-branch="main"]').click();
	await status(page, 'changes');
	expect(await plan(page)).toContain('effort 5d');
});

test('a new branch takes the change along, and a commit reaches that branch only', async ({
	page,
	github,
}) => {
	await openPlan(page);
	expect(await edit(page, EFFORT)).toBe('applied');
	await status(page, 'changes');
	const list = await openList(page, 'branches');
	await list.getByRole('button', { name: 'New branch…' }).click();
	const name = list.getByRole('textbox', { name: 'Name of the new branch' });
	await expect(name).toBeFocused();
	await name.fill('main');
	await list.getByRole('button', { name: 'Create branch' }).click();
	await expect(list.getByRole('alert')).toHaveText('There is already a branch with this name.');
	await axeClean(page, 'the new branch form');
	await shot(page, 'new-branch');
	await name.fill('longer-x');
	await list.getByRole('button', { name: 'Create branch' }).click();
	await expect(panel(page)).toBeHidden();
	await status(page, 'changes');
	const before = github.head(REPO, 'main');
	expect(github.head(REPO, 'longer-x')).toBe(before);

	await openCommit(page);
	await expect(sheet(page).getByTestId('commit-check')).toHaveText('The plan schedules.');
	await sheet(page).getByTestId('commit-button').click();
	await expect(sheet(page)).toBeHidden();
	await status(page, 'saved');
	expect(github.text(REPO, `${DIR}/plan.tjp`, 'longer-x')).toContain('effort 5d');
	expect(github.head(REPO, 'main')).toBe(before);
});

test('a past version opens read only, shows its text changes, and comes back as one undo step', async ({
	page,
	github,
}) => {
	const old = github.head(REPO) ?? '';
	github.commit(REPO, {
		files: { [`${DIR}/plan.tjp`]: PLAN.replace('effort 3d', 'effort 8d') },
		message: 'Longer X\n\nAsked for by the client.',
		author: 'ana',
	});
	await openPlan(page);
	expect(await plan(page)).toContain('effort 8d');

	const list = await openList(page, 'versions');
	await expect(list.locator('.row')).toHaveCount(2);
	await expect(list.locator('.row').first()).toContainText('Longer X');
	await expect(list.locator('.row').first()).toContainText('ana');
	await axeClean(page, 'the past versions');
	await shot(page, 'versions');
	await list.locator('.row').first().click();

	// The latest one shows what it changed.
	const bar = page.getByTestId('version-bar');
	await expect(bar).toContainText('Longer X');
	await bar.getByRole('button', { name: 'Text changes' }).click();
	const diff = page.getByTestId('version-changes').getByTestId('text-diff');
	await expect(diff.locator('.del')).toContainText('effort 3d');
	await expect(diff.locator('.add')).toContainText('effort 8d');
	await axeClean(page, 'a version’s text changes');
	await shot(page, 'version-changes');
	await page.keyboard.press('Escape');
	await expect(page.getByTestId('version-changes')).toBeHidden();

	// From here to the first one: read only, with its own schedule.
	await (await openList(page, 'versions')).locator(`[data-version="${old}"]`).click();
	await expect(bar).toHaveAttribute('data-version', old);
	await status(page, 'past');
	expect(await plan(page)).toContain('effort 3d');
	await expect.poll(() => call(page, 'checked').then((c) => c?.ok), { timeout: 30_000 }).toBe(true);
	expect(await edit(page, EFFORT)).toBe('no-dispatcher');
	await axeClean(page, 'the bar over a past version');
	await shot(page, 'version-bar');

	await bar.getByRole('button', { name: 'Restore this version' }).click();
	await expect(bar).toBeHidden();
	await status(page, 'changes');
	expect(await plan(page)).toContain('effort 3d');
	await page.getByRole('button', { name: /^Undo/ }).first().click();
	await expect.poll(() => plan(page)).toContain('effort 8d');
	await page.getByRole('button', { name: /^Redo/ }).first().click();
	await expect.poll(() => plan(page)).toContain('effort 3d');

	const commits = github.history(REPO).length;
	await openCommit(page);
	await expect(sheet(page).getByTestId('commit-check')).toHaveText('The plan schedules.');
	await sheet(page).getByTestId('commit-button').click();
	await expect(sheet(page)).toBeHidden();
	expect(github.history(REPO)).toHaveLength(commits + 1);
	expect(github.text(REPO, `${DIR}/plan.tjp`)).toContain('effort 3d');
});

test('Back leaves a past version, and the plan is as it was', async ({ page }) => {
	await openPlan(page);
	expect(await edit(page, EFFORT)).toBe('applied');
	await status(page, 'changes');
	await openList(page, 'versions');
	await panel(page).getByRole('button', { name: 'Back' }).click();
	await expect(panel(page).locator('[data-list="versions"]')).toBeFocused();
	await (await openList(page, 'versions')).locator('.row').first().click();
	const bar = page.getByTestId('version-bar');
	await expect(bar).toBeVisible();
	await bar.getByRole('button', { name: 'Back to plan' }).click();
	await expect(bar).toBeHidden();
	await status(page, 'changes');
	expect(await plan(page)).toContain('effort 5d');
});
