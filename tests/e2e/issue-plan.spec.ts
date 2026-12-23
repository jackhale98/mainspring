// SPDX-License-Identifier: GPL-2.0-or-later
// Issues and the plan (phase-5.md, release 3), against the fake GitHub, on the desktop, the Pixel 7 and the
// iPhone 14: an issue becomes a task in one edit that one Undo takes back; it is in the plan once and leads to
// its task; whose login it is is remembered; a finished task offers to close its issue in the commit. With
// DETAIL_SHOTS=<folder> it writes the pictures.
import type { Page, TestInfo } from '@playwright/test';
import type { FakeGitHub } from '../fakes/github/fake-github';
import { detailStrings as D } from '../../src/lib/strings-details';
import { strings } from '../../src/lib/strings';
import { issueStrings } from '../../src/lib/strings-issues';
import { openSection } from './lib/details-rig';
import { expect, test } from './lib/fixtures';
import { axe, head, openIssues, row, shot, view } from './lib/issues-rig';
import { phone, press } from './lib/new-file-rig';
import { openPerson } from './lib/resources-rig';
import { axeClean, call, DIR, edit, FILES, openCommit, REPO, sheet, TOKEN_A } from './lib/sync-rig';
import { READY_TIMEOUT_MS } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 2 + 60_000);
test.use({ actionTimeout: 15_000 });

const S = issueStrings.plan;
/** A plan under way: a month in. */
function seedPlan(github: FakeGitHub): void {
	github.addToken(TOKEN_A, { login: 'octo' });
	const head = 'project demo "Demo" 2027-01-04 +3m';
	const files = {
		...FILES,
		'plan.tjp': FILES['plan.tjp'].replace(head, `${head} {\n  now 2027-02-01\n}`),
	};
	github.seedRepo({
		owner: 'octo',
		name: 'plans',
		files: Object.fromEntries(Object.entries(files).map(([p, t]) => [`${DIR}/${p}`, t])),
	});
	github.setAssignable(REPO, ['octo', 'dev-1']);
	github.addIssue(REPO, { title: 'Fix the login page', assignees: ['dev-1'], labels: ['bug'] });
	github.addIssue(REPO, { title: 'Order new badges', assignees: ['dev-1'] });
	github.addIssue(REPO, { title: 'Show ${total} in the header' });
}
const text = (page: Page): Promise<string> =>
	call(page, 'texts').then((t) => Object.values(t).join('\n'));
const form = (page: Page) => page.getByTestId('add-to-plan');
const inPlan = (page: Page, n: number) => row(page, n).locator('.task');
async function openForm(page: Page, info: TestInfo, n: number): Promise<void> {
	if ((await row(page, n).locator('.more').count()) === 0) await press(info, head(page, n));
	await press(info, row(page, n).getByRole('button', { name: S.add }));
	await expect(form(page).getByLabel(S.size, { exact: true })).toBeFocused();
}
const schedules = (page: Page): Promise<boolean | undefined> =>
	call(page, 'checked').then((c) => c?.ok);

test('an issue becomes a task in one edit, once, and leads to it; one Undo takes it back', async ({
	page,
	github,
}, info) => {
	seedPlan(github);
	await openIssues(page, info);
	const before = await text(page);
	await press(info, head(page, 1));
	await shot(page, info, 'plan-offer');
	await openForm(page, info, 1);
	// Escape leaves the form, and the focus is on its button.
	await page.keyboard.press('Escape');
	await expect(form(page)).toBeHidden();
	await expect(row(page, 1).getByRole('button', { name: S.add })).toBeFocused();
	await page.keyboard.press('Enter');

	const size = form(page).getByLabel(S.size, { exact: true });
	await size.fill('');
	await page.keyboard.press('Enter');
	await expect(form(page).getByRole('alert')).toHaveText(S.sizeHint);
	await size.fill('2');
	await form(page).getByLabel(S.person).selectOption('dev');
	await form(page).getByLabel(S.where).selectOption('phase1');
	await expect(form(page).getByLabel(S.from)).toHaveValue('2027-02-01');
	await shot(page, info, 'plan-form');
	await axe(page);
	await press(info, form(page).getByRole('button', { name: S.save }));

	await expect(inPlan(page, 1)).toBeVisible();
	await expect(inPlan(page, 1)).toBeFocused();
	await expect(row(page, 1).locator('.linked')).toHaveText(S.linked);
	await expect(row(page, 1).getByRole('button', { name: S.add })).toHaveCount(0);
	await shot(page, info, 'plan-linked');
	await axe(page);
	const after = await text(page);
	expect(after).toContain('  extend task { reference Issue "Issue" }\n');
	expect(after).toContain(
		[
			'  task fix_the_login_page "Fix the login page" {',
			'    Issue "https://github.com/octo/plans/issues/1" { label "#1" }',
			'    start 2027-02-01',
			'    effort 2d',
			'    allocate dev',
			'  }',
		].join('\n'),
	);
	expect(await schedules(page)).toBe(true);
	// The issue itself was not touched.
	expect(github.issue(REPO, 1)).toMatchObject({ state: 'open', assignees: ['dev-1'] });

	// Its task, with the issue among its details.
	await press(info, inPlan(page, 1));
	const details = phone(info)
		? page.getByRole('dialog', { name: 'Task details' })
		: page.getByTestId('inspector');
	await expect(details).toContainText('#1');
	if (phone(info)) await press(info, details.locator('[data-detail="issue"] summary'));
	else await openSection(details, 'more');
	await expect(details.getByLabel(D.label.issue, { exact: true }).last()).toHaveValue('#1');
	await expect(details.getByRole('link', { name: D.issueOpen(1) })).toHaveAttribute(
		'href',
		'https://github.com/octo/plans/issues/1',
	);
	await shot(page, info, 'plan-details');

	// Another issue instead, by its number; an edit of its own.
	const field = details.getByLabel(D.label.issue, { exact: true }).last();
	await field.fill('the badges');
	await field.press('Enter');
	await expect(details).toContainText(D.issueInvalid('the badges'));
	await field.fill('2');
	await field.press('Enter');
	await expect.poll(() => text(page)).toContain('issues/2" { label "#2" }');
	await expect(row(page, 2).locator('.linked')).toHaveText(S.linked);
	await expect(row(page, 1).locator('.linked')).toHaveCount(0);
	if (phone(info)) await page.keyboard.press('Escape');

	const undo = page.getByRole('button', { name: /^Undo/ }).first();
	await press(info, undo);
	await expect.poll(() => text(page)).toBe(after);
	await press(info, undo);
	await expect.poll(() => text(page)).toBe(before);
	await expect(row(page, 1).locator('.linked')).toHaveCount(0);
});

