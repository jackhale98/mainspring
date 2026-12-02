// SPDX-License-Identifier: GPL-2.0-or-later
// Open from GitHub…, Save to GitHub… and Reconnect (phase-4.md 7.3, 10.1, 11.1, 13.2, 18.22, 29; T15),
// on desktop, Pixel 7 and iPhone 14, against the fake GitHub, through the real views: the plan chooser's
// rows open the sheet; "Use a token instead" signs in (the device flow is in a build with a relay: its
// test runs only there); a repository, a branch and a folder are picked; one plan opens at once and
// several ask which (kept for the location); a folder with no plan offers "New plan here"; a plan only
// in this browser is saved into a folder without plan files, never over one; the lists say empty,
// loading, no access, archived, rate-limited and offline; Sign out; and Reconnect after a revoked token
// leads to signing in again. The token is never in the page, in a log or in storage but the credential
// store. axe finds nothing in the sheet's steps, light and dark. The pictures are
// github-sheet-screenshots.spec.ts.
import { expect, test } from './lib/fixtures';
import {
	OTHER,
	PLAN,
	TOKEN,
	axeClean,
	body,
	folderField,
	goButton,
	openSheet,
	pickRepo,
	repoRow,
	seed,
	sheet,
	signIn,
	signInWith,
	tokenField,
	typeFolder,
	watchConsole,
	whereIsToken,
} from './lib/github-ui';
import {
	asProjectDevice,
	chip,
	chooserPanel,
	currentPlan,
	fileButton,
	openChooser,
} from './lib/plan-chooser';
import { READY_TIMEOUT_MS, openApp } from './lib/text-mode';
import { control, openPanel, panel } from './lib/sync-rig';

test.setTimeout(READY_TIMEOUT_MS * 2 + 90_000);

const SAMPLE = 'ui-basic';

test.beforeEach(async ({ page, github }, info) => {
	await asProjectDevice(page, info);
	seed(github);
});

test('signs in with a token and opens a folder with one plan', async ({ page, github }) => {
	const logs = watchConsole(page);
	await openApp(page, SAMPLE);
	await openSheet(page, 'open-github');
	// This build has no sign-in relay: the token is the only way, and the screen says nothing of any other.
	await expect(signIn(page)).toHaveAttribute('data-screen', 'token');
	await expect(signIn(page).getByRole('button', { name: /Sign in with GitHub/ })).toHaveCount(0);
	// A token field no password manager or keyboard remembers or changes.
	const field = tokenField(page);
	await expect(field).toHaveAttribute('type', 'password');
	await expect(field).toHaveAttribute('autocomplete', 'off');
	await expect(field).toHaveAttribute('spellcheck', 'false');

	await signInWith(page);
	// Nothing keeps the token on the page, whatever it shows next.
	expect(await whereIsToken(page, TOKEN)).toEqual([]);

	// Repositories: the archived one is listed and cannot be picked.
	await expect(repoRow(page, 'octo/home')).toBeEnabled();
	await expect(repoRow(page, 'octo/old')).toBeDisabled();
	await expect(repoRow(page, 'octo/old')).toContainText('Archived');
	await pickRepo(page, 'octo/home');
	await expect(page.getByTestId('github-picked-repo')).toHaveText('octo/home');
	// The default branch is first and says so; the folders with a plan are listed.
	const branch = page.getByTestId('github-place').getByLabel('Branch');
	await expect(branch).toHaveValue('main');
	await expect(branch.locator('option').first()).toHaveText('main (default)');
	await expect(page.locator('[data-folder="one"]')).toBeVisible();
	await expect(page.locator('[data-folder="many"]')).toContainText('2 plans: alpha.tjp, beta.tjp');

	await page.locator('[data-folder="one"]').click();
	await expect(folderField(page)).toHaveValue('one');
	await goButton(page, 'open').click();
	await expect(sheet(page)).toBeHidden();
	await expect(currentPlan(page)).toHaveText('home/one');
	await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 30_000 });
	await openPanel(page);
	await expect(page.getByTestId('sync-location')).toHaveText('GitHub: octo/home, main, one/');
	await page.keyboard.press('Escape');

	// Nothing was written, nothing was forced; the token only went to GitHub in a header.
	expect(github.history('octo/home')).toHaveLength(1);
	expect(await whereIsToken(page, TOKEN)).toEqual([]);
	expect(logs.filter((l) => l.includes(TOKEN))).toEqual([]);
	for (const r of github.requests) {
		expect(r.url).not.toContain(TOKEN);
	}

	// After a reload the sign-in is still there (the credential store), and still nowhere else.
	await page.reload();
	await expect(currentPlan(page)).toHaveText('home/one', { timeout: READY_TIMEOUT_MS });
	expect(await whereIsToken(page, TOKEN)).toEqual([]);
	expect(logs.filter((l) => l.includes(TOKEN))).toEqual([]);
});

