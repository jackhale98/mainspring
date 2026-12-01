// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The controls of the conflict view for the specs (phase-4.md 8.3; T16): open it from the Sync panel as
 * a person does, find a group, choose, apply, commit the merge, and check it with axe. What a spec
 * taps is tapped for real; the plan and the other side are the rig's (conflict-rig.ts, sync-rig.ts).
 */
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import type { FakeGitHub } from '../../fakes/github/fake-github';
import { expect } from './fixtures';
import { control, kind, openPanel, panel, remote, sheet } from './sync-rig';

export const view = (page: Page): Locator => page.getByTestId('conflict-view');

/** Opens the view from the panel's "Resolve N conflicts…", as a person does. */
export async function openView(page: Page): Promise<void> {
	await openPanel(page);
	await panel(page)
		.getByRole('button', { name: /^Resolve \d+ conflicts?…$/ })
		.click();
	await expect(view(page)).toBeVisible();
	await expect(view(page).getByTestId('conflict-header')).toBeFocused();
}

/** Makes a conflict by syncing the page (the hook: what the panel's Sync does), and waits for it. */
export async function syncToConflict(page: Page, call: () => Promise<unknown>): Promise<void> {
	await call();
	await expect.poll(() => kind(page), { timeout: 60_000 }).toBe('conflict');
}

/** A group by its words (the task's name, the file's path) and, to tell two apart, its kind. */
export const group = (page: Page, text: string | RegExp, kindOf?: string): Locator => {
	const all = kindOf
		? view(page).locator(`[data-testid="conflict-group"][data-kind="${kindOf}"]`)
		: view(page).getByTestId('conflict-group');
	return all.filter({ hasText: text });
};

/** Chooses `label` (Keep mine, Take theirs, Keep both, Edit…) in `where`; the radio is checked after. */
export async function choose(where: Locator, label: string, index = 0): Promise<void> {
	const radio = where.getByRole('radio', { name: label, exact: true }).nth(index);
	await radio.check();
	await expect(radio).toBeChecked();
}

/** The text typed in `where`'s Edit… field, replacing what it starts with. */
export async function typeEdit(where: Locator, text: string, index = 0): Promise<void> {
	const field = where.getByLabel('Your text').nth(index);
	await field.fill(text);
	await expect(field).toHaveValue(text);
}

export const apply = (page: Page): Locator => view(page).getByTestId('conflict-apply');

/** Presses Apply and waits for the result view (the merge is applied and the engine has checked it). */
export async function applyToDone(page: Page): Promise<Locator> {
	await expect(apply(page)).not.toHaveAttribute('aria-disabled', 'true');
	await apply(page).click();
	const done = view(page).getByTestId('conflict-done');
	await expect(done).toBeVisible({ timeout: 90_000 });
	return done;
}

/** "Commit merge" in the result, then Commit in the sheet it opens; waits until the commit is saved. */
export async function commitMerge(page: Page): Promise<void> {
	await view(page).getByTestId('conflict-commit').click();
	await expect(view(page)).toBeHidden();
	await expect(sheet(page)).toBeVisible();
	await expect(sheet(page).getByRole('heading', { name: 'Commit the merge' })).toBeVisible();
	await expect(sheet(page).getByTestId('commit-check')).toHaveText('The plan schedules.');
	await sheet(page).getByTestId('commit-button').click();
	await expect(sheet(page)).toBeHidden();
	await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 60_000 });
}

/** The fake's plan folder as text: what a commit left on GitHub. */
export const onGitHub = (github: FakeGitHub): Record<string, string> => remote(github);

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** axe finds nothing in the conflict view as it is now. */
export async function axeView(page: Page, what: string): Promise<void> {
	const r = await new AxeBuilder({ page })
		.include('[data-testid="conflict-view"]')
		.withTags(TAGS)
		.analyze();
	expect(
		r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
		what,
	).toEqual([]);
}
