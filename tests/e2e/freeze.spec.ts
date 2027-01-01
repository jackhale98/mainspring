// SPDX-License-Identifier: GPL-2.0-or-later
// Freeze (ADR-0029; phase-5.md release 10) on the desktop, the Pixel 7 and the iPhone 14: a plan frozen with
// a task behind ticked and undone byte for byte, a leave put into the past after it, an error of the frozen
// plan with its way out, unfreezing, recording work on a frozen day, and the same by keyboard. With DETAIL_SHOTS=<folder> it writes the pictures.
// Over 400 lines: every test freezes the same plan through the same steps.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import type { ScheduleResult } from '../../src/engine/protocol';
import { freezeStrings as F } from '../../src/lib/strings-freeze';
import { trackingStrings as T } from '../../src/lib/strings-tracking';
import { openPlanSettings, openSettings } from './lib/details-rig';
import { openWithHooks } from './lib/folder-rig';
import { READY_TIMEOUT_MS, phone, press, show, text, typeInto } from './lib/new-file-rig';
import { pressFileButton } from './lib/plan-chooser';

const S = F.sheet;
/** A sheet's head is a `header` in a modal dialog, over the page's own. */
const SHEET = ['landmark-no-duplicate-banner'];

const PLAN = `project p "Freeze plan" 2026-01-05 +3m {
  timezone "UTC"
  now 2026-01-14
}
resource ann "Ann"
resource bob "Bob"
task a "Design the parts" {
  effort 4d
  allocate ann
}
task b "Build" {
  depends !a
  effort 6d
  allocate bob
}
task r "Review with the customer" {
  effort 8d
  allocate ann
  complete 20
}
task w "Write up" {
  depends !r
  effort 2d
  allocate ann
}
`;
const BOOKINGS = 'plan-bookings.tji';
/** The day the tests freeze at: the review is behind by then, and nothing that waits for it has begun. */
const DAY = '2026-01-19';

const sheet = (page: Page): Locator => page.getByTestId('freeze-sheet');
const dateButton = (page: Page): Locator => page.getByTestId('status-date');
const card = (page: Page): Locator => page.getByTestId('status-date-card');
const notice = (page: Page): Locator => page.getByTestId('way-out');

async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['DETAIL_SHOTS'];
	if (!dir) return;
	await page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				.filter((a) => a.effect?.getTiming().iterations !== Infinity)
				.map((a) => a.finished.catch(() => null)),
		),
	);
	await page.screenshot({ path: `${dir}/freeze-${name}-${info.project.name}.png` });
}
/** The picture, and axe on what it shows, in the light theme and in the dark one. */
async function both(page: Page, info: TestInfo, name: string, include: string): Promise<void> {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.evaluate(() =>
			Promise.all(
				document
					.getAnimations()
					.filter((a) => a.effect?.getTiming().iterations !== Infinity)
					.map((a) => a.finished.catch(() => null)),
			),
		);
		if (scheme === 'light' || name === 'sheet') {
			await shot(page, info, scheme === 'light' ? name : `${name}-dark`);
		}
		const r = await new AxeBuilder({ page }).include(include).disableRules(SHEET).analyze();
		expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual(
			[],
		);
	}
	await page.emulateMedia({ colorScheme: 'light' });
}

/** The plan above, open and scheduled, in Text. */
async function open(page: Page, plan = PLAN): Promise<void> {
	await openWithHooks(page, 'ui-basic', 'files,edits');
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		pressFileButton(page, 'open-files'),
	]);
	await chooser.setFiles({ name: 'plan.tjp', mimeType: 'text/plain', buffer: Buffer.from(plan) });
	await expect.poll(() => text(page, 'plan.tjp'), { timeout: READY_TIMEOUT_MS }).toBe(plan);
	await expect
		.poll(async () => (await result(page))?.tasks.some((t) => t.id === 'w') ?? false, {
			timeout: READY_TIMEOUT_MS,
		})
		.toBe(true);
}