test('asks which plan a folder of several holds, and remembers it for the location', async ({
	page,
}) => {
	await openApp(page, SAMPLE);
	await openSheet(page, 'open-github');
	await signInWith(page);
	await pickRepo(page, 'octo/home');
	await typeFolder(page, 'many');
	await goButton(page, 'open').click();
	const which = page.getByTestId('github-which');
	await expect(which).toBeVisible();
	await expect(which).toContainText('home/many');
	await expect(which.getByRole('button', { name: 'alpha.tjp' })).toBeFocused();
	await which.getByRole('button', { name: 'beta.tjp' }).click();
	await expect(sheet(page)).toBeHidden();
	await expect(currentPlan(page)).toHaveText('home/many: beta.tjp');

	// The same folder again: it opens as it was kept, with no question. The account is signed in now.
	await openSheet(page, 'open-github');
	await expect(signIn(page)).toHaveAttribute('data-screen', 'accounts');
	await signIn(page).getByRole('button', { name: 'Continue as octo' }).click();
	await pickRepo(page, 'octo/home');
	await typeFolder(page, 'many');
	await goButton(page, 'open').click();
	await expect(sheet(page)).toBeHidden();
	await expect(page.getByTestId('github-which')).toHaveCount(0);
	await expect(currentPlan(page)).toHaveText('home/many: beta.tjp');
});

test('says a folder holds no plan, and starts one there', async ({ page, github }) => {
	await openApp(page, SAMPLE);
	await openSheet(page, 'open-github');
	await signInWith(page);
	await pickRepo(page, 'octo/home');
	await typeFolder(page, 'plans/fresh');
	await goButton(page, 'open').click();
	const problem = page.getByTestId('github-problem');
	await expect(problem).toContainText('“plans/fresh” holds no plan file');
	await problem.getByRole('button', { name: 'New plan here' }).click();
	await expect(sheet(page)).toBeHidden();
	await expect(currentPlan(page)).toHaveText('home/plans/fresh');
	await expect.poll(() => github.text('octo/home', 'plans/fresh/plan.tjp')).toMatch(/^project /);
	// One commit, and the other plans are as they were.
	expect(github.history('octo/home')).toHaveLength(2);
	expect(github.text('octo/home', 'one/plan.tjp')).toBe(PLAN);
});

test('checks the folder before it is used', async ({ page }) => {
	await openApp(page, SAMPLE);
	await openSheet(page, 'open-github');
	await signInWith(page);
	await pickRepo(page, 'octo/home');
	await typeFolder(page, 'a/../b');
	await expect(page.getByRole('alert').filter({ hasText: '“.” or “..”' })).toBeVisible();
	await expect(goButton(page, 'open')).toHaveAttribute('aria-disabled', 'true');
	await typeFolder(page, 'a//b');
	await expect(page.getByRole('alert').filter({ hasText: 'empty parts' })).toBeVisible();
	await typeFolder(page, 'x/.git');
	await expect(page.getByRole('alert').filter({ hasText: '.git' })).toBeVisible();
	await typeFolder(page, 'one');
	await expect(goButton(page, 'open')).not.toHaveAttribute('aria-disabled', 'true');
});

