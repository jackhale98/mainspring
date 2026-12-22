// SPDX-License-Identifier: GPL-2.0-or-later
// Issues beside the plan's tasks (phase-5.md, release 2; ADR-0021), against the fake GitHub, on the desktop, the
// Pixel 7 and the iPhone 14: nothing is asked before it is opened; adding, assigning, moving, renaming and
// closing in the list and on the board reach GitHub and no other label; what shows offline, without the
// permission, with issues turned off, and when GitHub drops a person. With DETAIL_SHOTS=<folder> it writes the pictures.
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page, TestInfo } from '@playwright/test';
import type { FakeGitHub } from '../fakes/github/fake-github';
import { strings } from '../../src/lib/strings';
import { issueStrings as S } from '../../src/lib/strings-issues';
import { workStrings as W } from '../../src/lib/strings-work';
import { expect, test } from './lib/fixtures';
import { Rig } from './lib/gantt-rig';
import { phone, press } from './lib/new-file-rig';
import { call, edit, openPlan, remote, REPO, seed, TOKEN_A } from './lib/sync-rig';
import { READY_TIMEOUT_MS } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 2 + 60_000);
test.use({ actionTimeout: 15_000 });

const view = (page: Page): Locator => page.getByTestId('issues');
const row = (page: Page, n: number): Locator => view(page).locator(`[data-card="${n}"]`);
const head = (page: Page, n: number): Locator => row(page, n).locator('.head');
const group = (page: Page, id: string): Locator => view(page).locator(`[data-group="${id}"]`);
const asked = (github: FakeGitHub): string[] =>
	github.requests
		.map((r) => r.endpoint ?? '')
		.filter((e) => /issue|label|assignee|^repo$/i.test(e));