test('it remembers whose login it is, and proposes them next time; a title that calls a macro is asked for', async ({
	page,
	github,
	context,
}, info) => {
	seedPlan(github);
	await openIssues(page, info);
	await expect(view(page)).toBeVisible();
	await expect(row(page, 1)).toBeVisible();
	// The plan is on this device: no connection is needed.
	await context.setOffline(true);
	github.setOffline(true);
	await openForm(page, info, 1);
	await form(page).getByLabel(S.person).selectOption('dev');
	await form(page).getByLabel(S.remember('dev-1', 'Dev')).check();
	await shot(page, info, 'plan-remember');
	await axe(page);
	await page.keyboard.press('Enter');
	await expect(inPlan(page, 1)).toBeVisible();
	expect(await text(page)).toContain('GitHub "dev-1"');
	await press(info, head(page, 1));

	await openForm(page, info, 2);
	await expect(form(page).getByLabel(S.person)).toHaveValue('dev');
	await expect(form(page).getByRole('checkbox')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await press(info, head(page, 2));

	await openForm(page, info, 3);
	const name = form(page).getByLabel(S.name);
	await expect(name).toHaveValue('Show ${total} in the header');
	await page.keyboard.press('Enter');
	await expect(name).toBeFocused();
	await name.fill('Show the total');
	// Nobody yet: working time, which schedules by itself.
	await page.keyboard.press('Enter');
	await expect(inPlan(page, 3)).toBeVisible();
	expect(await text(page)).toMatch(
		/task show_the_total "Show the total" \{[^}]*\}\s*start 2027-02-01\s*length 1d/,
	);
	expect(await schedules(page)).toBe(true);
	github.setOffline(false);
	await context.setOffline(false);

	// The login is among the person's details, where it can be changed.
	if (phone(info)) {
		await page.getByRole('tablist', { name: 'Panels' }).getByRole('tab', { name: 'People' }).tap();
		await page.getByRole('tab', { name: 'Team' }).tap();
	} else {
		await page.getByRole('group', { name: strings.view.label }).getByRole('button').last().click();
		await page.locator('[data-choice="resources"]').click();
	}
	const person = await openPerson(page, info, 'dev', 'closed');
	if (phone(info)) await press(info, person.locator('[data-detail="contact"] summary'));
	else await openSection(person, 'contact');
	const login = person.getByLabel(D.login, { exact: true }).last();
	await expect(login).toHaveValue('dev-1');
	await login.fill('@dev-2');
	await login.press('Enter');
	await expect.poll(() => text(page)).toContain('GitHub "dev-2"');
});

test('a finished task offers to close its issue; ticked, the commit says so', async ({
	page,
	github,
}, info) => {
	seedPlan(github);
	await openIssues(page, info);
	await openForm(page, info, 1);
	await form(page).getByLabel(S.person).selectOption('dev');
	await page.keyboard.press('Enter');
	await expect(inPlan(page, 1)).toBeVisible();
	const done = { type: 'setAttr', task: 'fix_the_login_page', attr: 'complete', value: '100' };
	expect(await edit(page, done)).toBe('applied');
	await expect(row(page, 1)).toContainText(S.stillOpen(1));
	await openCommit(page);
	const box = page.getByTestId('commit-closes').getByRole('checkbox');
	await expect(box).not.toBeChecked();
	const message = sheet(page).getByRole('textbox');
	await expect(message).not.toHaveValue(/Closes/);
	await box.check();
	await expect(message).toHaveValue(/\n\nCloses #1$/);
	await box.scrollIntoViewIfNeeded();
	await shot(page, info, 'plan-commit');
	await axeClean(page, 'the offer to close an issue');
	await press(info, page.getByTestId('commit-button'));
	await expect(sheet(page)).toBeHidden();
	const last = github.history(REPO)[0]!;
	expect(github.repo(REPO).commit(last)?.message ?? '').toMatch(/\n\nCloses #1$/);
});