test('Save to GitHub… puts a plan in a folder without plan files as one commit', async ({
	page,
	github,
}) => {
	await openApp(page, SAMPLE);
	await openSheet(page, 'save-to-github');
	await signInWith(page);
	await pickRepo(page, 'octo/home');
	// A folder is suggested from the plan's name; one that holds plans is refused before any write.
	await expect(folderField(page)).not.toHaveValue('');
	await typeFolder(page, 'one');
	await expect(page.getByTestId('github-taken')).toBeVisible();
	await expect(goButton(page, 'save')).toHaveAttribute('aria-disabled', 'true');
	await typeFolder(page, 'many');
	await expect(page.getByTestId('github-taken')).toBeVisible();
	const head = github.head('octo/home');

	await typeFolder(page, 'kitchen');
	await expect(page.getByTestId('github-taken')).toHaveCount(0);
	await goButton(page, 'save').click();
	await expect(sheet(page)).toBeHidden();
	expect(github.head('octo/home')).not.toBe(head);
	expect(github.history('octo/home')).toHaveLength(2);
	expect(github.text('octo/home', 'kitchen/plan.tjp')).toContain('task support');
	// Nothing else changed: the other plans are byte for byte as they were.
	expect(github.text('octo/home', 'one/plan.tjp')).toBe(PLAN);
	expect(github.text('octo/home', 'many/beta.tjp')).toBe(OTHER);
	await expect(currentPlan(page)).toHaveText('home/kitchen');
	await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 30_000 });
	// It lives on GitHub now: Save to GitHub… is no longer offered for it.
	await openChooser(page);
	await expect(fileButton(page, 'save-to-github')).toHaveCount(0);
	await expect(fileButton(page, 'open-github')).toBeVisible();
});

test('a folder another device filled meanwhile is refused by GitHub, and nothing is overwritten', async ({
	page,
	github,
}) => {
	await openApp(page, SAMPLE);
	await openSheet(page, 'save-to-github');
	await signInWith(page);
	await pickRepo(page, 'octo/home');
	await typeFolder(page, 'late');
	await expect(page.getByTestId('github-taken')).toHaveCount(0);
	// Another device puts a plan there after the list was read.
	github.commit('octo/home', { files: { 'late/plan.tjp': OTHER } });
	await goButton(page, 'save').click();
	await expect(page.getByTestId('github-problem')).toContainText(
		'already holds the plan file plan.tjp',
	);
	await expect(sheet(page)).toBeVisible();
	expect(github.text('octo/home', 'late/plan.tjp')).toBe(OTHER);
	expect(github.history('octo/home')).toHaveLength(2);
});

test('the lists say empty, rate-limited and an empty repository', async ({ page, github }) => {
	await openApp(page, SAMPLE);
	await openSheet(page, 'open-github');
	await signInWith(page);
	// An empty repository cannot take a first commit through the API: said at once.
	await pickRepo(page, 'octo/void');
	await expect(page.getByTestId('github-empty-repo')).toContainText('no commits yet');
	await page.getByRole('button', { name: 'Change' }).click();

	// No access: the token was changed on GitHub to reach nothing.
	github.tokens.get(TOKEN)!.repos = new Set<string>();
	await page.getByRole('button', { name: 'Refresh' }).click();
	await expect(page.getByTestId('github-repos-empty')).toContainText('cannot reach any repository');

	// Rate-limited: said with when to try again, and Try again works once it is over.
	github.rateLimited({ endpoint: 'userRepos', times: 1, retryAfter: 3600 });
	await page.getByRole('button', { name: 'Refresh' }).click();
	await expect(page.getByTestId('github-repos-error')).toContainText('limiting requests');
	github.tokens.get(TOKEN)!.repos = 'all';
	await page.getByTestId('github-repos-error').getByRole('button', { name: 'Try again' }).click();
	await expect(repoRow(page, 'octo/home')).toBeVisible();
});

