// SPDX-License-Identifier: GPL-2.0-or-later
// A merge that needs a look (phase-4.md 8.3, 18.9, 26, 16.1 "blocked case"; T14 part two), on desktop,
// Pixel 7 and iPhone 14, two devices on one fake GitHub. Device B has changes of its own and syncs
// with a commit of device A's; the merge is clean as text, and:
// - **a new error** (A deleted a task, B made another depend on it): the status says "Fix errors",
//   the panel lists the engine error with its place and "Show in text" and offers no commit, Ctrl+S
//   opens the panel and not the sheet; once the text is fixed, "Commit the merge" commits the merged
//   text on top of A's commit (one parent: a merge commit with two is made only for queued commits);
// - **a new warning** (A limited a task's end, B made the task longer): "Review merge", the warning
//   and what each side changed in the panel, and one tap accepts it and commits the merge, from the
//   panel or from the Commit sheet.
import type { Page } from '@playwright/test';
import type { FakeGitHub } from '../fakes/github/fake-github';
import { expect, test, type Device } from './lib/fixtures';
import { modKey } from './lib/keys';
import {
	REPO,
	axeClean,
	TOKEN_A,
	TOKEN_B,
	call,
	closePanel,
	control,
	edit,
	kind,
	openPanel,
	openPlan,
	panel,
	remote,
	seed,
	sheet,
} from './lib/sync-rig';
import { READY_TIMEOUT_MS } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 3 + 120_000);

let b: Device;
test.beforeEach(async ({ github, newDevice }) => {
	seed(github, [TOKEN_A, TOKEN_B]);
	b = await newDevice();
});

async function parentsOfHead(github: FakeGitHub): Promise<number> {
	return github.repo(REPO).commit(github.head(REPO)!)!.parents.length;
}

/** B's panel: Sync now, and the merged text is in. */
async function syncB(page: Page): Promise<void> {
	await openPanel(page);
	await panel(page).getByRole('button', { name: 'Sync now' }).click();
}

test('a new error blocks the commit: the error is listed with its place, the text is fixed, the merge is committed', async ({
	page,
	github,
}) => {
	await openPlan(page, TOKEN_A);
	await openPlan(b.page, TOKEN_B);
	// A deletes T and commits; B, meanwhile, makes X depend on T.
	expect(await edit(page, { type: 'deleteTask', task: 't' })).toBe('applied');
	expect(await call(page, 'save')).toMatchObject({ kind: 'synced' });
	expect(await edit(b.page, { type: 'addDepends', task: 'x', target: 't' })).toBe('applied');
	expect(await edit(b.page, { type: 'setAttr', task: 'x', attr: 'effort', value: '4d' })).toBe(
		'applied',
	);
	await expect(control(b.page)).toHaveAttribute('data-kind', 'changes');

	await syncB(b.page);
	await expect(control(b.page)).toHaveAttribute('data-kind', 'blocked', { timeout: 60_000 });
	await expect(control(b.page)).toHaveAccessibleName('Sync status: Fix errors');
	const errors = panel(b.page).getByTestId('review-errors');
	await expect(errors).toBeVisible();
	await expect(errors.getByTestId('review-message')).toHaveCount(1);
	await expect(errors.getByTestId('review-message')).toContainText('plan.tjp, line 5');
	await expect(errors.getByTestId('review-message')).toContainText('Error:');
	await axeClean(b.page, 'the panel with a new error');
	// No way to commit it, and no override (18.9).
	await expect(panel(b.page).getByRole('button', { name: 'Commit and push…' })).toHaveCount(0);
	await expect(panel(b.page).getByTestId('sync-panel-body')).toContainText('cannot be committed');
	// What each side changed.
	await panel(b.page).getByText('What changed on each side').click();
	await expect(panel(b.page).getByTestId('review-file').first()).toContainText('plan.tjp');
	await closePanel(b.page);

	// Ctrl+S has nothing to commit here: it says why, in the panel.
	await b.page.keyboard.press(`${await modKey(b.page)}+s`);
	await expect(panel(b.page)).toBeVisible();
	await expect(sheet(b.page)).toBeHidden();

	// "Show in text" brings the editor up at the error and uncovers it.
	await panel(b.page).getByRole('button', { name: 'Show in text' }).click();
	await expect(panel(b.page)).toBeHidden();
	await expect(b.page.locator('.cm-content')).toBeVisible();

	// B fixes the text; the merge can be committed.
	expect(await call(b.page, 'replaceText', 'plan.tjp', '  depends !t\n', '')).toBe(true);
	await expect.poll(() => kind(b.page), { timeout: 30_000 }).toBe('changes');
	await b.page.keyboard.press(`${await modKey(b.page)}+s`);
	await expect(sheet(b.page)).toBeVisible();
	await expect(sheet(b.page).getByRole('heading', { name: 'Commit the merge' })).toBeVisible();
	await expect(sheet(b.page).getByTestId('commit-check')).toHaveText('The plan schedules.');
	await sheet(b.page).getByRole('button', { name: 'Commit merge' }).click();
	await expect(sheet(b.page)).toBeHidden();
	await expect(control(b.page)).toHaveAttribute('data-kind', 'saved', { timeout: 60_000 });
	// The merged text goes out on top of A's commit: B's own effort stays, the dependency is gone.
	expect(await parentsOfHead(github)).toBe(1);
	expect(remote(github)['plan.tjp']).toContain('effort 4d');
	expect(remote(github)['plan.tjp']).not.toContain('depends');
	expect(remote(github)['plan.tjp']).not.toContain('task t ');
});

