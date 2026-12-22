// SPDX-License-Identifier: GPL-2.0-or-later
// The board and My work (phase-5.md, release 1; ADR-0022) on the desktop, the Pixel 7 and the iPhone 14:
// where they are, what each lists, moving a card with a finger, the keyboard and a drag, and that a
// move is one `complete` statement and one undo. With DETAIL_SHOTS=<folder> it writes the pictures.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { workStrings as W } from '../../src/lib/strings-work';
import { Rig } from './lib/gantt-rig';
import { READY_TIMEOUT_MS, phone, press, text } from './lib/new-file-rig';

const view = (page: Page): Locator => page.getByTestId('work-view');
const group = (page: Page, id: string): Locator => view(page).locator(`[data-group="${id}"]`);
const card = (page: Page, task: string): Locator => view(page).locator(`[data-card="${task}"]`);
const head = (page: Page, task: string): Locator => card(page, task).locator('.head');
const segment = (page: Page, info: TestInfo, name: string): Locator =>
	phone(info)
		? view(page).getByRole('tab', { name })
		: page.getByTestId('work-slot').getByRole('radio', { name });

async function openWork(page: Page, info: TestInfo): Promise<void> {
	await page.goto(
		`/app?sample=ui-people&hooks=edits${phone(info) ? '' : '&mode=visual&view=work'}`,
	);
	if (phone(info)) await page.locator('#tab-work').tap();
	await expect(page.getByTestId('work-slot')).toContainText('As of', { timeout: READY_TIMEOUT_MS });
}
async function openBoard(page: Page, info: TestInfo): Promise<void> {
	await openWork(page, info);
	await press(info, segment(page, info, W.segment.board));
	await expect(group(page, 'todo')).toBeVisible();
}
async function pickPerson(page: Page, info: TestInfo, name: string): Promise<void> {
	await press(info, view(page).getByRole('button', { name }));
	await expect(group(page, 'late')).toBeVisible();
}
const tasks = (l: Locator): Promise<string[]> =>
	l
		.locator('[data-card]')
		.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset['card']!));

async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['DETAIL_SHOTS'];
	if (dir) await page.screenshot({ path: `${dir}/work-${name}-${info.project.name}.png` });
}
async function axe(page: Page): Promise<void> {
	// A colour on its way to another one (the tab just pressed) is not what axe should measure.
	await page
		.getByTestId('work-slot')
		.evaluate((el) =>
			Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => null))),
		);
	const r = await new AxeBuilder({ page }).include('[data-testid="work-slot"]').analyze();
	expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}