test('says plainly that GitHub needs a connection when offline, and goes on when it is back', async ({
	page,
	context,
}) => {
	await openApp(page, SAMPLE);
	// Warmed while online: the lazy chunks of the chooser and the sheet (the service worker does it for a person).
	await openSheet(page, 'open-github');
	await page.keyboard.press('Escape');
	await expect(sheet(page)).toBeHidden();

	await context.setOffline(true);
	await openChooser(page);
	await expect(fileButton(page, 'open-github')).toContainText(
		'You are offline. GitHub needs a connection.',
	);
	await expect(fileButton(page, 'open-github')).toHaveAttribute('data-offline', 'true');
	await expect(chooserPanel(page)).toContainText('Open from GitHub…');
	await fileButton(page, 'open-github').click();
	await expect(sheet(page)).toBeVisible();
	await expect(page.getByTestId('github-offline')).toContainText('GitHub needs a connection');
	// A sign-in attempt fails in words, with nothing sent and the token not kept anywhere.
	await signIn(page).getByLabel('Fine-grained token', { exact: true }).fill(TOKEN);
	await signIn(page).getByRole('button', { name: 'Sign in', exact: true }).click();
	await expect(page.getByTestId('github-signin-problem')).toContainText('could not be reached');
	expect(await whereIsToken(page, TOKEN)).toEqual([]);

	// Back online: the note goes, and the same sign-in works.
	await context.setOffline(false);
	await expect(page.getByTestId('github-offline')).toHaveCount(0);
	await signInWith(page);
});

test('Sign out takes the account off this device', async ({ page }) => {
	await openApp(page, SAMPLE);
	await openSheet(page, 'open-github');
	await signInWith(page);
	await page.getByRole('button', { name: 'Switch account' }).click();
	await expect(signIn(page)).toHaveAttribute('data-screen', 'accounts');
	await expect(signIn(page).getByRole('button', { name: 'Continue as octo' })).toBeVisible();
	await signIn(page).getByRole('button', { name: 'Sign out octo' }).click();
	await expect(signIn(page)).toHaveAttribute('data-screen', 'token');
	await expect(signIn(page).getByRole('button', { name: 'Continue as octo' })).toHaveCount(0);
	// Still signed out after a reload.
	await page.reload();
	await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
		timeout: READY_TIMEOUT_MS,
	});
	await openSheet(page, 'open-github');
	await expect(signIn(page)).toHaveAttribute('data-screen', 'token');
});

test('a session-only sign-in is gone after a reload', async ({ page }) => {
	await openApp(page, SAMPLE);
	await openSheet(page, 'open-github');
	await signIn(page).getByRole('radio', { name: 'Only for this session' }).check();
	await expect(signIn(page)).toContainText('sign in again after a reload');
	await signInWith(page);
	await page.reload();
	await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
		timeout: READY_TIMEOUT_MS,
	});
	await openSheet(page, 'open-github');
	await expect(signIn(page)).toHaveAttribute('data-screen', 'token');
});

test('Reconnect after a revoked token leads to signing in again, and the plan syncs', async ({
	page,
	github,
}) => {
	await openApp(page, SAMPLE);
	await openSheet(page, 'open-github');
	await signInWith(page);
	await pickRepo(page, 'octo/home');
	await page.locator('[data-folder="one"]').click();
	await goButton(page, 'open').click();
	await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 30_000 });

	// The token is revoked on GitHub; the next sync finds the sign-in gone.
	github.expireToken(TOKEN);
	await openPanel(page);
	await panel(page).getByRole('button', { name: 'Sync' }).click();
	await expect(control(page)).toHaveAttribute('data-kind', /needs-access|failed/, {
		timeout: 30_000,
	});
	await expect(panel(page).getByRole('button', { name: 'Reconnect' })).toBeVisible();

	// Reconnect asks for the sign-in; a new token for the same account reconnects.
	github.addToken('SECRET-e2e-gh-sheet-renewed', { login: 'octo' });
	await panel(page).getByRole('button', { name: 'Reconnect' }).click();
	await expect(sheet(page)).toBeVisible();
	await expect(sheet(page).getByRole('heading', { name: 'Reconnect to GitHub' })).toBeVisible();
	await expect(body(page)).toContainText('GitHub no longer accepts your sign-in');
	await expect(body(page)).toContainText('octo/home');
	await tokenField(page).fill('SECRET-e2e-gh-sheet-renewed');
	await signIn(page).getByRole('button', { name: 'Sign in', exact: true }).click();
	await expect(sheet(page)).toBeHidden();
	await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 30_000 });
	expect(await whereIsToken(page, 'SECRET-e2e-gh-sheet-renewed')).toEqual([]);
});