const result = (page: Page): Promise<ScheduleResult | null> =>
	page.evaluate(() =>
		(
			window as unknown as { __mainspringEdits: { result(): ScheduleResult | null } }
		).__mainspringEdits.result(),
	);

/** Every stretch of work before `DAY`, as task, person and minutes. */
async function past(page: Page): Promise<string[]> {
	const r = (await result(page))!;
	const day = (Date.parse(`${DAY}T00:00:00Z`) - Date.parse(r.project!.start)) / 60_000;
	return r.bookings
		.flatMap((b) =>
			b.intervals
				.filter(([from]) => from < day)
				.map(([from, to]) => `${b.task} ${b.resource} ${from}-${Math.min(to, day)}`),
		)
		.sort();
}

/** To where the status date is: the Work view on a desktop, the Plan tab's head on a phone. */
async function toStatusDate(page: Page, info: TestInfo): Promise<void> {
	if (phone(info)) {
		await page.getByRole('tablist', { name: 'Panels' }).getByRole('tab', { name: 'Plan' }).tap();
	} else {
		await page.getByRole('button', { name: 'Visual', exact: true }).click();
		await page
			.getByRole('radiogroup', { name: 'Views' })
			.getByRole('radio', { name: 'Work', exact: true })
			.click();
	}
	await expect(dateButton(page)).toBeVisible({ timeout: READY_TIMEOUT_MS });
}

async function openSheet(page: Page, info: TestInfo, picture = false): Promise<void> {
	await toStatusDate(page, info);
	await press(info, dateButton(page));
	await expect(card(page).getByTestId('freeze')).toBeVisible({ timeout: 30_000 });
	if (picture) await both(page, info, 'card', '[data-testid="status-date-card"]');
	await press(info, card(page).getByTestId('freeze'));
	await expect(sheet(page).getByTestId('freeze-date')).toBeVisible({ timeout: 30_000 });
}

/** Freezes at `DAY`; with `tick`, the review gets the work that is left of it. */
async function freeze(page: Page, info: TestInfo, tick = false): Promise<void> {
	await openSheet(page, info);
	const at = sheet(page);
	await at.getByTestId('freeze-date').fill(DAY);
	await expect(at.getByTestId('freeze-behind')).toContainText('Review with the customer');
	if (tick) {
		await press(info, at.getByRole('checkbox', { name: S.update('Review with the customer') }));
	}
	await press(info, at.getByTestId('freeze-preview'));
	await expect(at.getByTestId('freeze-summary')).toBeVisible({ timeout: READY_TIMEOUT_MS });
	await press(info, at.getByTestId('freeze-confirm'));
	await expect(at).toBeHidden();
	await expect.poll(() => text(page, 'plan.tjp')).toContain('trackingscenario');
}

const undo = (page: Page, info: TestInfo): Promise<void> =>
	press(
		info,
		phone(info)
			? page.getByTestId('undo')
			: page.getByTestId('toast').last().getByRole('button', { name: 'Undo' }),
	);