test.describe('the Work view', () => {
	test.setTimeout(READY_TIMEOUT_MS);

	test('My work asks whose, lists their tasks by what they ask, and remembers', async ({
		page,
	}, info) => {
		await openWork(page, info);
		await expect(view(page).getByRole('list', { name: W.choosePerson })).toBeVisible();
		await shot(page, info, 'choose');
		await axe(page);
		await pickPerson(page, info, 'Dee');
		// Both of Dee's tasks were due before the plan's day, 16 March.
		expect(await tasks(group(page, 'late'))).toEqual(['discover.survey', 'discover.findings']);
		await expect(page.getByTestId('work-slot')).toContainText(W.asOfPlan);
		await press(info, head(page, 'discover.survey'));
		await expect(card(page, 'discover.survey')).toContainText('Should have finished by');
		await shot(page, info, 'mine');
		await axe(page);
		await page.reload();
		if (phone(info)) await page.locator('#tab-work').tap();
		await expect(group(page, 'late')).toBeVisible({ timeout: READY_TIMEOUT_MS });
		expect(await tasks(group(page, 'late'))).toEqual(['discover.survey', 'discover.findings']);
	});

	test('a move writes progress and nothing else, and one Undo takes it back', async ({
		page,
	}, info) => {
		await openBoard(page, info);
		expect(await tasks(group(page, 'done'))).toEqual(['discover.interviews']);
		await expect(group(page, 'doing')).toContainText('60%');
		await shot(page, info, 'board');
		await axe(page);
		const before = await text(page);
		const at = 'discover.findings';
		await press(info, head(page, at));
		await shot(page, info, 'open');
		await axe(page);
		await press(info, card(page, at).getByRole('button', { name: W.move.doing, exact: true }));
		await expect(group(page, 'doing').locator(`[data-card="${at}"]`)).toBeVisible();
		// It stays open, so that the real number is one press away.
		await expect(card(page, at).getByLabel(W.progress, { exact: true }).last()).toBeVisible();
		const after = await text(page);
		expect(after.split('\n').filter((l) => !before.split('\n').includes(l))).toEqual([
			'    complete 5',
		]);
		expect(after.split('\n')).toHaveLength(before.split('\n').length + 1);
		await shot(page, info, 'moved');
		await press(info, page.getByRole('button', { name: /^Undo/ }).first());
		await expect(group(page, 'todo').locator(`[data-card="${at}"]`)).toBeVisible();
		expect(await text(page)).toBe(before);
	});

	test('the details of a card open beside the board, or over it', async ({ page }, info) => {
		await openBoard(page, info);
		await press(info, head(page, 'build.data'));
		if (phone(info)) await card(page, 'build.data').getByRole('button', { name: W.details }).tap();
		await expect(page.getByLabel('Name', { exact: true }).last()).toHaveValue('Data migration');
		await shot(page, info, 'details');
	});

	test('a finished task goes to Done, which is shut on a phone, and the focus goes there', async ({
		page,
	}, info) => {
		await openWork(page, info);
		await pickPerson(page, info, 'Ana');
		await head(page, 'discover.findings').focus();
		await page.keyboard.press('Enter');
		await card(page, 'discover.findings')
			.getByRole('button', { name: W.move.done, exact: true })
			.focus();
		await page.keyboard.press('Enter');
		await expect(card(page, 'discover.findings')).toHaveCount(0);
		await expect(group(page, 'done').getByRole('button')).toBeFocused();
		await page.keyboard.press('Enter');
		expect((await tasks(group(page, 'done'))).sort()).toEqual([
			'discover.findings',
			'discover.interviews',
		]);
		expect((await text(page)).match(/complete 100/g)).toHaveLength(2);
	});

	test('the stepper keeps the focus while the task changes its group; dark mode', async ({
		page,
	}, info) => {
		await page.emulateMedia({ colorScheme: 'dark' });
		await openBoard(page, info);
		const at = 'build.data';
		await head(page, at).focus();
		await page.keyboard.press('Enter');
		await expect(card(page, at)).toHaveAttribute('data-column', 'todo');
		const plus = card(page, at).getByRole('button', { name: `Increase ${W.progress}` });
		await plus.focus();
		await page.keyboard.press('Enter');
		await expect(card(page, at)).toHaveAttribute('data-column', 'doing');
		await expect(plus).toBeFocused();
		await page.keyboard.press('Enter');
		await expect.poll(() => text(page)).toContain('complete 10');
		await expect(plus).toBeFocused();
		// A typed number stays as it is.
		const field = card(page, at).getByRole('textbox');
		await field.fill('98');
		await field.press('Enter');
		await expect.poll(() => text(page)).toContain('complete 98');
		await expect(card(page, at)).toHaveAttribute('data-column', 'doing');
		await axe(page);
		await shot(page, info, 'dark');
	});

	test('a milestone is reached or not', async ({ page }, info) => {
		await openBoard(page, info);
		const at = await view(page)
			.locator('[data-card]', { has: page.locator('.diamond') })
			.first()
			.getAttribute('data-card');
		await press(info, head(page, at!));
		await expect(card(page, at!).locator('[data-act]')).toHaveCount(1);
		await expect(card(page, at!).getByLabel(W.progress)).toHaveCount(0);
		await press(info, card(page, at!).locator('[data-act="done"]'));
		await expect(group(page, 'done').locator(`[data-card="${at}"]`)).toBeVisible();
	});

	test('the filter is the one of the other views', async ({ page }, info) => {
		await openBoard(page, info);
		await press(info, page.getByTestId('work-slot').getByTestId('filter-button'));
		const panel = page.getByTestId('work-slot').getByTestId('filter-panel');
		await press(info, panel.getByRole('option', { name: /Cy/ }));
		await expect.poll(() => tasks(group(page, 'todo'))).toContain('build.data');
		expect(await tasks(group(page, 'todo'))).not.toContain('build.core.web');
		await shot(page, info, 'filter');
		expect(
			await panel.evaluate((e) => {
				const r = e.getBoundingClientRect();
				return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
			}),
		).toBe(true);
	});

	test('a phone has the columns side by side: one fills the screen, the next shows, a move stays put', async ({
		page,
	}, info) => {
		test.skip(!phone(info), 'the desktop has room for all three');
		await openBoard(page, info);
		const box = async (id: string) => (await group(page, id).boundingBox())!;
		const wide = page.viewportSize()!.width;
		const [todo, doing] = [await box('todo'), await box('doing')];
		expect(todo.width).toBeGreaterThan(wide * 0.7);
		expect(doing.y).toBe(todo.y);
		// The edge of the next column says that there is one.
		expect(doing.x).toBeLessThan(wide - 24);
		expect(doing.x + doing.width).toBeGreaterThan(wide);
		// Done: the column stays, with the next task under the finger.
		await head(page, 'discover.findings').tap();
		await card(page, 'discover.findings').locator('[data-act="done"]').tap();
		await expect(group(page, 'done').locator('[data-card="discover.findings"]')).toBeAttached();
		await expect(view(page).locator('.row.open')).toHaveCount(0);
		expect((await box('todo')).x).toBe(todo.x);
		// Start: the view goes along, with the progress open.
		await head(page, 'build.data').tap();
		await card(page, 'build.data').locator('[data-act="doing"]').tap();
		await expect(card(page, 'build.data').getByRole('textbox')).toBeInViewport();
		await expect.poll(async () => (await box('doing')).x).toBeLessThan(wide * 0.2);
		await page.waitForFunction(() => {
			const l = document.querySelector('.groups')!;
			const x = l.scrollLeft;
			return new Promise((r) => requestAnimationFrame(() => r(l.scrollLeft === x)));
		});
		await shot(page, info, 'columns');
		await axe(page);
	});

	test('a finger holds a card and drags it to another column; a swipe does not', async ({
		page,
	}, info) => {
		test.skip(!phone(info), 'the desktop drags with a mouse, below');
		await openBoard(page, info);
		const before = await text(page);
		const rig = new Rig(page, info);
		const wide = page.viewportSize()!.width;
		const from = (await head(page, 'discover.findings').boundingBox())!;
		const at = { x: from.x + 90, y: from.y + 30 };
		const ghost = page.getByTestId('card-ghost');
		// Held, it follows the finger; at the edge the board scrolls on, as far as Done.
		await rig.drag(
			at,
			{ x: wide - 14, y: at.y + 10 },
			{
				hold: rig.hold,
				pause: async () => {
					const box = (await ghost.boundingBox({ timeout: 5000 }))!;
					expect(box.x + 90).toBeGreaterThan(wide - 40);
					await expect
						.poll(async () => (await group(page, 'done').boundingBox())!.x)
						.toBeLessThan(wide * 0.3);
					await expect(page.locator('section.over')).toHaveAttribute('data-group', 'done');
					await shot(page, info, 'drag');
				},
			},
		);
		await expect(ghost).toHaveCount(0);
		await expect(group(page, 'done').locator('[data-card="discover.findings"]')).toBeVisible();
		// The release did not open it, and it is one edit.
		await expect(view(page).locator('.row.open')).toHaveCount(0);
		expect((await text(page)).match(/complete 100/g)).toHaveLength(2);
		await page.getByRole('button', { name: /^Undo/ }).first().tap();
		await expect.poll(() => text(page)).toBe(before);
		// Without the hold it is a swipe or a scroll: nothing is picked up, nothing is written.
		const done = (await head(page, 'discover.interviews').boundingBox())!;
		const on = { x: done.x + 60, y: done.y + 30 };
		await rig.drag(
			on,
			{ x: on.x + 60, y: on.y },
			{ steps: 4, pause: () => expect(ghost).toHaveCount(0) },
		);
		expect(await text(page)).toBe(before);
	});

	test('a wide board takes a drag, and arrow keys', async ({ page }, info) => {
		test.skip(phone(info), 'a finger holds a card first, above');
		await openBoard(page, info);
		await head(page, 'build.data').dragTo(group(page, 'done'));
		await expect(group(page, 'done').locator('[data-card="build.data"]')).toBeVisible();
		await expect(view(page).locator('.row.open')).toHaveCount(0);
		// Escape puts a card back.
		const b = (await head(page, 'build.data').boundingBox())!;
		const to = (await group(page, 'todo').boundingBox())!;
		await page.mouse.move(b.x + 20, b.y + 20);
		await page.mouse.down();
		await page.mouse.move(to.x + 60, to.y + 90, { steps: 5 });
		await expect(page.getByTestId('card-ghost')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByTestId('card-ghost')).toHaveCount(0);
		await page.mouse.up();
		await expect(group(page, 'done').locator('[data-card="build.data"]')).toBeVisible();
		await head(page, 'build.data').focus();
		await page.keyboard.press('Shift+ArrowLeft');
		await expect(group(page, 'doing').locator('[data-card="build.data"]')).toContainText('95%');
		await expect(head(page, 'build.data')).toBeFocused();
		await page.keyboard.press('ArrowUp');
		await expect(head(page, 'discover.survey')).toBeFocused();
		await page.keyboard.press('ArrowLeft');
		await expect(group(page, 'todo').locator('.head').first()).toBeFocused();
	});

	test('five tabs fit the narrowest phone', async ({ page }, info) => {
		test.skip(!phone(info), 'the tab bar is the phone’s');
		await page.setViewportSize({ width: 320, height: 640 });
		await openWork(page, info);
		for (const tab of await page.getByRole('tablist', { name: 'Panels' }).getByRole('tab').all()) {
			const box = (await tab.boundingBox())!;
			expect(box.width).toBeGreaterThanOrEqual(44);
			expect(box.height).toBeGreaterThanOrEqual(44);
			expect(await tab.locator('span').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
		}
		await pickPerson(page, info, 'Ana');
		expect(await view(page).evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
		await shot(page, info, '320');
	});
});
