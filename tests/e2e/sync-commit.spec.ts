// SPDX-License-Identifier: GPL-2.0-or-later
// The Commit sheet and the GitHub half of the Sync panel (phase-4.md 11.1, 13.2, 18.6, 18.9; T14 part
// two), on desktop, Pixel 7 and iPhone 14, against the fake GitHub. Sign-in and the repository pick
// are T15's, so `?hooks=sync` signs in and opens the plan; everything after is tapped for real:
// - Commit: the generated message is editable, Commit waits for the check, the commit has the edited
//   message, the sheet closes and the status says Saved; Ctrl+S opens the sheet;
// - an ordinary commit of a plan with an engine error names the errors and says "Commit anyway", and
//   commits what is there (18.9); Show in text closes the sheet and brings the text up;
// - a state with nothing to commit says so, and Sync gets the latest from another device.
import { expect, test } from './lib/fixtures';
import { modKey } from './lib/keys';
import {
	axeClean,
	call,
	closePanel,
	control,
	edit,
	kind,
	openCommit,
	openPanel,
	openPlan,
	panel,
	remote,
	seed,
	sheet,
} from './lib/sync-rig';
import { READY_TIMEOUT_MS } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 2 + 90_000);

const EFFORT = { type: 'setAttr', task: 'x', attr: 'effort', value: '5d' } as const;
const message = (page: import('@playwright/test').Page) =>
	sheet(page).getByRole('textbox', { name: 'Commit message' });

test.beforeEach(({ github }) => seed(github));

test('Commit: an editable message, Commit once checked, the commit has the message, the sheet closes', async ({
	page,
	github,
}) => {
	await openPlan(page);
	expect(await edit(page, EFFORT)).toBe('applied');
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
	const before = github.history('octo/plans').length;

	await openCommit(page);
	await expect(sheet(page).getByRole('heading', { name: 'Commit to GitHub' })).toBeVisible();
	// The check, then the line that says the plan schedules, and Commit is enabled.
	await expect(sheet(page).getByTestId('commit-check')).toHaveText('The plan schedules.');
	await expect(sheet(page).getByTestId('commit-files')).toContainText('plan.tjp');
	// The text changes, when asked for: the old line and the new one, with what differs marked.
	await expect(sheet(page).getByTestId('text-diff')).toHaveCount(0);
	await sheet(page).getByRole('button', { name: 'Show the text changes' }).click();
	const diff = sheet(page).getByTestId('text-diff');
	await expect(diff.locator('.del')).toContainText('effort 3d');
	await expect(diff.locator('.add')).toContainText('effort 5d');
	await expect(diff.locator('.add mark')).toHaveText('5');
	await axeClean(page, 'the text changes');
	if (process.env['DETAIL_SHOTS']) {
		await diff.scrollIntoViewIfNeeded();
		await page.screenshot({
			path: `${process.env['DETAIL_SHOTS']}/diff-${test.info().project.name}.png`,
		});
	}
	const generated = await message(page).inputValue();
	expect(generated.split('\n')[0]).not.toBe('');
	await message(page).fill('Longer effort for X\n\nAsked for in the review.');
	await sheet(page).getByTestId('commit-button').click();

	await expect(sheet(page)).toBeHidden();
	await expect(control(page)).toHaveAttribute('data-kind', 'saved');
	const log = github.history('octo/plans');
	expect(log).toHaveLength(before + 1);
	expect(github.repo('octo/plans').commit(log[0]!)?.message ?? '').toContain('Longer effort for X');
	expect(remote(github)['plan.tjp']).toContain('effort 5d');
	// The panel is not stale: nothing to commit now.
	await openPanel(page);
	await expect(panel(page).getByRole('button', { name: 'Commit and push…' })).toHaveCount(0);
	await closePanel(page);
});

