// SPDX-License-Identifier: GPL-2.0-or-later
// The offline queue and Reconnect in the Sync panel (phase-4.md 7.3, 8.1 #6, 11.1, 13.2, 16.2 step 5;
// T14 part two), on desktop, Pixel 7 and iPhone 14, against the fake GitHub:
// - a commit made offline is queued and listed, then pushed when the browser is back online, with
//   its message (16.2 step 5, written here as its own test: the offline scenario of the PWA gate,
//   tests/e2e/offline.spec.ts, does not exist yet);
// - discarding a queued commit asks first and offers Export; the text stays in the plan;
// - a revoked sign-in is "Sign in · 1 waiting" with Reconnect, which sends the queue once the
//   account is signed in again through the GitHub sheet (T15).
// `context.setOffline` does not stop a routed request in Chromium, so the fake goes offline too: the
// controller keys on `navigator.onLine` and the `online` event, and the fake fails what slips by.
import type { Page } from '@playwright/test';
import { expect, test } from './lib/fixtures';
import {
	TOKEN_A,
	axeClean,
	TOKEN_B,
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
	warm,
} from './lib/sync-rig';
import { READY_TIMEOUT_MS } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 2 + 90_000);

const EFFORT = { type: 'setAttr', task: 'x', attr: 'effort', value: '5d' } as const;

test.beforeEach(({ github }) => seed(github, [TOKEN_A, TOKEN_B]));

async function offline(page: Page, github: { setOffline(v: boolean): void }, on: boolean) {
	await page.context().setOffline(on);
	github.setOffline(on);
}

/** Edits, goes offline, commits through the sheet: one commit waits in the queue. */
async function queueOne(page: Page, github: { setOffline(v: boolean): void }, msg: string) {
	await openPlan(page);
	await warm(page);
	await offline(page, github, true);
	expect(await edit(page, EFFORT)).toBe('applied');
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
	await openCommit(page);
	await expect(sheet(page).getByTestId('commit-check')).toHaveText('The plan schedules.');
	await sheet(page).getByRole('textbox', { name: 'Commit message' }).fill(msg);
	await sheet(page).getByTestId('commit-button').click();
	await expect(sheet(page)).toBeHidden();
	await expect(control(page)).toHaveAttribute('data-kind', 'queued');
}

test('a commit made offline is queued, listed, and pushed when the browser is back online', async ({
	page,
	github,
}) => {
	await queueOne(page, github, 'Longer effort for X');
	await expect(control(page)).toHaveAccessibleName('Sync status: Offline · 1 waiting');
	expect(github.history('octo/plans')).toHaveLength(1);

	await openPanel(page);
	await expect(panel(page).getByTestId('sync-panel-body')).toContainText('You are offline.');
	const item = panel(page).getByTestId('queue-item');
	await expect(item).toHaveCount(1);
	await expect(item).toContainText('Longer effort for X');
	await expect(item).toContainText('1 file');
	await closePanel(page);

	// Back online: the browser says so and the queue goes out, with the message it was given.
	await offline(page, github, false);
	await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 60_000 });
	const log = github.history('octo/plans');
	expect(log).toHaveLength(2);
	expect(github.repo('octo/plans').commit(log[0]!)?.message).toBe('Longer effort for X');
	expect(remote(github)['plan.tjp']).toContain('effort 5d');
	await openPanel(page);
	await expect(panel(page).getByTestId('queue-item')).toHaveCount(0);
});

test('discarding a queued commit asks first and offers Export; the text stays in the plan', async ({
	page,
	github,
}) => {
	await queueOne(page, github, 'Queued for later');
	await openPanel(page);
	const discard = panel(page).getByRole('button', { name: /^Discard the queued commit/ });
	await discard.click();
	const ask = panel(page).getByTestId('queue-ask');
	await expect(ask).toBeVisible();
	await expect(ask).toContainText('Discard this queued commit?');
	await expect(ask.getByRole('button', { name: 'Export plan files' })).toBeVisible();
	await axeClean(page, 'the queue with its question');
	// The safe answer has the focus, and keeps the commit.
	await expect(ask.getByRole('button', { name: 'Keep it' })).toBeFocused();
	await ask.getByRole('button', { name: 'Keep it' }).click();
	await expect(panel(page).getByTestId('queue-item')).toHaveCount(1);
	await expect(ask).toHaveCount(0);
	// The focus is back on the row's Discard, not on the page (L1).
	await expect(discard).toBeFocused();

	await discard.click();
	await ask.getByRole('button', { name: 'Discard commit' }).click();
	await expect(panel(page).getByTestId('queue-item')).toHaveCount(0);
	await expect(panel(page).getByTestId('sync-note')).toHaveText('Discarded the queued commit.');
	// The last row is gone: the focus is on the panel's sentence, not on the page (L1).
	await expect(panel(page).getByTestId('sync-panel-body').locator('.state')).toBeFocused();
	// Nothing was sent, and the edit is still in the text, as a change to commit.
	expect(github.history('octo/plans')).toHaveLength(1);
	expect((await call(page, 'texts'))['plan.tjp']).toContain('effort 5d');
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
});

