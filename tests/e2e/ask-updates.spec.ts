// SPDX-License-Identifier: GPL-2.0-or-later
// Asking for updates and taking one in (phase-5.md release 4a, T25; ADR-0024), on the desktop, the Pixel 7
// and the iPhone 14: the whole way from the manager's link over the page to the plan. Who has something to
// answer, with a mail draft and a link each; a task can be taken out; the reply opens beside the plan, and
// what is ticked is one edit and one Undo; the same reply again starts unticked; pasted text works; and
// what is no reply changes nothing and says so. With DETAIL_SHOTS=<folder> it writes the pictures.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { updatePageStrings as U } from '../../src/lib/strings-update-page';
import { updatesStrings as S } from '../../src/lib/strings-updates';
import { readAsk } from '../../src/lib/updates/codec';
import type { Ask } from '../../src/lib/updates/types';
import { Rig } from './lib/gantt-rig';
import { READY_TIMEOUT_MS, phone, press, text } from './lib/new-file-rig';

const sheet = (page: Page): Locator => page.getByTestId('updates-sheet');
const person = (page: Page, id: string): Locator =>
	page.getByTestId('updates-people').locator(`[data-person="${id}"]`);
const offer = (page: Page, task: string, kind: string): Locator =>
	page
		.getByTestId('updates-review')
		.locator('li', { has: page.getByRole('heading', { name: new RegExp(`^${task}`) }) })
		.locator(`[data-kind="${kind}"]`);
const tick = (page: Page, task: string, kind: string): Locator =>
	offer(page, task, kind).getByRole('checkbox');

async function openWork(page: Page, info: TestInfo): Promise<void> {
	await page.goto(
		`/app?sample=ui-people&hooks=edits${phone(info) ? '' : '&mode=visual&view=work'}`,
	);
	if (phone(info)) await page.locator('#tab-work').tap();
	await expect(page.getByTestId('work-slot')).toContainText('As of', { timeout: READY_TIMEOUT_MS });
}
async function openAsk(page: Page, info: TestInfo): Promise<void> {
	await openWork(page, info);
	await press(info, page.getByTestId('updates-open'));
	await expect(person(page, 'dee').getByRole('link', { name: S.emailFor('Dee') })).toBeVisible();
}
/** The text of the mail a link drafts. */
const bodyOf = async (link: Locator): Promise<string> =>
	new URL((await link.getAttribute('href')) ?? '').searchParams.get('body') ?? '';
const linkIn = (mail: string): string => /https?:\/\/\S+/.exec(mail)?.[0] ?? '';
async function asked(page: Page, id: string, name: string): Promise<{ link: string; ask: Ask }> {
	const link = linkIn(await bodyOf(person(page, id).getByRole('link', { name: S.emailFor(name) })));
	const r = await readAsk(link);
	if (!r.ok) throw new Error(r.problem);
	return { link, ask: r.value };
}
async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['DETAIL_SHOTS'];
	if (dir) await page.screenshot({ path: `${dir}/ask-${name}-${info.project.name}.png` });
}
async function axe(page: Page): Promise<void> {
	const r = await new AxeBuilder({ page }).include('[data-testid="updates-sheet"]').analyze();
	expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}
/** Presses without following a mail link: there is no mail program here. */
async function pressMail(page: Page, info: TestInfo, link: Locator): Promise<void> {
	await page.evaluate(() =>
		document.addEventListener('click', (e) => {
			if ((e.target as Element).closest('a[href^="mailto:"]')) e.preventDefault();
		}),
	);
	await press(info, link);
}