function seedIssues(github: FakeGitHub): void {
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
async function openWork(page: Page, info: TestInfo): Promise<void> {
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
const segment = (page: Page, info: TestInfo, name: string): Locator =>
	phone(info)
		? page.getByTestId('work-view').getByRole('tab', { name })
		: page.getByTestId('work-slot').getByRole('radio', { name });
async function openIssues(page: Page, info: TestInfo): Promise<void> {
	await openWork(page, info);
	await press(info, segment(page, info, W.segment.issues));
	await expect(view(page)).toBeVisible();
}
async function asBoard(page: Page, info: TestInfo): Promise<void> {
	if (phone(info)) await page.getByRole('button', { name: S.toBoard }).tap();
	else {
		const layout = page.getByRole('radiogroup', { name: S.layout });
		await layout.getByRole('radio', { name: S.layouts.board }).click();
	}
	await expect(view(page).locator('.columns')).toBeVisible();
}
async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['DETAIL_SHOTS'];
	if (dir) await page.screenshot({ path: `${dir}/issues-${name}-${info.project.name}.png` });
}
async function axe(page: Page): Promise<void> {
	const r = await new AxeBuilder({ page }).include('[data-testid="work-slot"]').analyze();
	expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}

test('the list: nothing is asked before it opens; add, assign, start, rename and close', async ({
	page,
	github,
}, info) => {
	seedIssues(github);
	await openWork(page, info);
	expect(asked(github)).toEqual([]);
	await press(info, segment(page, info, W.segment.issues));
	await expect(group(page, 'doing').locator('[data-card]')).toHaveCount(1);
	await expect(group(page, 'todo').locator('[data-card]')).toHaveCount(2);
	await expect(view(page)).not.toContainText('A pull request');
	await shot(page, info, 'list');
	await axe(page);

	// Opened in place, its text as it is written.
	await press(info, head(page, 2));
	await expect(row(page, 2)).toContainText('The button is <b>hidden</b>');
	await shot(page, info, 'open');
	await axe(page);
	await row(page, 2).getByLabel(S.addPerson).selectOption('ben');
	await expect.poll(() => github.issue(REPO, 2).assignees).toEqual(['ben']);
	await press(info, row(page, 2).getByRole('button', { name: S.rename }));
	await row(page, 2).getByLabel(S.title).fill('Fix the login page on phones');
	await page.keyboard.press('Enter');
	await expect.poll(() => github.issue(REPO, 2).title).toBe('Fix the login page on phones');
	await press(info, row(page, 2).locator('[data-act="doing"]'));
	await expect(group(page, 'doing').locator('[data-card="2"]')).toBeVisible();
	// The repository's own spelling of the label, and its others are left alone.
	await expect.poll(() => github.issue(REPO, 2).labels).toEqual(['bug', 'In Progress']);
	await press(info, row(page, 2).locator('[data-act="done"]'));
	await expect.poll(() => github.issue(REPO, 2).state).toBe('closed');
	await expect.poll(() => github.issue(REPO, 2).labels).toEqual(['bug']);

	// New, in place, twice in a row.
	await press(info, view(page).getByRole('button', { name: S.new.open }));
	const form = page.getByTestId('new-issue');
	await form.getByLabel(S.new.assign).selectOption('octo');
	await form.getByLabel(S.new.title).fill('Book the room');
	await shot(page, info, 'new');
	await axe(page);
	await page.keyboard.press('Enter');
	await expect(group(page, 'todo')).toContainText('Book the room');
	await expect(form.getByLabel(S.new.title)).toHaveValue('');
	await expect(form.getByLabel(S.new.title)).toBeFocused();
	expect(github.issues(REPO).at(-1)).toMatchObject({ title: 'Book the room', assignees: ['octo'] });
	await page.keyboard.press('Escape');
	await expect(form).toBeHidden();
	await expect(view(page).getByRole('button', { name: S.new.open })).toBeFocused();
	// The plan was not touched.
	await expect(page.getByTestId('sync-status')).toHaveAttribute('data-kind', 'saved');
});

test('the board: a dragged card opens, starts and closes the issue, and it is remembered', async ({
	page,
	github,
}, info) => {
	seedIssues(github);
	await openIssues(page, info);
	await asBoard(page, info);
	await expect(group(page, 'todo').locator('[data-card]')).toHaveCount(2);
	await shot(page, info, 'board');
	await axe(page);
	const from = (await head(page, 5).boundingBox())!;
	const at = { x: from.x + 60, y: from.y + 20 };
	const rig = new Rig(page, info);
	const wide = page.viewportSize()!.width;
	const over = async (): Promise<void> => {
		await expect(page.locator('section.over')).toHaveAttribute('data-group', 'done');
		await shot(page, info, 'drag');
	};
	if (phone(info)) {
		await rig.drag(at, { x: wide - 14, y: at.y + 10 }, { hold: rig.hold, pause: over });
	} else {
		const done = (await group(page, 'done').boundingBox())!;
		await rig.drag(at, { x: done.x + 80, y: done.y + 120 }, { pause: over });
	}
	await expect(group(page, 'done').locator('[data-card="5"]')).toBeVisible();
	await expect.poll(() => github.issue(REPO, 5).state).toBe('closed');
	// Back with the keys: In progress puts the label on, Not started takes it off.
	await head(page, 5).focus();
	await page.keyboard.press('Shift+ArrowLeft');
	await expect.poll(() => github.issue(REPO, 5).labels).toEqual(['In Progress']);
	// The label goes on first, so a reopened issue is never without it.
	await expect.poll(() => github.issue(REPO, 5).state).toBe('open');
	await page.keyboard.press('Shift+ArrowLeft');
	await expect.poll(() => github.issue(REPO, 5).labels).toEqual([]);
	await expect(group(page, 'todo').locator('[data-card="5"]')).toBeVisible();
	// On a phone the column stays, and the focus with it (as for the plan's tasks).
	if (!phone(info)) await expect(head(page, 5)).toBeFocused();
	// The part and its layout are remembered.
	await page.reload();
	if (phone(info)) await page.locator('#tab-work').tap();
	await expect(view(page).locator('.columns')).toBeVisible({ timeout: READY_TIMEOUT_MS });
});

test('offline the last list shows with its time, and changes wait for a connection', async ({
	page,
	github,
	context,
}, info) => {
	seedIssues(github);
	await openIssues(page, info);
	await expect(row(page, 5)).toBeVisible();
	await context.setOffline(true);
	github.setOffline(true);
	await expect(view(page)).toContainText('You are offline. These are the issues as of');
	await press(info, head(page, 5));
	const start = row(page, 5).locator('[data-act="doing"]');
	await expect(start).toHaveAttribute('aria-disabled', 'true');
	await expect(start).toHaveAccessibleDescription(new RegExp(S.needsConnection));
	await shot(page, info, 'offline');
	await axe(page);
	const before = asked(github).length;
	await start.click({ force: true });
	expect(asked(github).length).toBe(before);
	github.setOffline(false);
	await context.setOffline(false);
	await expect(start).not.toHaveAttribute('aria-disabled');
	await press(info, start);
	await expect.poll(() => github.issue(REPO, 5).labels).toEqual(['In Progress']);
});

test('without the permission it says what to do, and the plan works', async ({
	page,
	github,
}, info) => {
	seedIssues(github);
	github.tokens.get(TOKEN_A)!.issues = 'none';
	await openIssues(page, info);
	await expect(view(page)).toContainText(S.permission.token);
	await expect(view(page)).toContainText(S.permission.safe);
	await shot(page, info, 'permission');
	await axe(page);
	// The plan is changed and saved as ever.
	const effort = { type: 'setAttr', task: 'x', attr: 'effort', value: '9d' };
	expect(await edit(page, effort)).toBe('applied');
	expect(await call(page, 'save')).toMatchObject({ kind: 'synced' });
	expect(Object.values(remote(github)).join('\n')).toContain('effort 9d');
	github.tokens.get(TOKEN_A)!.issues = 'write';
	await press(info, view(page).getByRole('button', { name: S.retry }));
	await expect(row(page, 5)).toBeVisible();

	// Turned off by the repository.
	github.setIssuesEnabled(REPO, false);
	await press(info, page.getByRole('button', { name: S.refresh }));
	await expect(view(page)).toContainText(S.off);
});

test('a person GitHub does not assign is said, and a refused move goes back', async ({
	page,
	github,
}, info) => {
	seedIssues(github);
	await openIssues(page, info);
	await press(info, head(page, 5));
	// Ben has left the repository since the list was read.
	github.setAssignable(REPO, ['octo', 'ana-dev']);
	await row(page, 5).getByLabel(S.addPerson).selectOption('ben');
	await expect(view(page).getByRole('alert')).toContainText(S.dropped(['ben']));
	await expect(row(page, 5).locator('.login')).toHaveText([S.me('octo')]);
	await shot(page, info, 'dropped');
	await axe(page);
	github.failNext({ endpoint: 'updateIssue', status: 403 });
	await press(info, row(page, 5).locator('[data-act="done"]'));
	await expect(view(page).getByRole('alert')).toContainText(S.failed.update(5));
	await expect(group(page, 'todo').locator('[data-card="5"]')).toBeVisible();
	expect(github.issue(REPO, 5).state).toBe('open');
});