test('Ctrl or Cmd+S opens the Commit sheet on a GitHub plan, and Cancel leaves everything', async ({
	page,
	github,
}) => {
	await openPlan(page);
	expect(await edit(page, EFFORT)).toBe('applied');
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
	const mod = await modKey(page);
	// The page has the focus on the body: the key reaches the app from anywhere.
	await page.keyboard.press(`${mod}+s`);
	await expect(sheet(page)).toBeVisible();
	await expect(sheet(page).getByTestId('commit-check')).toHaveText('The plan schedules.');
	await sheet(page).getByRole('button', { name: 'Cancel' }).click();
	await expect(sheet(page)).toBeHidden();
	expect(github.history('octo/plans')).toHaveLength(1);
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
});

test('a plan with an error: the errors are named, Commit anyway commits what is there (18.9)', async ({
	page,
	github,
}) => {
	await openPlan(page);
	// A dependency on a task that is not there: an engine error pinned to the line.
	expect(
		await call(page, 'replaceText', 'plan.tjp', 'effort 3d', 'effort 3d\n  depends !nope'),
	).toBe(true);
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');

	await openCommit(page);
	await expect(sheet(page).getByTestId('commit-check')).toHaveText(/The plan has \d+ errors?\./);
	const errors = sheet(page).getByTestId('review-errors');
	await expect(errors).toBeVisible();
	await expect(errors.getByTestId('review-message').first()).toContainText('plan.tjp, line');
	const button = sheet(page).getByTestId('commit-button');
	await expect(button).toHaveText('Commit anyway');
	await button.click();

	await expect(sheet(page)).toBeHidden();
	await expect(control(page)).toHaveAttribute('data-kind', 'saved');
	expect(remote(github)['plan.tjp']).toContain('depends !nope');
});

test('Show in text closes the sheet and brings the editor up at the error', async ({ page }) => {
	await openPlan(page);
	expect(
		await call(page, 'replaceText', 'plan.tjp', 'effort 3d', 'effort 3d\n  depends !nope'),
	).toBe(true);
	await openCommit(page);
	const first = sheet(page)
		.getByTestId('review-errors')
		.getByRole('button', { name: 'Show in text' })
		.first();
	await expect(first).toBeVisible();
	await first.click();
	await expect(sheet(page)).toBeHidden();
	await expect(page.locator('.cm-content')).toBeVisible();
});

test('nothing to commit says so, and Sync takes in what another device committed', async ({
	page,
	github,
}) => {
	await openPlan(page);
	// "Commit…" is not offered while everything is saved.
	expect(await kind(page)).toBe('saved');
	await openPanel(page);
	await expect(panel(page).getByRole('button', { name: 'Commit and push…' })).toHaveCount(0);
	// Another device commits; Sync gets it.
	github.commit('octo/plans', {
		files: {
			[`plans/demo/plan.tjp`]: remote(github)['plan.tjp']!.replace('effort 3d', 'effort 6d'),
		},
	});
	await panel(page).getByRole('button', { name: 'Sync now' }).click();
	await expect(panel(page).getByTestId('sync-note')).toHaveText('Got the latest changes.');
	expect((await call(page, 'texts'))['plan.tjp']).toContain('effort 6d');
});

for (const scheme of ['light', 'dark'] as const) {
	test(`axe finds nothing in the panel and the Commit sheet, with and without an error (${scheme})`, async ({
		page,
	}) => {
		await page.emulateMedia({ colorScheme: scheme });
		await openPlan(page);
		expect(await edit(page, EFFORT)).toBe('applied');
		await expect(control(page)).toHaveAttribute('data-kind', 'changes');
		await openPanel(page);
		await axeClean(page, 'the panel');
		await closePanel(page);
		await openCommit(page);
		await expect(sheet(page).getByTestId('commit-check')).toHaveText('The plan schedules.');
		await axeClean(page, 'the Commit sheet');
		await sheet(page).getByRole('button', { name: 'Cancel' }).click();
		await expect(sheet(page)).toBeHidden();
		expect(
			await call(page, 'replaceText', 'plan.tjp', 'effort 5d', 'effort 5d\n  depends !nope'),
		).toBe(true);
		await openCommit(page);
		await expect(sheet(page).getByTestId('review-errors')).toBeVisible();
		await axeClean(page, 'the Commit sheet with an error');
	});
}
