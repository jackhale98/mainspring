// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the GitHub sheet specs share (phase-4.md 7.3, 11.1, 13.2; T15): the fake GitHub with a few
 * repositories, and the controls of the sheet as a person taps them: Open from GitHub… and Save to
 * GitHub… from the plan chooser, "Use a token instead" and the token field, the repository list, the
 * branch and folder step, and "which plan?". Nothing here calls the app through a hook: the sign-in
 * and the pick are the real views (T15), on the fake GitHub through `installFakeGitHub`.
 */
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import type { FakeGitHub } from '../../fakes/github/fake-github';
import { expect } from './fixtures';
import { pressFileButton } from './plan-chooser';

/** Not a GitHub token shape, so the secret scan never sees it. */
export const TOKEN = 'SECRET-e2e-gh-sheet-3f6a91';
export const PLAN =
	'project p "P" 2027-01-04 +3m\nresource r "R"\ntask t "T" {\n  effort 3d\n  allocate r\n}\n';
export const OTHER =
	'project q "Q" 2027-01-04 +3m\nresource r "R"\ntask u "U" {\n  effort 2d\n  allocate r\n}\n';

/** Repositories of one account: plans in two folders, an archived one and an empty one. */
export function seed(github: FakeGitHub, token: string = TOKEN): void {
	github.addToken(token, { login: 'octo' });
	github.seedRepo({
		owner: 'octo',
		name: 'home',
		files: {
			'README.md': '# home\n',
			'one/plan.tjp': PLAN,
			'many/alpha.tjp': PLAN,
			'many/beta.tjp': OTHER,
			'many/parts/team.tji': 'resource r "R"\n',
		},
	});
	github.seedRepo({ owner: 'octo', name: 'old', archived: true, files: { 'plan.tjp': PLAN } });
	github.seedRepo({ owner: 'octo', name: 'void', empty: true });
}

export const sheet = (page: Page): Locator => page.getByTestId('github-sheet');
export const body = (page: Page): Locator => page.getByTestId('github-body');
export const signIn = (page: Page): Locator => page.getByTestId('github-signin');
export const tokenField = (page: Page): Locator =>
	signIn(page).getByLabel('Fine-grained token', { exact: true });
export const repoRow = (page: Page, fullName: string): Locator =>
	page.locator(`[data-testid="github-repos"] [data-repo="${fullName}"]`);
export const folderField = (page: Page): Locator =>
	page.getByTestId('github-place').getByLabel('Folder', { exact: true });

/** The chooser's GitHub row is pressed, as a person opens the sheet. */
export async function openSheet(
	page: Page,
	action: 'open-github' | 'save-to-github',
): Promise<void> {
	await pressFileButton(page, action);
	await expect(sheet(page)).toBeVisible();
}

/** Pastes `token` and signs in; the step after the sign-in is the repository list. */
export async function signInWith(page: Page, token: string = TOKEN): Promise<void> {
	await expect(signIn(page)).toBeVisible();
	await expect(signIn(page)).not.toHaveAttribute('data-screen', 'loading');
	if ((await signIn(page).getAttribute('data-screen')) !== 'token') {
		await signIn(page).getByRole('button', { name: 'Use a token instead' }).click();
	}
	await tokenField(page).fill(token);
	await signIn(page).getByRole('button', { name: 'Sign in', exact: true }).click();
	await expect(page.getByTestId('github-repos')).toBeVisible();
}

/** Picks a repository from the list; the branch and folder step follows. */
export async function pickRepo(page: Page, fullName: string): Promise<void> {
	await repoRow(page, fullName).click();
	await expect(page.getByTestId('github-place')).toBeVisible();
}

/** Sets the folder field, as typed. */
export async function typeFolder(page: Page, dir: string): Promise<void> {
	await folderField(page).fill(dir);
}

/** The Open or Save button of the folder step. */
export const goButton = (page: Page, action: 'open' | 'save'): Locator =>
	page.getByTestId('github-place').locator(`button[data-action="${action}"]`);

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** axe finds nothing in the sheet as it is now. */
export async function axeClean(page: Page, what: string): Promise<void> {
	const r = await new AxeBuilder({ page })
		.include('[data-testid="github-sheet"]')
		.withTags(TAGS)
		.analyze();
	expect(
		r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
		what,
	).toEqual([]);
}

/**
 * Where a token could be found on the page: its text and attributes, every field's value, the
 * storage a page keeps text in (except the credential store in IndexedDB, which is where it belongs),
 * and the address. Resolves to what was found.
 */
export async function whereIsToken(page: Page, token: string): Promise<string[]> {
	return page.evaluate((t) => {
		const found: string[] = [];
		const html = document.documentElement.outerHTML;
		if (html.includes(t)) found.push('document');
		for (const el of document.querySelectorAll('input, textarea')) {
			if ((el as HTMLInputElement).value.includes(t)) found.push(`field ${el.id || el.tagName}`);
		}
		if (document.body.innerText.includes(t)) found.push('text');
		for (const k of Object.keys(localStorage)) {
			if (k.includes(t) || (localStorage.getItem(k) ?? '').includes(t))
				found.push(`localStorage ${k}`);
		}
		for (const k of Object.keys(sessionStorage)) {
			if (k.includes(t) || (sessionStorage.getItem(k) ?? '').includes(t))
				found.push(`sessionStorage ${k}`);
		}
		if (location.href.includes(t)) found.push('url');
		return found;
	}, token);
}

/** What the page logged: the console and uncaught errors, to look for a token in. */
export function watchConsole(page: Page): string[] {
	const seen: string[] = [];
	page.on('console', (m) => seen.push(`${m.type()}: ${m.text()}`));
	page.on('pageerror', (e) => seen.push(`pageerror: ${e.message}`));
	return seen;
}