test.describe('asking for updates', () => {
	test.setTimeout(READY_TIMEOUT_MS);

	test('goes from the link over the page to the plan, as one edit', async ({ page }, info) => {
		await openAsk(page, info);
		const before = await text(page);
		await shot(page, info, 'people');
		await axe(page);
		// A task taken out is not in the link, and put back it is.
		const all = (await asked(page, 'dee', 'Dee')).ask;
		expect(all.tasks.map((t) => t.name)).toContain('Survey');
		await press(info, person(page, 'dee').locator('.who'));
		const survey = person(page, 'dee').getByRole('checkbox', { name: /^Survey/ });
		await survey.uncheck();
		await expect
			.poll(async () => (await asked(page, 'dee', 'Dee')).ask.tasks.map((t) => t.name))
			.toEqual(all.tasks.map((t) => t.name).filter((n) => n !== 'Survey'));
		await shot(page, info, 'choose');
		await survey.check();
		await expect.poll(async () => (await asked(page, 'dee', 'Dee')).ask).toEqual(all);
		await pressMail(page, info, person(page, 'dee').getByRole('link', { name: S.emailFor('Dee') }));
		await expect(person(page, 'dee')).toContainText('Asked');

		// The other side.
		await page.goto((await asked(page, 'dee', 'Dee')).link);
		const card = page
			.getByRole('listitem')
			.filter({ has: page.getByRole('heading', { name: /^Survey/ }) });
		await card.getByRole('button', { name: new RegExp(`^${U.other}`) }).click();
		await card.getByRole('slider', { name: U.progress }).fill('80');
		await card.getByLabel(U.left, { exact: true }).fill('3');
		await card.getByRole('radio', { name: U.statusOf['at-risk'] }).check();
		await card.getByLabel(U.note, { exact: true }).fill('Two answers are missing.');
		await card.getByText(U.days, { exact: true }).click();
		await card.getByLabel(U.from, { exact: true }).fill('2026-03-02');
		await card.getByLabel(U.to, { exact: true }).fill('2026-03-04');
		await page.getByLabel(U.anything).fill('Away on Friday.');
		await page.getByRole('button', { name: U.send, exact: true }).click();
		const mail = await bodyOf(page.getByRole('link', { name: U.mail }));

		// Back in the app, with another plan open: the reply knows which one asked.
		await page.goto(linkIn(mail).replace('#', '?sample=poc-sample&hooks=edits#'));
		await press(info, sheet(page).getByRole('button', { name: S.openPlan }));
		const review = page.getByTestId('updates-review');
		await expect(review).toBeVisible({ timeout: READY_TIMEOUT_MS });
		expect(new URL(page.url()).hash).toBe('');
		await expect(sheet(page).getByRole('heading', { name: S.titleFrom('Dee') })).toBeVisible();
		await expect(review).toContainText('Away on Friday.');
		await expect(offer(page, 'Survey', 'progress')).toContainText('60% → 80%');
		await expect(tick(page, 'Survey', 'progress')).toBeChecked();
		await expect(tick(page, 'Survey', 'days')).toBeChecked();
		// What moves dates is for the manager to say.
		await expect(offer(page, 'Survey', 'size')).toContainText('4d → 6d');
		await expect(tick(page, 'Survey', 'size')).not.toBeChecked();
		await expect(offer(page, 'Survey', 'status')).toContainText('At risk');
		await expect(tick(page, 'Survey', 'status')).toBeChecked();
		await shot(page, info, 'review');
		await axe(page);
		await tick(page, 'Survey', 'size').check();
		await press(info, page.getByTestId('updates-take'));
		await expect(person(page, 'dee')).toContainText(S.answered);
		const after = await text(page);
		expect(after).toMatch(/effort 6d[\s\S]*complete 80/);
		expect(after).toMatch(/booking dee 2026-03-02 - 2026-03-05/);
		expect(after).toMatch(/journalentry \S+ "Two answers are missing\." \{ .*alert yellow \}/);
		await shot(page, info, 'answered');
		await page.keyboard.press('Escape');
		await expect(sheet(page)).toBeHidden();
		await new Rig(page, info).undoNewest();
		await expect.poll(() => text(page)).toBe(before);

		// The whole mail as text, for a second time.
		if (phone(info)) await page.locator('#tab-work').tap();
		else await page.getByRole('radio', { name: 'Work', exact: true }).click();
		await press(info, page.getByTestId('updates-open'));
		await press(info, page.getByTestId('updates-paste'));
		await sheet(page)
			.getByLabel(S.pasteLabel)
			.fill(`Hi,\n> ${mail.replaceAll('\n', '\n> ')}`);
		await expect(review).toContainText(S.standing.taken('Dee'));
		await expect(tick(page, 'Survey', 'progress')).not.toBeChecked();
		await expect(page.getByTestId('updates-take')).toHaveText(S.take(0));

		// The link by itself, as it comes in a mail: the app opens the plan it had last, which is the one.
		await page.goto('about:blank');
		await page.goto(linkIn(mail));
		await expect(review).toContainText(S.standing.taken('Dee'), { timeout: READY_TIMEOUT_MS });
		await expect(sheet(page).getByRole('button', { name: S.openPlan })).toHaveCount(0);
	});

	test('says what is wrong with something that is no reply, and changes nothing', async ({
		page,
	}, info) => {
		await openAsk(page, info);
		const before = await text(page);
		const { link } = await asked(page, 'dee', 'Dee');
		await press(info, page.getByTestId('updates-paste'));
		const field = sheet(page).getByLabel(S.pasteLabel);
		for (const [typed, problem] of [
			['Thanks, all good!', 'none'],
			['https://example.org/app/#reply=EgAAAAAx', 'damaged'],
			[link, 'other-kind'],
		] as const) {
			await field.fill(typed);
			await expect(sheet(page)).toContainText(S.problem[problem]);
			await expect(field).toBeFocused();
		}
		await shot(page, info, 'problem');
		await expect(page.getByTestId('updates-review')).toHaveCount(0);
		expect(await text(page)).toBe(before);
	});
});