/** A limits X's end, B makes X longer: each is fine alone, the merge has a warning neither had. */
async function warnedMerge(page: Page, other: Page): Promise<void> {
	await openPlan(page, TOKEN_A);
	await openPlan(other, TOKEN_B);
	expect(
		await call(
			page,
			'replaceText',
			'plan.tjp',
			'  effort 3d\n',
			'  effort 3d\n  maxend 2027-01-07\n',
		),
	).toBe(true);
	expect(await call(page, 'save')).toMatchObject({ kind: 'synced' });
	expect(await edit(other, { type: 'setAttr', task: 'x', attr: 'effort', value: '8d' })).toBe(
		'applied',
	);
	await expect(control(other)).toHaveAttribute('data-kind', 'changes');
	await syncB(other);
	await expect(control(other)).toHaveAttribute('data-kind', 'review', { timeout: 60_000 });
}

test('a new warning is reviewed: shown with both sides edits, one tap in the panel accepts and commits', async ({
	page,
	github,
}) => {
	await warnedMerge(page, b.page);
	await expect(control(b.page)).toHaveAccessibleName('Sync status: Review merge');
	const warnings = panel(b.page).getByTestId('review-warnings');
	await expect(warnings).toBeVisible();
	await expect(warnings).toContainText('Warning:');
	await expect(warnings).toContainText('is too late');
	await expect(warnings.getByTestId('review-message')).toHaveAttribute('data-id', 'maxend');
	await expect(warnings.getByRole('button', { name: 'Show in text' })).toBeVisible();
	await panel(b.page).getByText('What changed on each side').click();
	await axeClean(b.page, 'the panel with a new warning');
	await panel(b.page).getByText('What changed on each side').click();
	// Both sides' edits, in words: mine changed the effort, theirs added the limit.
	await panel(b.page).getByText('What changed on each side').click();
	const file = panel(b.page).getByTestId('review-file').first();
	await expect(file).toContainText('Your change');
	await expect(file).toContainText('GitHub’s change');
	await expect(file).toContainText('effort 8d');
	await expect(file).toContainText('maxend 2027-01-07');
	// Nothing was written yet (26).
	expect(await parentsOfHead(github)).toBe(1);

	await panel(b.page).getByRole('button', { name: 'Accept the warning and commit' }).click();
	await expect(control(b.page)).toHaveAttribute('data-kind', 'saved', { timeout: 60_000 });
	expect(github.history(REPO)).toHaveLength(3);
	expect(remote(github)['plan.tjp']).toContain('effort 8d');
	expect(remote(github)['plan.tjp']).toContain('maxend 2027-01-07');
});

test('the same review in the Commit sheet: the warning, and one tap commits the merge', async ({
	page,
	github,
}) => {
	await b.page.emulateMedia({ colorScheme: 'dark' });
	await warnedMerge(page, b.page);
	await closePanel(b.page);
	await b.page.keyboard.press(`${await modKey(b.page)}+s`);
	await expect(sheet(b.page)).toBeVisible();
	await expect(sheet(b.page).getByTestId('review-warnings')).toContainText('is too late');
	await axeClean(b.page, 'the Commit sheet with a new warning (dark)');
	await sheet(b.page).getByRole('button', { name: 'Accept the warning and commit' }).click();
	await expect(sheet(b.page)).toBeHidden();
	await expect(control(b.page)).toHaveAttribute('data-kind', 'saved', { timeout: 60_000 });
	expect(github.history(REPO)).toHaveLength(3);
});