test.describe('freeze', () => {
	test.setTimeout(2 * READY_TIMEOUT_MS);

	test('freezes with a task behind, shows what moves, and one Undo gives the text back', async ({
		page,
	}, info) => {
		await open(page);
		await openSheet(page, info, true);
		const at = sheet(page);
		await expect(at.getByText(S.hint)).toBeVisible();
		await at.getByTestId('freeze-date').fill(DAY);

		const rows = at.getByTestId('freeze-behind');
		await expect(rows).toContainText(S.progress(20, 100));
		const box = at.getByRole('checkbox', { name: S.update('Review with the customer') });
		const left = at.getByRole('textbox', { name: S.leftOf('Review with the customer') });
		await expect(box).not.toBeChecked();
		await expect(left).toHaveValue('6.4d');
		await both(page, info, 'sheet', '[data-testid="freeze-sheet"]');

		// A later day than today is not offered, and said.
		await at.getByTestId('freeze-date').fill('2090-01-01');
		await expect(at.getByRole('alert')).toHaveText(S.later);
		await expect(at.getByTestId('freeze-preview')).toBeDisabled();
		// Later, the task that waits for the review has recorded work too: the row says so instead.
		await at.getByTestId('freeze-date').fill('2026-02-10');
		await expect(rows).toContainText(S.successor('Write up'));
		await expect(box).toBeHidden();
		await shot(page, info, 'blocked');
		await at.getByTestId('freeze-date').fill(DAY);

		// A "Work left" that cannot be read is said beside its row; nothing is tried.
		await left.fill('soon');
		await expect(box).toBeChecked();
		await press(info, at.getByTestId('freeze-preview'));
		await expect(at.getByRole('alert')).toHaveText(S.badLeft);
		await left.fill('7d');

		await press(info, at.getByTestId('freeze-preview'));
		// A picture only: the run of so small a plan may be over before it is taken.
		await shot(page, info, 'trying');
		const moved = at.getByTestId('freeze-moved');
		await expect(moved.locator('[data-task="w"]')).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await expect(at.getByTestId('freeze-summary')).toContainText(/other tasks? would move/);
		// Nothing is written before the yes.
		expect(await text(page, 'plan.tjp')).toBe(PLAN);
		await both(page, info, 'moves', '[data-testid="freeze-sheet"]');

		await press(info, at.getByTestId('freeze-confirm'));
		await expect(at).toBeHidden();
		await expect.poll(() => text(page, 'plan.tjp')).toContain(`include "${BOOKINGS}"`);
		expect(await text(page, BOOKINGS)).toContain('booking');
		await expect(dateButton(page)).toContainText(/Frozen before (Jan 19|19 Jan)/, {
			timeout: READY_TIMEOUT_MS,
		});
		await press(info, dateButton(page));
		await expect(card(page).getByTestId('frozen')).toContainText(/Frozen before/);
		await expect(card(page).getByTestId('unfreeze')).toBeVisible();
		await both(page, info, 'frozen', '[data-testid="status-date-card"]');
		await page.keyboard.press('Escape');

		await undo(page, info);
		await expect.poll(() => text(page, 'plan.tjp')).toBe(PLAN);
		expect(await text(page, BOOKINGS)).toBe('');
		await expect(dateButton(page)).toContainText('As of', { timeout: READY_TIMEOUT_MS });
	});

	test('a leave put into the past after a freeze changes nothing before the date', async ({
		page,
	}, info) => {
		await open(page);
		await freeze(page, info);
		await show(page, info, 'text');
		await expect.poll(() => past(page), { timeout: READY_TIMEOUT_MS }).not.toEqual([]);
		const before = await past(page);
		const finish = (await result(page))!.tasks.find((t) => t.id === 'w')!.scenarios['plan']!.end;

		await typeInto(
			page,
			'plan.tjp',
			'supplement resource ann {\n  leaves annual 2026-01-07 - 2026-01-09\n  leaves annual 2026-01-21 - 2026-01-23\n}\n',
		);
		// The leave after the date moves what is still to do, so the run is the one with the leaves.
		await expect
			.poll(
				async () => (await result(page))!.tasks.find((t) => t.id === 'w')!.scenarios['plan']!.end,
				{
					timeout: READY_TIMEOUT_MS,
				},
			)
			.not.toBe(finish);
		expect(await past(page)).toEqual(before);
	});

	test('an error of the frozen plan offers the way out, and the plan schedules after it', async ({
		page,
	}, info) => {
		await open(page);
		await freeze(page, info);
		await show(page, info, 'text');
		await expect(notice(page)).toBeHidden();
		// The review is recorded, and now may not begin before a later day.
		await typeInto(page, 'plan.tjp', 'supplement task r {\n  start 2026-01-26\n}\n');
		await expect(notice(page)).toContainText(F.way.title, { timeout: READY_TIMEOUT_MS });
		await both(page, info, 'error', '[data-testid="way-out"]');

		await press(info, notice(page).getByRole('button', { name: F.way.find }));
		await expect(notice(page)).toContainText(F.way.clear('Review with the customer'), {
			timeout: READY_TIMEOUT_MS,
		});
		await both(page, info, 'way-out', '[data-testid="way-out"]');
		const before = await text(page, BOOKINGS);
		await press(info, notice(page).getByRole('button', { name: F.way.clearButton }));
		await expect(notice(page)).toBeHidden({ timeout: READY_TIMEOUT_MS });
		expect(await text(page, BOOKINGS)).not.toBe(before);
		await expect
			.poll(async () => (await result(page))?.ok, { timeout: READY_TIMEOUT_MS })
			.toBe(true);
	});

	test('unfreezes, with its Undo, and freezes again', async ({ page }, info) => {
		await open(page);
		await freeze(page, info);
		const frozen = await text(page, 'plan.tjp');
		const work = await text(page, BOOKINGS);
		await expect(dateButton(page)).toContainText('Frozen before', { timeout: READY_TIMEOUT_MS });

		await press(info, dateButton(page));
		await press(info, card(page).getByTestId('unfreeze'));
		await expect.poll(() => text(page, 'plan.tjp')).not.toContain('include');
		expect(await text(page, BOOKINGS)).not.toContain('booking ');
		await expect(dateButton(page)).toContainText('As of', { timeout: READY_TIMEOUT_MS });
		await undo(page, info);
		await expect.poll(() => text(page, 'plan.tjp')).toBe(frozen);
		expect(await text(page, BOOKINGS)).toBe(work);

		await expect(dateButton(page)).toContainText('Frozen before', { timeout: READY_TIMEOUT_MS });
		await press(info, dateButton(page));
		await press(info, card(page).getByTestId('freeze'));
		const at = sheet(page);
		await expect(at.getByRole('heading', { name: 'Freeze again' })).toBeVisible();
		await at.getByTestId('freeze-date').fill('2026-01-21');
		await press(info, at.getByTestId('freeze-preview'));
		await press(info, at.getByTestId('freeze-confirm'));
		await expect(at).toBeHidden({ timeout: READY_TIMEOUT_MS });
		await expect(dateButton(page)).toContainText(/(Jan 21|21 Jan)/, { timeout: READY_TIMEOUT_MS });
	});

	test('work recorded on a frozen day takes the place of what was frozen, and says whose', async ({
		page,
	}, info) => {
		await open(page);
		await freeze(page, info);
		const [frozen, work] = [await text(page, 'plan.tjp'), await text(page, BOOKINGS)];
		// The freeze has Ann on the review that day.
		expect(work).toContain('2026-01-07');
		if (phone(info)) await page.locator('#tab-work').tap();
		const view = page.getByTestId('work-view');
		await press(info, view.getByRole('button', { name: 'Ann' }));
		const design = view.locator('[data-card="a"]');
		await press(info, design.locator('.head'));
		await press(info, design.getByTestId('record-open'));
		const form = page.getByTestId('record-work');
		await press(info, form.getByRole('button', { name: T.record.other }));
		await form.getByLabel(T.record.from, { exact: true }).fill('2026-01-07');
		await form.getByLabel(T.record.to, { exact: true }).fill('2026-01-07');
		const replaces = form.getByTestId('record-replaces');
		await expect(replaces).toHaveText(T.record.replaces(['Review with the customer']), {
			timeout: 30_000,
		});
		await form.scrollIntoViewIfNeeded();
		await shot(page, info, 'record');
		const r = await new AxeBuilder({ page }).include('[data-testid="record-work"]').analyze();
		expect(r.violations.map((v) => v.id)).toEqual([]);

		await press(info, form.getByRole('button', { name: T.record.record, exact: true }));
		await expect
			.poll(() => text(page, 'plan.tjp'))
			.toContain('booking ann 2026-01-07 - 2026-01-08');
		expect(await text(page, BOOKINGS)).not.toBe(work);
		await expect
			.poll(async () => (await result(page))?.ok, { timeout: READY_TIMEOUT_MS })
			.toBe(true);
		await undo(page, info);
		await expect.poll(() => text(page, 'plan.tjp')).toBe(frozen);
		expect(await text(page, BOOKINGS)).toBe(work);
	});

	test('the whole freeze goes by keyboard', async ({ page }, info) => {
		test.skip(phone(info), 'a keyboard is the desktop');
		await open(page);
		await toStatusDate(page, info);
		await dateButton(page).press('Enter');
		await expect(card(page).getByTestId('freeze')).toBeVisible({ timeout: 30_000 });
		await card(page).getByTestId('freeze').press('Enter');
		const at = sheet(page);
		await expect(at.getByTestId('freeze-date')).toBeVisible({ timeout: 30_000 });
		await at.getByTestId('freeze-date').fill(DAY);
		// Escape closes, and the focus goes back to the date.
		await page.keyboard.press('Escape');
		await expect(at).toBeHidden();
		await expect(dateButton(page)).toBeFocused();

		await page.keyboard.press('Enter');
		await card(page).getByTestId('freeze').press('Enter');
		await at.getByTestId('freeze-date').fill(DAY);
		const box = at.getByRole('checkbox', { name: S.update('Review with the customer') });
		await box.focus();
		await page.keyboard.press('Space');
		await expect(box).toBeChecked();
		await at.getByTestId('freeze-preview').press('Enter');
		// The focus moves to what the trial found, inside the dialog.
		await expect(at.getByTestId('freeze-summary')).toBeFocused({ timeout: READY_TIMEOUT_MS });
		await page.keyboard.press('Tab');
		await page.keyboard.press('Tab');
		await expect(at.getByTestId('freeze-confirm')).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(at).toBeHidden();
		await expect.poll(() => text(page, 'plan.tjp')).toContain('trackingscenario');
	});

	test('a preview goes when another plan opens, and is not written into that one', async ({
		page,
	}, info) => {
		await open(page);
		const [chooser] = await Promise.all([
			page.waitForEvent('filechooser'),
			pressFileButton(page, 'open-files'),
		]);
		await openSheet(page, info);
		const at = sheet(page);
		await at.getByTestId('freeze-date').fill(DAY);
		await press(info, at.getByTestId('freeze-preview'));
		await expect(at.getByTestId('freeze-confirm')).toBeVisible({ timeout: READY_TIMEOUT_MS });
		// With its year once that is no longer this one.
		await expect(at.getByTestId('freeze-summary')).toContainText(
			/Work before (Jan 19|19 Jan)(,? 2026)? is/,
		);

		const other = PLAN.replace('"Freeze plan"', '"Another plan"').replace('effort 6d', 'effort 3d');
		await chooser.setFiles({
			name: 'plan.tjp',
			mimeType: 'text/plain',
			buffer: Buffer.from(other),
		});
		await expect(at).toBeHidden({ timeout: READY_TIMEOUT_MS });
		await expect.poll(() => text(page, 'plan.tjp'), { timeout: READY_TIMEOUT_MS }).toBe(other);
	});

	test('today cannot be frozen under a later status date, and says to change that', async ({
		page,
	}, info) => {
		const day = (ago: number): string =>
			new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
		await open(page, PLAN.replace('2026-01-05', day(7)).replace('2026-01-14', `${day(0)}-23:00`));
		await openSheet(page, info);
		await expect(sheet(page).getByTestId('freeze-refused')).toContainText(S.statusLater);
		await expect(sheet(page).getByTestId('freeze-preview')).toBeDisabled();
	});

	test('freezes from the plan settings too', async ({ page }, info) => {
		await open(page);
		await show(page, info, 'gantt');
		const settings = await openPlanSettings(page);
		await openSettings(settings, 'now');
		await expect(settings.getByTestId('freeze')).toBeVisible({ timeout: 30_000 });
		await shot(page, info, 'settings');
		await press(info, settings.getByTestId('freeze'));
		await expect(sheet(page).getByTestId('freeze-date')).toBeVisible({ timeout: 30_000 });
		await press(info, sheet(page).getByRole('button', { name: S.cancel, exact: true }));
		await expect(sheet(page)).toBeHidden();
	});
});