test('a revoked sign-in: the commit waits, Reconnect sends it once signed in again', async ({
	page,
	github,
}) => {
	await openPlan(page, TOKEN_A);
	github.expireToken(TOKEN_A);
	expect(await edit(page, EFFORT)).toBe('applied');
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
	await openCommit(page);
	await expect(sheet(page).getByTestId('commit-check')).toHaveText('The plan schedules.');
	await sheet(page).getByTestId('commit-button').click();
	await expect(sheet(page)).toBeHidden();
	await expect.poll(() => kind(page), { timeout: 30_000 }).toBe('queued');
	await expect(control(page)).toHaveAccessibleName('Sync status: Sign in · 1 waiting');

	await openPanel(page);
	await expect(panel(page).getByTestId('sync-panel-body')).toContainText(
		'Sign in again to send them.',
	);
	await expect(panel(page).getByTestId('queue-item')).toHaveCount(1);
	// Still revoked: Reconnect asks for the sign-in (T15's sheet); closed without one it changes nothing.
	await panel(page).getByRole('button', { name: 'Reconnect' }).click();
	const signIn = page.getByTestId('github-sheet');
	await expect(signIn).toBeVisible();
	await signIn.getByRole('button', { name: 'Close' }).click();
	await expect(signIn).toBeHidden();
	await openPanel(page);
	await expect(panel(page).getByTestId('sync-note')).toHaveText('Still not connected.');
	expect(github.history('octo/plans')).toHaveLength(1);

	// Signed in again through the sheet, as the same account: the queue goes out at once.
	await panel(page).getByRole('button', { name: 'Reconnect' }).click();
	await expect(signIn).toBeVisible();
	await signIn.getByLabel('Fine-grained token', { exact: true }).fill(TOKEN_B);
	await signIn.getByRole('button', { name: 'Sign in', exact: true }).click();
	await expect(signIn).toBeHidden();
	await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 60_000 });
	expect(github.history('octo/plans')).toHaveLength(2);
	expect(remote(github)['plan.tjp']).toContain('effort 5d');
});

test('a commit GitHub rate-limits waits for a retry, not for the person, and Sync now sends it once the limit is over (13.2)', async ({
	page,
	github,
}) => {
	await openPlan(page, TOKEN_A);
	// The branch update is refused as a secondary limit for as long as the test says: the app tries
	// again by itself a few times (after a failed commit, then on its backoff), each time refused.
	github.rateLimited({ endpoint: 'updateRef', times: 50, retryAfter: 1 });
	expect(await edit(page, EFFORT)).toBe('applied');
	await openCommit(page);
	await expect(sheet(page).getByTestId('commit-check')).toHaveText('The plan schedules.');
	await sheet(page).getByRole('textbox', { name: 'Commit message' }).fill('Rate limited once');
	await sheet(page).getByTestId('commit-button').click();
	await expect(sheet(page)).toBeHidden();
	await expect.poll(() => kind(page), { timeout: 30_000 }).toBe('queued');

	// Waiting for a retry: the commit is listed, there is no Reconnect, and the panel passes axe.
	await openPanel(page);
	await expect(panel(page).getByTestId('sync-panel-body')).toContainText('Trying again');
	await expect(panel(page).getByRole('button', { name: 'Reconnect' })).toHaveCount(0);
	await expect(panel(page).getByTestId('queue-item')).toHaveCount(1);
	await axeClean(page, 'the queue waiting for a retry');
	expect(github.history('octo/plans')).toHaveLength(1);

	// The limit is over: Sync now sends the commit once, with its message.
	github.clearFailures();
	await panel(page).getByRole('button', { name: 'Sync now' }).click();
	await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 60_000 });
	const log = github.history('octo/plans');
	expect(log).toHaveLength(2);
	expect(github.repo('octo/plans').commit(log[0]!)?.message).toBe('Rate limited once');
	expect(remote(github)['plan.tjp']).toContain('effort 5d');
});