test('Reconnect with the wrong account says so and keeps the sheet open', async ({
	page,
	github,
}) => {
	await openApp(page, SAMPLE);
	await openSheet(page, 'open-github');
	await signInWith(page);
	await pickRepo(page, 'octo/home');
	await page.locator('[data-folder="one"]').click();
	await goButton(page, 'open').click();
	await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 30_000 });
	github.expireToken(TOKEN);
	github.addToken('SECRET-e2e-gh-sheet-other', { login: 'someone-else' });
	github.seedRepo({ owner: 'someone-else', name: 'x', files: {} });
	await openPanel(page);
	await panel(page).getByRole('button', { name: 'Sync' }).click();
	await panel(page).getByRole('button', { name: 'Reconnect' }).click();
	await tokenField(page).fill('SECRET-e2e-gh-sheet-other');
	await signIn(page).getByRole('button', { name: 'Sign in', exact: true }).click();
	await expect(page.getByTestId('github-signin-problem')).toBeVisible();
	await expect(sheet(page)).toBeVisible();
	// Cancel leaves the plan as it was: not connected, nothing lost.
	await sheet(page).getByRole('button', { name: 'Close' }).click();
	await expect(sheet(page)).toBeHidden();
	await expect(chip(page)).toBeVisible();
});

for (const scheme of ['light', 'dark'] as const) {
	test(`axe finds nothing in the sheet's steps (${scheme})`, async ({ page }) => {
		await page.emulateMedia({ colorScheme: scheme });
		await openApp(page, SAMPLE);
		await openSheet(page, 'open-github');
		await axeClean(page, 'sign in');
		await signInWith(page);
		await axeClean(page, 'repositories');
		await pickRepo(page, 'octo/home');
		await axeClean(page, 'branch and folder');
		await typeFolder(page, 'a//b');
		await axeClean(page, 'a folder problem');
		await typeFolder(page, 'many');
		await goButton(page, 'open').click();
		await expect(page.getByTestId('github-which')).toBeVisible();
		await axeClean(page, 'which plan');
	});
}

test('the device flow shows a code and signs in, where the build has a relay', async ({
	page,
	github,
}, info) => {
	await openApp(page, SAMPLE);
	await openSheet(page, 'open-github');
	await expect(signIn(page)).not.toHaveAttribute('data-screen', 'loading');
	const hasRelay =
		(await signIn(page)
			.getByRole('button', { name: /Sign in with GitHub/ })
			.count()) > 0;
	test.skip(
		!hasRelay,
		'this build has no sign-in relay (PUBLIC_GITHUB_RELAY_ORIGIN, PUBLIC_GITHUB_APP_CLIENT_ID; T10)',
	);
	void info;
	await signIn(page)
		.getByRole('button', { name: /Sign in with GitHub/ })
		.click();
	const code = page.getByTestId('device-code');
	await expect.poll(() => github.device.flows[0]?.userCode ?? '').not.toBe('');
	await expect(code).toHaveText(github.device.flows[0]!.userCode);
	await expect(signIn(page).getByRole('link', { name: /Open GitHub/ })).toHaveAttribute(
		'href',
		'https://github.com/login/device',
	);
	await expect(signIn(page).getByRole('link', { name: /Open GitHub/ })).toHaveAttribute(
		'rel',
		/noopener/,
	);
	await expect(page.getByTestId('device-status')).toContainText('Waiting for you to approve');
	github.device.approve({ login: 'octo' });
	await expect(page.getByTestId('github-repos')).toBeVisible({ timeout: 30_000 });
	await expect(page.getByTestId('github-repos')).toContainText('Signed in as octo');
});
