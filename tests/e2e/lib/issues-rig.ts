// SPDX-License-Identifier: GPL-2.0-or-later
/** What the specs of Issues share (issues.spec, issue-plan.spec): a few issues on the fake, and the way to them. */
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page, TestInfo } from '@playwright/test';
import type { FakeGitHub } from '../../fakes/github/fake-github';
import { strings } from '../../../src/lib/strings';
import { issueStrings as S } from '../../../src/lib/strings-issues';
import { workStrings as W } from '../../../src/lib/strings-work';
import { expect } from './fixtures';
import { phone, press } from './new-file-rig';
import { openPlan, REPO, seed } from './sync-rig';
import { READY_TIMEOUT_MS } from './text-mode';

export const view = (page: Page): Locator => page.getByTestId('issues');
export const row = (page: Page, n: number): Locator => view(page).locator(`[data-card="${n}"]`);
export const head = (page: Page, n: number): Locator => row(page, n).locator('.head');
export const group = (page: Page, id: string): Locator =>
	view(page).locator(`[data-group="${id}"]`);
export const asked = (github: FakeGitHub): string[] =>
	github.requests
		.map((r) => r.endpoint ?? '')
		.filter((e) => /issue|label|assignee|^repo$/i.test(e));

export function seedIssues(github: FakeGitHub): void {
	seed(github);
	github.setAssignable(REPO, ['octo', 'ana-dev', 'ben']);
	// Oldest first: the list shows the last changed first.
	github.addIssue(REPO, { title: 'Old printer driver', closed: true });
	github.addIssue(REPO, {
		title: 'Fix the login page',
		body: 'The button is <b>hidden</b> on small screens.\n\n- [ ] check on a phone',
		labels: ['bug'],
	});
	github.addIssue(REPO, {
		title: 'Write the release notes',
		assignees: ['ana-dev'],
		labels: ['In Progress', 'docs'],
	});
	github.addIssue(REPO, { title: 'A pull request', pullRequest: true });
	github.addIssue(REPO, { title: 'Order new badges', assignees: ['octo'] });
}
export async function openWork(page: Page, info: TestInfo): Promise<void> {
	await openPlan(page);
	if (phone(info)) await page.locator('#tab-work').tap();
	else {
		await page.getByRole('group', { name: strings.view.label }).getByRole('button').last().click();
		// The view switcher is a row of choices, or a select where the toolbar is narrow.
		const row = page.locator('[data-choice="work"]').filter({ visible: true });
		const select = page.locator('[data-view-switcher] select').filter({ visible: true });
		await expect(row.or(select)).toBeVisible();
		if (await row.isVisible()) await row.click();
		else await select.selectOption('work');
	}
	await expect(page.getByTestId('work-view')).toBeVisible({ timeout: READY_TIMEOUT_MS });
}
export const segment = (page: Page, info: TestInfo, name: string): Locator =>
	phone(info)
		? page.getByTestId('work-view').getByRole('tab', { name })
		: page.getByTestId('work-slot').getByRole('radio', { name });
export async function openIssues(page: Page, info: TestInfo): Promise<void> {
	await openWork(page, info);
	await press(info, segment(page, info, W.segment.issues));
	await expect(view(page)).toBeVisible();
}
export async function asBoard(page: Page, info: TestInfo): Promise<void> {
	if (phone(info)) await page.getByRole('button', { name: S.toBoard }).tap();
	else {
		const layout = page.getByRole('radiogroup', { name: S.layout });
		await layout.getByRole('radio', { name: S.layouts.board }).click();
	}
	await expect(view(page).locator('.columns')).toBeVisible();
}
export async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['DETAIL_SHOTS'];
	if (dir) await page.screenshot({ path: `${dir}/issues-${name}-${info.project.name}.png` });
}
export async function axe(page: Page): Promise<void> {
	// A colour on its way to another one (the tab just pressed) is not what axe should measure.
	await page
		.getByTestId('work-slot')
		.evaluate((el) =>
			Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => null))),
		);
	const r = await new AxeBuilder({ page }).include('[data-testid="work-slot"]').analyze();
	expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}
