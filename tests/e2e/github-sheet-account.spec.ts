// SPDX-License-Identifier: GPL-2.0-or-later
// The GitHub account side of the sheet (phase-4.md 7.3, 10.1, 29; T15), on desktop, Pixel 7 and iPhone 14,
// against the fake GitHub: Sign out takes the account off this device; a session-only sign-in is gone after
// a reload; Reconnect after a revoked token leads to signing in again, as the plan's account, and the plan
// syncs; another account does not reconnect it; the device flow shows a code and signs in where the build
// has a relay (it skips itself in a build without one: github-sheet.spec.ts has the rest).
import type { Page } from '@playwright/test';
import { expect, test } from './lib/fixtures';
import {
	TOKEN,
	body,
	goButton,
	openSheet,
	pickRepo,
	seed,
	sheet,
	signIn,
	signInWith,
	tokenField,
	whereIsToken,
} from './lib/github-ui';
import { asProjectDevice, chip } from './lib/plan-chooser';
import { READY_TIMEOUT_MS, openApp } from './lib/text-mode';
import { control, openPanel, panel } from './lib/sync-rig';

test.setTimeout(READY_TIMEOUT_MS * 2 + 90_000);

const SAMPLE = 'ui-basic';

test.beforeEach(async ({ page, github }, info) => {
	await asProjectDevice(page, info);
	seed(github);
});

/** The token form: the first screen, or one press on in a build with a sign-in relay. */
async function toTokenForm(page: Page): Promise<void> {
	await expect(signIn(page)).toHaveAttribute('data-screen', /^(token|choose)$/);
	const token = signIn(page).locator('[data-action="token"]');
	if ((await token.count()) > 0) await token.click();
}

test('Sign out takes the account off this device', async ({ page }) => {
	await openApp(page, SAMPLE);
	await openSheet(page, 'open-github');
	await signInWith(page);
	await page.getByRole('button', { name: 'Switch account' }).click();
	await expect(signIn(page)).toHaveAttribute('data-screen', 'accounts');
	await expect(signIn(page).getByRole('button', { name: 'Continue as octo' })).toBeVisible();
	await signIn(page).getByRole('button', { name: 'Sign out octo' }).click();
	await expect(signIn(page)).toHaveAttribute('data-screen', /^(token|choose)$/);
	await expect(signIn(page).getByRole('button', { name: 'Continue as octo' })).toHaveCount(0);
	// Still signed out after a reload.
	await page.reload();
	await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
		timeout: READY_TIMEOUT_MS,
	});
	await openSheet(page, 'open-github');
	await expect(signIn(page)).toHaveAttribute('data-screen', /^(token|choose)$/);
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
	await expect(signIn(page)).toHaveAttribute('data-screen', /^(token|choose)$/);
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
	await expect(body(page)).toContainText('GitHub no longer accepts the sign-in of octo');
	await expect(body(page)).toContainText('octo/home');
	// The account that must sign in is named (N3).
	await expect(body(page)).toContainText('Sign in as octo');
	await toTokenForm(page);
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
	// Another account that can read and write octo/home (a collaborator): it signs in, but is not the plan's.
	github.addToken('SECRET-e2e-gh-sheet-other', { login: 'someone-else', repos: ['octo/home'] });
	await openPanel(page);
	await panel(page).getByRole('button', { name: 'Sync' }).click();
	await panel(page).getByRole('button', { name: 'Reconnect' }).click();
	await toTokenForm(page);
	await tokenField(page).fill('SECRET-e2e-gh-sheet-other');
	await signIn(page).getByRole('button', { name: 'Sign in', exact: true }).click();
	// The token is valid and reaches octo/home, but it is someone-else's: not the plan's account (L4).
	await expect(page.getByTestId('github-signin-problem')).toContainText(
		'That was someone-else, which is not the account this plan was opened with',
	);
	await expect(sheet(page)).toBeVisible();
	// Cancel leaves the plan as it was: not connected, nothing lost.
	await sheet(page).getByRole('button', { name: 'Close' }).click();
	await expect(sheet(page)).toBeHidden();
	await expect(chip(page)).toBeVisible();
});

test('signing in on GitHub’s own page comes back to the same step, where the build has a relay', async ({
	page,
	github,
}, info) => {
	github.device.web = true;
	// GitHub's page: the person approves, and is sent back to the app.
	const asked: string[] = [];
	await page.route('https://github.com/login/oauth/authorize?*', async (route) => {
		asked.push(route.request().url());
		const deny = asked.length === 1;
		const to = github.device.authorize(route.request().url(), { login: 'octo', deny });
		// A page that goes on, as WebKit fulfils no redirect.
		await route.fulfill({
			contentType: 'text/html',
			body: `<script>location.replace(${JSON.stringify(to)})</script>`,
		});
	});
	await openApp(page, SAMPLE);
	// GitHub sends the person to the page's full address, /app/ (the callback address).
	const before = page.url().replace(/\/app(?=\?|$)/, '/app/');
	await openSheet(page, 'open-github');
	await expect(signIn(page)).not.toHaveAttribute('data-screen', 'loading');
	const go = signIn(page).locator('[data-action="device"]');
	test.skip((await go.count()) === 0, 'this build has no sign-in relay (T10)');
	await expect(go).toContainText('come straight back');
	await expect(signIn(page).locator('[data-action="code"]')).toBeVisible();
	if (process.env['DETAIL_SHOTS'])
		await page.screenshot({
			path: `${process.env['DETAIL_SHOTS']}/web-signin-${info.project.name}.png`,
		});
	// Refused on GitHub: back in the app, with what happened and the ways to try again.
	await go.click();
	await expect(page.getByTestId('github-signin-problem')).toContainText('was refused', {
		timeout: 60_000,
	});
	expect(page.url()).toBe(before);
	// Approved: the sheet goes on at the repositories, and the address shows nothing of it.
	await go.click();
	await expect(page.getByTestId('github-repos')).toContainText('Signed in as octo', {
		timeout: 60_000,
	});
	expect(page.url()).toBe(before);
	expect(asked).toHaveLength(2);
	expect(asked[1]).toContain('code_challenge_method=S256');
	expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
	expect(github.requestsOf('deviceCode')).toHaveLength(0);
});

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
	// Where the build names the app: the way to GitHub's page that gives it more repositories.
	const install = page.locator('[data-action="install-github"]');
	if ((await install.count()) > 0)
		await expect(install).toHaveAttribute(
			'href',
			/^https:\/\/github\.com\/apps\/[a-z0-9-]+\/installations\/new$/,
		);
});
