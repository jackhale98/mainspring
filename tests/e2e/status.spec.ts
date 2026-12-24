// SPDX-License-Identifier: GPL-2.0-or-later
// Status notes (ADR-0029; phase-5.md release 9) on the desktop, the Pixel 7 and the iPhone 14: a note
// added, changed, removed and undone in a task's details, words with TaskJuggler's own signs in them, the
// marks on the Gantt, the Plan tab and the board, a group that says whose level it shows, and the same by
// keyboard. The marks need the engine's `journal`. With DETAIL_SHOTS=<folder> it writes the pictures.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { detailStrings as D } from '../../src/lib/strings-details';
import { statusStrings as S } from '../../src/lib/strings-status';
import { workStrings as W } from '../../src/lib/strings-work';
import { openSettings } from './lib/details-rig';
import { isTouch } from './lib/gantt-rig';
import { READY_TIMEOUT_MS, openPlan, phone, press, show, text } from './lib/new-file-rig';

const { red: RED, yellow: AMBER, green: GREEN } = S.level;
/** A sheet's head is a `header` in a modal dialog, over the page's own. */
const SHEET = ['landmark-no-duplicate-banner'];

const row = (page: Page, id: string): Locator =>
	page.locator(`[role="row"][data-key="task:${id}"]`);
const mark = (at: Locator): Locator => at.locator('.status-mark');
const panel = (page: Page, info: TestInfo): Locator =>
	phone(info)
		? page.getByRole('dialog', { name: 'Task details' })
		: page.getByRole('complementary', { name: 'Details' });

async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['DETAIL_SHOTS'];
	if (dir) await page.screenshot({ path: `${dir}/status-${name}-${info.project.name}.png` });
}
/** The picture in the light theme and in the dark one, each checked with axe. */
async function both(page: Page, info: TestInfo, name: string, include: string): Promise<void> {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		// A colour on its way to another one is not what axe should measure.
		await page.evaluate(() =>
			Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))),
		);
		await shot(page, info, `${name}-${scheme}`);
		const r = await new AxeBuilder({ page }).include(include).disableRules(SHEET).analyze();
		expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual(
			[],
		);
	}
	await page.emulateMedia({ colorScheme: 'light' });
}

async function gantt(page: Page, info: TestInfo): Promise<void> {
	await openPlan(page);
	await show(page, info, 'gantt');
	await expect(row(page, 'discover.survey')).toBeVisible({ timeout: READY_TIMEOUT_MS });
}

/** Selects a task on the Gantt and opens its details. */
async function details(page: Page, info: TestInfo, id: string): Promise<Locator> {
	await press(info, row(page, id));
	await row(page, id).press('Enter');
	const at = panel(page, info);
	await expect(at.getByLabel('Name', { exact: true })).toBeVisible();
	await at.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished.catch(() => null))));
	return at;
}

/** "Status" of the details, opened: the form and the notes. */
async function status(info: TestInfo, at: Locator): Promise<Locator> {
	const body = at.getByTestId('status');
	if (phone(info)) await openSettings(at, 'status');
	else if (!(await body.isVisible())) await at.locator('[data-status] > summary').click();
	await expect(body).toBeVisible({ timeout: 30_000 });
	return body;
}

async function closeSheet(page: Page, info: TestInfo): Promise<void> {
	if (!phone(info)) return;
	await panel(page, info).getByRole('button', { name: 'Close' }).tap();
	await expect(panel(page, info)).toBeHidden();
}

async function add(info: TestInfo, body: Locator, level: string, words: string): Promise<void> {
	await press(info, body.getByRole('radio', { name: level }));
	await body.getByRole('textbox', { name: S.note }).fill(words);
	await press(info, body.getByRole('button', { name: S.add, exact: true }));
	await expect(body.getByRole('listitem').first()).toContainText(words.split('\n')[0]!);
	await expect(body.getByRole('textbox', { name: S.note })).toHaveValue('');
}

/** Undo of the newest edit: the toast's button, or on a phone, which shows no toast, the top bar's. */
const undo = (page: Page, info: TestInfo): Promise<void> =>
	press(
		info,
		phone(info)
			? page.getByTestId('undo')
			: page.getByTestId('toast').last().getByRole('button', { name: 'Undo' }),
	);
