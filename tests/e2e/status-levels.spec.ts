// SPDX-License-Identifier: GPL-2.0-or-later
// Status notes of a plan with its own `alertlevels` (the engine's golden plan 29-status-notes) on the
// desktop, the Pixel 7 and the iPhone 14: the marks are the levels the engine gives, in the plan's own
// names and colours; a note added and removed moves them with the next run; and they stay through the run
// of another edit. With DETAIL_SHOTS=<folder> it writes a picture.
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import type { ScheduleResult } from '../../src/engine/protocol';
import { statusStrings as S } from '../../src/lib/strings-status';
import { openSettings } from './lib/details-rig';
import { modKey } from './lib/keys';
import { READY_TIMEOUT_MS, editor, openPlan, phone, press, show } from './lib/new-file-rig';

const PLAN = 'engine/golden/plans/synthetic/29-status-notes/plan.tjp';
const LEVELS = ['Fine', 'Keep an eye on it', 'Late', 'Stopped'];
/** Every task above the lowest level, with what its mark says. */
const MARKS: Record<string, string> = {
	core: 'Keep an eye on it · Late, but the plan holds',
	'core.api': 'Keep an eye on it · Search is slower than planned',
	'core.ui': 'Late · Waits for the design',
	field: 'Stopped · No power',
	'field.site': 'Late · Road is closed',
	'field.depot': 'Stopped · No power',
};
const UNMARKED = ['plan_it', 'field.survey', 'ship', 'ship.pack', 'ship.out'];

interface Hooks {
	__mainspringEdits: {
		result(): ScheduleResult | null;
		action(a: object): Promise<{ status: string }>;
	};
}

const row = (page: Page, id: string): Locator =>
	page.locator(`[role="row"][data-key="task:${id}"]`);
const mark = (page: Page, id: string): Locator => row(page, id).locator('.status-mark');
const panel = (page: Page, info: TestInfo): Locator =>
	phone(info)
		? page.getByRole('dialog', { name: 'Task details' })
		: page.getByRole('complementary', { name: 'Details' });
const alerts = (page: Page): Promise<string[]> =>
	page.evaluate(() =>
		Object.keys(
			(window as unknown as Hooks).__mainspringEdits.result()?.journal?.alerts ?? {},
		).sort(),
	);

async function expectMarks(page: Page): Promise<void> {
	for (const [id, says] of Object.entries(MARKS))
		await expect(mark(page, id)).toHaveAttribute('aria-label', says, { timeout: READY_TIMEOUT_MS });
	for (const id of UNMARKED) {
		await expect(row(page, id)).toBeVisible();
		await expect(mark(page, id)).toHaveCount(0);
	}
}

/** The golden plan in place of the sample's text, then the Gantt. */
async function open(page: Page, info: TestInfo): Promise<void> {
	await openPlan(page);
	await show(page, info, 'text');
	await editor(page).click();
	await page.keyboard.press(`${await modKey(page)}+a`);
	await page.evaluate(
		(text) => {
			const data = new DataTransfer();
			data.setData('text/plain', text);
			document
				.querySelector('.cm-content')
				?.dispatchEvent(
					new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
				);
		},
		readFileSync(PLAN, 'utf8'),
	);
	await expect
		.poll(() => alerts(page), { timeout: READY_TIMEOUT_MS })
		.toEqual(Object.keys(MARKS).sort());
	await show(page, info, 'gantt');
	await expect(row(page, 'field.depot')).toBeVisible({ timeout: READY_TIMEOUT_MS });
}

/** A task's details, with "Status" open. */
async function status(page: Page, info: TestInfo, id: string): Promise<Locator> {
	await press(info, row(page, id));
	await row(page, id).press('Enter');
	const at = panel(page, info);
	await expect(at.getByLabel('Name', { exact: true })).toBeVisible();
	await at.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished.catch(() => null))));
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

// The picture is taken at two device pixels to one.
if (process.env['DETAIL_SHOTS']) test.use({ deviceScaleFactor: 2 });

test('a plan’s own levels mark its tasks, and the marks follow each run', async ({
	page,
}, info) => {
	test.setTimeout(READY_TIMEOUT_MS * 2);
	await open(page, info);
	await expectMarks(page);
	await expect(mark(page, 'field').locator('svg')).toHaveAttribute('style', /#C00000/i);

	// A group says whose level it shows; its own note is listed below.
	let body = await status(page, info, 'field');
	await expect(body.getByRole('button', { name: S.open('Depot') })).toBeVisible();
	await expect(body.getByRole('listitem')).toContainText('On schedule');
	for (const name of LEVELS) await expect(body.getByRole('radio', { name })).toHaveCount(1);
	await expect(body.getByRole('radio', { name: 'Stopped' })).toBeChecked();
	const shots = process.env['DETAIL_SHOTS'];
	if (shots) await page.screenshot({ path: `${shots}/status-levels-${info.project.name}.png` });
	await closeSheet(page, info);

	// A note added: its mark comes with the next run. Removed: the mark goes.
	body = await status(page, info, 'plan_it');
	await expect(body.getByRole('radio', { name: 'Fine' })).toBeChecked();
	await press(info, body.getByRole('radio', { name: 'Stopped' }));
	await body.getByRole('textbox', { name: S.note }).fill('No budget');
	await press(info, body.getByRole('button', { name: S.add, exact: true }));
	await expect(body.getByRole('listitem').first()).toContainText('No budget');
	await closeSheet(page, info);
	await expect(mark(page, 'plan_it')).toHaveAttribute('aria-label', 'Stopped · No budget', {
		timeout: READY_TIMEOUT_MS,
	});
	body = await status(page, info, 'plan_it');
	await press(info, body.getByRole('button', { name: S.more('No budget') }));
	await press(info, body.getByRole('menuitem', { name: S.remove }));
	await expect(body.getByRole('listitem')).toHaveCount(1);
	await closeSheet(page, info);
	await expect(mark(page, 'plan_it')).toHaveCount(0, { timeout: READY_TIMEOUT_MS });

	// Another edit of the schedule: the marks stay through its run.
	const revision = (): Promise<number> =>
		page.evaluate(() => (window as unknown as Hooks).__mainspringEdits.result()?.revision ?? 0);
	const before = await revision();
	const done = await page.evaluate(async () => {
		const hooks = (window as unknown as Hooks).__mainspringEdits;
		return (await hooks.action({ type: 'size-step', task: 'field.site', steps: 1 })).status;
	});
	expect(done).toBe('applied');
	await expect.poll(revision, { timeout: READY_TIMEOUT_MS }).toBeGreaterThan(before);
	expect(await alerts(page)).toEqual(Object.keys(MARKS).sort());
	await expectMarks(page);
});
