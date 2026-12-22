// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the GitHub sync UI specs share (phase-4.md 13.2, 16.1; T14 part two): one three-file plan in
 * nested folders on the fake GitHub, a page signed in and opened on it through `?hooks=sync`
 * (T15's sign-in and repository pick are not built: sync-hook.ts), the calls the hook makes, and
 * the controls of the Sync panel and the Commit sheet. Edits go through the app's edit dispatcher
 * (the hook), everything the person would tap is tapped for real.
 */
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import type { FakeGitHub } from '../../fakes/github/fake-github';
import type { GitHubLocation } from '../../../src/lib/storage/types';
import type { SyncHook } from '../../../src/lib/sync/sync-hook';
import { expect } from './fixtures';
import { modKey } from './keys';

export const TOKEN_A = 'SECRET-e2e-sync-ui-a-41c9';
export const TOKEN_B = 'SECRET-e2e-sync-ui-b-7d02';
export const REPO = 'octo/plans';
export const DIR = 'plans/demo';

export const PLAN = [
	'project demo "Demo" 2027-01-04 +3m',
	'include "people/team.tji"',
	'task x "X" {',
	'  effort 3d',
	'  allocate dev',
	'}',
	'task t "T" {',
	'  effort 2d',
	'  allocate dev',
	'}',
	'include "work/phase1/tasks.tji"',
	'',
].join('\n');
export const TEAM = 'resource dev "Dev"\nresource qa "QA"\n';
export const TASKS =
	'task phase1 "Phase 1" {\n  task build "Build" {\n    effort 2d\n    allocate qa\n  }\n}\n';
export const FILES = {
	'plan.tjp': PLAN,
	'people/team.tji': TEAM,
	'work/phase1/tasks.tji': TASKS,
};

type W = { readonly __mainspringSync: SyncHook };

/** Calls the hook's method `name` in `page` with `args` (plain data both ways). */
export function call<K extends keyof SyncHook>(
	page: Page,
	name: K,
	...args: SyncHook[K] extends (...a: infer A) => unknown ? A : never
): Promise<SyncHook[K] extends (...a: never[]) => infer R ? Awaited<R> : never> {
	return page.evaluate(
		([n, a]) => {
			const h = (window as unknown as W).__mainspringSync as unknown as Record<
				string,
				(...x: unknown[]) => unknown
			>;
			return h[n]!(...a);
		},
		[name, args] as const,
	) as never;
}

/** Puts the plan on the fake: a three-file plan under `DIR`, and a token for each device. */
export function seed(github: FakeGitHub, tokens: readonly string[] = [TOKEN_A]): void {
	for (const t of tokens) github.addToken(t, { login: 'octo' });
	github.seedRepo({
		owner: 'octo',
		name: 'plans',
		files: Object.fromEntries(Object.entries(FILES).map(([p, t]) => [`${DIR}/${p}`, t])),
	});
}

/** Opens the plan from the fake on `page`, signed in with `token`, until it is saved. */
export async function openPlan(page: Page, token: string = TOKEN_A): Promise<GitHubLocation> {
	await page.goto('/app?hooks=sync');
	await page.waitForFunction(() => '__mainspringSync' in window);
	const account = await call(page, 'signInWithToken', token);
	expect(account).not.toBeNull();
	const loc: GitHubLocation = {
		kind: 'github',
		account: account!,
		owner: 'octo',
		repo: 'plans',
		branch: 'main',
		dir: DIR,
	};
	expect(await call(page, 'openGitHub', loc)).toBe(true);
	await expect.poll(() => call(page, 'ready'), { timeout: 30_000 }).toBe(true);
	await expect
		.poll(() => call(page, 'status').then((s) => s?.kind), { timeout: 30_000 })
		.toBe('saved');
	return loc;
}

export const edit = (page: Page, intent: unknown) => call(page, 'edit', intent as never);
export const kind = (page: Page) => call(page, 'status').then((s) => s?.kind ?? null);

/** The fake's files under the plan's folder, as text. */
export function remote(github: FakeGitHub): Record<string, string> {
	return Object.fromEntries(
		Object.entries(github.files(REPO, { dir: DIR })).map(([p, b]) => [p, b.toString('utf8')]),
	);
}

/** The status control, the panel and the Commit sheet. */
export const control = (page: Page): Locator => page.getByTestId('sync-status');
export const panel = (page: Page): Locator => page.getByTestId('sync-panel');
export const sheet = (page: Page): Locator => page.getByTestId('commit-sheet');

/** Opens the panel with a tap on the control (it opens on a press, a popover or a sheet). */
export async function openPanel(page: Page): Promise<void> {
	if (!(await panel(page).isVisible())) await control(page).click();
	await expect(panel(page)).toBeVisible();
	await expect(control(page)).toHaveAttribute('aria-expanded', 'true');
}

/** Closes the panel with Escape. */
export async function closePanel(page: Page): Promise<void> {
	await page.keyboard.press('Escape');
	await expect(panel(page)).toBeHidden();
	// The panel hides at once, but `aria-expanded` follows its `toggle` event, a task later. A resize
	// in that gap (a popover becoming a sheet) let the late close shut the next opening (Nightly).
	await expect(control(page)).toHaveAttribute('aria-expanded', 'false');
}

/** Opens the Commit sheet from the panel's Commit… button, as a person does. */
export async function openCommit(page: Page): Promise<void> {
	await openPanel(page);
	await panel(page).getByRole('button', { name: 'Commit and push…' }).click();
	await expect(sheet(page)).toBeVisible();
}

/**
 * Loads the lazy parts of the sync UI (the panel, the Commit sheet and the Ctrl+S module) while the
 * page is online, as the service worker's precache will (T11), so that a test can go offline after.
 */
export async function warm(page: Page): Promise<void> {
	await openPanel(page);
	await closePanel(page);
	await page.keyboard.press(`${await modKey(page)}+s`);
	await expect(sheet(page)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(sheet(page)).toBeHidden();
}

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** axe finds nothing in the control and in what is open (the panel, the Commit sheet, a past version's bar). */
export async function axeClean(page: Page, what: string): Promise<void> {
	const r = await new AxeBuilder({ page })
		.include('[data-testid="sync-status"]')
		.include('[data-testid="sync-panel"]')
		.include('[data-testid="commit-sheet"]')
		.include('[data-testid="version-bar"]')
		.include('[data-testid="version-changes"]')
		.withTags(TAGS)
		.analyze();
	expect(
		r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
		what,
	).toEqual([]);
}