const more = (body: Locator, headline: string): Locator =>
	body.getByRole('button', { name: S.more(headline) });
const action = (body: Locator, name: string): Locator => body.getByRole('menuitem', { name });

test.describe('status notes', () => {
	test.setTimeout(READY_TIMEOUT_MS * 2);
	// The pictures are taken at two device pixels to one.
	if (process.env['DETAIL_SHOTS']) test.use({ deviceScaleFactor: 2 });

	test('a note is added, marked, changed and removed, each with its Undo', async ({
		page,
	}, info) => {
		await gantt(page, info);
		const before = await text(page);
		let at = await details(page, info, 'discover.survey');
		// Without a note "Status" is one of the optional settings: the sheet offers it.
		if (phone(info)) await expect(at.locator('[data-detail="status"]')).toHaveCount(0);
		let body = await status(info, at);
		await expect(body.getByRole('listitem')).toHaveCount(0);
		await expect(body.getByRole('radio', { name: GREEN })).toBeChecked();
		await add(info, body, RED, 'Waiting for parts\nThe supplier is two weeks late.');
		expect(await text(page)).toContain('alert red');
		await expect(body.getByRole('listitem')).toContainText('two weeks late');
		// The next note starts from the level the task has now.
		await expect(body.getByRole('radio', { name: RED })).toBeChecked();
		await both(page, info, 'details', phone(info) ? 'dialog[open]' : '[data-testid="inspector"]');

		await closeSheet(page, info);
		await expect(mark(row(page, 'discover.survey'))).toHaveAttribute(
			'aria-label',
			`${RED} · Waiting for parts`,
			{ timeout: READY_TIMEOUT_MS },
		);
		// Someone who moves by row hears it after the row's name.
		await expect(row(page, 'discover.survey')).toHaveAccessibleDescription(
			`${RED} · Waiting for parts`,
		);
		// Every level above its own on the way up, and no other row.
		await expect(mark(row(page, 'discover'))).toHaveAttribute('data-level', 'red');
		await expect(mark(row(page, 'discover.interviews'))).toHaveCount(0);

		at = phone(info) ? await details(page, info, 'discover.survey') : panel(page, info);
		// With a note "Status" is one of the rows that always show.
		if (phone(info)) {
			await expect(at.locator('[data-detail="status"]')).toContainText(
				`${RED} · Waiting for parts`,
			);
			body = await status(info, at);
		}
		await press(info, more(body, 'Waiting for parts'));
		await shot(page, info, 'menu');
		await press(info, action(body, S.change));
		const form = body.getByRole('listitem').getByRole('textbox', { name: S.note });
		await expect(form).toHaveValue('Waiting for parts\nThe supplier is two weeks late.');
		await form.fill('Parts are on the way');
		await press(info, body.getByRole('listitem').getByRole('radio', { name: AMBER }));
		await shot(page, info, 'change');
		await press(info, body.getByRole('button', { name: S.save }));
		await expect(body.getByRole('listitem')).toContainText('Parts are on the way');
		await expect(body.getByRole('listitem')).not.toContainText('two weeks late');
		expect(await text(page)).toContain('alert yellow');
		await closeSheet(page, info);
		await expect(mark(row(page, 'discover.survey'))).toHaveAttribute('data-level', 'yellow', {
			timeout: READY_TIMEOUT_MS,
		});

		if (phone(info)) body = await status(info, await details(page, info, 'discover.survey'));
		await press(info, more(body, 'Parts are on the way'));
		await press(info, action(body, S.remove));
		await expect(body.getByRole('listitem')).toHaveCount(0);
		expect(await text(page)).toBe(before);
		// On a phone the sheet covers the top bar.
		await closeSheet(page, info);
		await undo(page, info);
		if (phone(info)) body = await status(info, await details(page, info, 'discover.survey'));
		await expect(body.getByRole('listitem')).toContainText('Parts are on the way');
		await closeSheet(page, info);
		await expect(mark(row(page, 'discover.survey'))).toHaveAttribute('data-level', 'yellow', {
			timeout: READY_TIMEOUT_MS,
		});
	});

	test('words with TaskJuggler’s own signs stay as typed, also after a reload', async ({
		page,
	}, info) => {
		await gantt(page, info);
		const words = 'Cost 50% "over" [x] ${now} </nowiki> C:\\';
		const rest = "->8- ''not bold''\n== not a title";
		let body = await status(info, await details(page, info, 'discover.survey'));
		await add(info, body, AMBER, `${words}\n${rest}`);
		await expect(body.getByRole('listitem')).toContainText(words);
		await expect(body.getByRole('listitem')).toContainText("''not bold''");
		await closeSheet(page, info);
		// The scheduler reads them: the mark carries the words of its result.
		await expect(mark(row(page, 'discover.survey'))).toHaveAttribute(
			'aria-label',
			`${AMBER} · ${words}`,
			{ timeout: READY_TIMEOUT_MS },
		);
		const written = await text(page);
		// The sample's first edit makes a copy of it: a reload before that opens the sample again.
		await expect(page).not.toHaveURL(/[?&]sample=/, { timeout: 10_000 });
		await page.reload();
		await show(page, info, 'gantt');
		await expect(mark(row(page, 'discover.survey'))).toHaveAttribute('data-level', 'yellow', {
			timeout: READY_TIMEOUT_MS,
		});
		expect(await text(page)).toBe(written);
		body = await status(info, await details(page, info, 'discover.survey'));
		await expect(body.getByRole('listitem').locator('.headline')).toHaveText(words);
		await expect(body.getByRole('listitem').locator('.details')).toHaveText(rest, {
			useInnerText: true,
		});
	});

	test('a group says which subtask its level comes from, and a press opens it', async ({
		page,
	}, info) => {
		await gantt(page, info);
		let body = await status(info, await details(page, info, 'build.core.api'));
		await add(info, body, RED, 'The server is down');
		await closeSheet(page, info);
		for (const id of ['build', 'build.core', 'build.core.api'])
			await expect(mark(row(page, id))).toHaveAttribute('data-level', 'red', {
				timeout: READY_TIMEOUT_MS,
			});
		await expect(mark(row(page, 'build.core.web'))).toHaveCount(0);
		await shot(page, info, 'gantt');

		const at = await details(page, info, 'build');
		if (phone(info))
			await expect(at.locator('[data-detail="status"]')).toContainText(S.from(RED, 'API'));
		body = await status(info, at);
		await expect(body.getByRole('listitem')).toHaveCount(0);
		await shot(page, info, 'group');
		await press(info, body.getByRole('button', { name: S.open('API') }));
		await expect(panel(page, info).getByLabel('Name', { exact: true })).toHaveValue('API');
	});

	test('the Plan tab, the board and My work mark the task, and a card adds a note', async ({
		page,
	}, info) => {
		await page.goto(
			`/app?sample=ui-people&hooks=edits${phone(info) ? '' : '&mode=visual&view=work'}`,
		);
		if (phone(info)) await page.locator('#tab-work').tap();
		await expect(page.getByTestId('work-slot')).toContainText('As of', {
			timeout: READY_TIMEOUT_MS,
		});
		const work = page.getByTestId('work-view');
		await press(
			info,
			phone(info)
				? work.getByRole('tab', { name: W.segment.board })
				: page.getByTestId('work-slot').getByRole('radio', { name: W.segment.board }),
		);
		const card = work.locator('[data-card="discover.survey"]');
		await press(info, card.locator('.head'));
		await press(info, card.locator('[data-status] > summary'));
		const progress = card.getByLabel(W.progress, { exact: true }).last();
		expect(await progress.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
		const body = card.getByTestId('status');
		await add(info, body, RED, 'Nobody answers the survey');
		await expect(mark(card.locator('.head'))).toHaveAttribute('data-level', 'red', {
			timeout: READY_TIMEOUT_MS,
		});
		await card.scrollIntoViewIfNeeded();
		await both(page, info, 'card', '[data-testid="work-slot"]');
		await press(info, card.locator('.head'));
		await shot(page, info, 'board');

		if (!phone(info)) return;
		await page.getByRole('tablist', { name: 'Panels' }).getByRole('tab', { name: 'Plan' }).tap();
		const item = page.getByRole('treeitem', { name: /Survey/ });
		await expect(mark(item)).toHaveAttribute('aria-label', `${RED} · Nobody answers the survey`, {
			timeout: READY_TIMEOUT_MS,
		});
		await shot(page, info, 'plan');
	});

	test('everything works by keyboard', async ({ page }, info) => {
		test.skip(isTouch(info), 'a keyboard');
		await gantt(page, info);
		const at = await details(page, info, 'discover.survey');
		const summary = at.locator('[data-status] > summary');
		await summary.focus();
		await page.keyboard.press('Enter');
		const body = at.getByTestId('status');
		const green = body.getByRole('radio', { name: GREEN });
		await expect(green).toBeChecked();
		await green.focus();
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('ArrowRight');
		await expect(body.getByRole('radio', { name: RED })).toBeChecked();
		await page.keyboard.press('Tab');
		await expect(body.getByRole('textbox', { name: S.note })).toBeFocused();
		await page.keyboard.type('Blocked');
		await page.keyboard.press('Enter');
		await page.keyboard.type('by the other team');
		await page.keyboard.press('Control+Enter');
		await expect(body.getByRole('listitem')).toContainText('by the other team');
		await more(body, 'Blocked').focus();
		await page.keyboard.press('Enter');
		await expect(action(body, S.change)).toBeFocused();
		await page.keyboard.press('Enter');
		const form = body.getByRole('listitem').getByRole('textbox', { name: S.note });
		await expect(form).toBeFocused();
		await shot(page, info, 'keyboard');
		// Escape leaves the note as it was, and the panel stays.
		await page.keyboard.press('Escape');
		await expect(more(body, 'Blocked')).toBeFocused();
		await page.keyboard.press('Enter');
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Enter');
		await expect(body.getByRole('listitem')).toHaveCount(0);
		await expect(body.getByRole('textbox', { name: S.note })).toBeFocused();
	});

	test('typed words are neither lost nor written twice', async ({ page }, info) => {
		await gantt(page, info);
		let body = await status(info, await details(page, info, 'discover.survey'));
		await add(info, body, AMBER, 'Older');
		await add(info, body, RED, 'Newer');
		// The other note goes while this one is being changed.
		await press(info, more(body, 'Newer'));
		await press(info, action(body, S.change));
		const form = body.getByRole('listitem').getByRole('textbox', { name: S.note });
		await form.fill('Parts are on the way');
		await press(info, more(body, 'Older'));
		await press(info, action(body, S.remove));
		await expect(body.getByRole('listitem')).toHaveCount(1);
		await expect(form).toHaveValue('Parts are on the way');
		await press(info, body.getByRole('button', { name: S.save }));
		await expect(body.getByRole('listitem').locator('.headline')).toHaveText([
			'Parts are on the way',
		]);

		// A second press on Add.
		const field = body.getByRole('textbox', { name: S.note });
		const send = body.getByRole('button', { name: S.add, exact: true });
		await field.fill('Crane is broken');
		const click = () => send.evaluate((b: HTMLButtonElement) => b.click());
		await click();
		await expect(field).toHaveValue('');
		await click();
		await expect(send).toBeDisabled();
		await expect(body.getByRole('listitem').locator('.headline')).toHaveText([
			'Crane is broken',
			'Parts are on the way',
		]);
		expect((await text(page)).match(/journalentry .*(Crane|Parts)/g)).toHaveLength(2);

		// Another task's details, and back.
		await field.fill('Half a sentence');
		await closeSheet(page, info);
		body = await status(info, await details(page, info, 'discover.interviews'));
		await expect(body.getByRole('textbox', { name: S.note })).toHaveValue('');
		await closeSheet(page, info);
		body = await status(info, await details(page, info, 'discover.survey'));
		await expect(body.getByRole('textbox', { name: S.note })).toHaveValue('Half a sentence');
	});

	test('three notes show, and the rest open on demand', async ({ page }, info) => {
		await gantt(page, info);
		const body = await status(info, await details(page, info, 'discover.survey'));
		for (const n of ['First', 'Second', 'Third', 'Fourth']) await add(info, body, AMBER, n);
		await expect(body.getByRole('listitem')).toHaveCount(3);
		await press(info, body.getByRole('button', { name: S.showAll(4) }));
		await expect(body.getByRole('listitem')).toHaveCount(4);
		await expect(body.getByRole('listitem').locator('.headline')).toHaveText([
			'Fourth',
			'Third',
			'Second',
			'First',
		]);
		await shot(page, info, 'history');
		expect(D.label.status).toBe(S.title);
	});
});
