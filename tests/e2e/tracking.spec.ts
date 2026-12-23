// SPDX-License-Identifier: GPL-2.0-or-later
// Tracking (phase-5.md, release 4; ADR-0023) on the desktop, the Pixel 7 and the iPhone 14: the status date
// where progress is shown, recorded beside expected progress, and recording work. With DETAIL_SHOTS=<folder> it writes the pictures.
import AxeBuilder from '@axe-core/playwright';
import { engineIdle } from './lib/settle';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import type { ScheduleResult } from '../../src/engine/protocol';
import { progressStrings as P } from '../../src/lib/strings';
import { lanesStrings as L } from '../../src/lib/strings-lanes';
import { trackingStrings as T } from '../../src/lib/strings-tracking';
import { workStrings as W } from '../../src/lib/strings-work';
import { Rig } from './lib/gantt-rig';
import { LanesRig } from './lib/lanes-rig';
import { READY_TIMEOUT_MS, phone, press, text } from './lib/new-file-rig';

const R = T.record;

async function openWork(page: Page, info: TestInfo): Promise<void> {
	await page.goto(
		`/app?sample=ui-people&hooks=edits${phone(info) ? '' : '&mode=visual&view=work'}`,
	);
	if (phone(info)) await page.locator('#tab-work').tap();
	await expect(page.getByTestId('work-slot')).toContainText('As of', { timeout: READY_TIMEOUT_MS });
}
/** The days Dee works on the survey before the status date, and whether they work on it after. */
async function booked(page: Page): Promise<{ past: number[]; later: boolean }> {
	const r = await page.evaluate(() =>
		(
			window as unknown as { __mainspringEdits: { result(): ScheduleResult | null } }
		).__mainspringEdits.result(),
	);
	const project = r!.project!;
	const now = (Date.parse(project.now) - Date.parse(project.start)) / 60_000;
	const mine = r!.bookings
		.filter((b) => b.task === 'discover.survey' && b.resource === 'dee')
		.flatMap((b) => b.intervals);
	const past = mine.filter(([a]) => a < now).map(([a]) => Math.floor(a / 1440));
	return { past: [...new Set(past)], later: mine.some(([a]) => a >= now) };
}
async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['DETAIL_SHOTS'];
	if (dir) await page.screenshot({ path: `${dir}/track-${name}-${info.project.name}.png` });
}
async function axe(page: Page, on: string): Promise<void> {
	const r = await new AxeBuilder({ page }).include(on).analyze();
	expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}

test.describe('tracking', () => {
	test.setTimeout(READY_TIMEOUT_MS);

	test('the status date is set where progress is shown, and can follow today again', async ({
		page,
	}, info) => {
		await openWork(page, info);
		const before = await text(page);
		const button = page.getByTestId('status-date');
		const card = page.getByTestId('status-date-card');
		await press(info, button);
		await expect(card).toBeVisible();
		await shot(page, info, 'status-date');
		await axe(page, '[data-testid="status-date-card"]');
		const field = card.getByLabel(T.statusDate.title, { exact: true });
		await field.fill('2026-03-20');
		await field.press('Enter');
		await expect(button).toContainText('20', { timeout: READY_TIMEOUT_MS });
		expect(await text(page)).toContain('now 2026-03-20');
		await press(info, card.getByRole('button', { name: T.statusDate.follow }));
		await expect(card).toContainText(T.statusDate.follows);
		expect(await text(page)).not.toMatch(/^\s*now /m);
		await expect(page.getByTestId('work-slot')).not.toContainText(W.asOfPlan);
		await page.keyboard.press('Escape');
		const rig = new Rig(page, info);
		await rig.undoNewest();
		await rig.undoNewest();
		await expect.poll(() => text(page)).toBe(before);
	});

	test('a task off its expected progress shows both numbers, on the board and in its details', async ({
		page,
	}, info) => {
		await openWork(page, info);
		await press(info, page.getByTestId('work-view').getByRole('button', { name: 'Dee' }));
		const survey = page.getByTestId('work-view').locator('[data-card="discover.survey"]');
		// Four days from 2 March: due on the 5th, and 60 % is what the plan records.
		await expect(survey).toContainText(P.beside(60, 100));
		await press(info, survey.locator('.head'));
		await expect(survey).toContainText(P.expected(100));
		await shot(page, info, 'badge');
		await axe(page, '[data-testid="work-slot"]');
		await press(
			info,
			phone(info)
				? page.getByTestId('work-view').getByRole('tab', { name: W.segment.board })
				: page.getByTestId('work-slot').getByRole('radio', { name: W.segment.board }),
		);
		await shot(page, info, 'badge-board');
	});

	test('two days of work are one booking line, and the rest is planned after the status date', async ({
		page,
	}, info) => {
		await openWork(page, info);
		const before = await text(page);
		await press(info, page.getByTestId('work-view').getByRole('button', { name: 'Dee' }));
		const survey = page.getByTestId('work-view').locator('[data-card="discover.survey"]');
		await press(info, survey.locator('.head'));
		await press(info, survey.getByTestId('record-open'));
		const form = page.getByTestId('record-work');
		await expect(form).toBeVisible();
		await form.scrollIntoViewIfNeeded();
		await shot(page, info, 'record');
		await axe(page, '[data-testid="record-work"]');

		// Days without working time are refused before anything is written.
		await form.getByLabel(R.from, { exact: true }).fill('2026-03-07');
		await form.getByLabel(R.to, { exact: true }).fill('2026-03-08');
		await press(info, form.getByRole('button', { name: R.record, exact: true }));
		await expect(form.getByRole('alert')).toHaveText(R.problem['day-off']('Dee'));
		expect(await text(page)).toBe(before);

		await form.getByLabel(R.from, { exact: true }).fill('2026-03-03');
		await form.getByLabel(R.to, { exact: true }).fill('2026-03-04');
		await press(info, form.getByRole('button', { name: R.record, exact: true }));
		await expect(form.getByRole('list', { name: R.recorded })).toContainText('Mar 3 – Mar 4');
		const lines = (await text(page)).split('\n');
		const added = lines.filter((l) => !before.split('\n').includes(l));
		expect(added.map((l) => l.trim())).toEqual([
			'booking dee 2026-03-03 - 2026-03-05 { sloppy 2 }',
		]);
		await shot(page, info, 'recorded');

		// The days shut, so that a second press does not record the next ones as well.
		await expect(form.getByRole('button', { name: R.other })).toBeFocused();
		await expect(form.getByLabel(R.from, { exact: true })).toHaveCount(0);

		// What the engine made of it: those two days, and nothing else before the status date.
		await expect.poll(() => booked(page)).toEqual({ past: [1, 2], later: true });

		await press(info, form.getByRole('button', { name: R.remove('Dee', 'Mar 3 – Mar 4') }));
		await expect.poll(() => text(page)).toBe(before);
	});

	test('a person’s lane records their work, and the bar shows it', async ({ page }, info) => {
		const rig = await LanesRig.openLanes(page, info, 'ui-people');
		const bar = await rig.barPoint('dee', 'discover.survey');
		await rig.tap(bar);
		// A finger's first tap selects.
		if (rig.touch) await rig.tap(bar);
		const details = rig.root.getByTestId('cell-details');
		await expect(details).toBeVisible();
		// Opened straight on this view, the side panel shows the task as well (it waited for the Gantt).
		if (!rig.touch) await expect(page.locator('body')).toContainText('discover.survey');
		await press(info, details.getByRole('button', { name: `${W.record}, Survey` }));
		const form = details.getByTestId('record-work');
		await expect(form.getByLabel(R.from, { exact: true })).toHaveValue('2026-03-02');
		// The lane is the person: there is nobody else to pick.
		await expect(form.getByLabel(R.person, { exact: true })).toHaveCount(0);
		await form.scrollIntoViewIfNeeded();
		await shot(page, info, 'lane-form');
		await axe(page, '[data-testid="cell-details"]');
		await form.getByLabel(R.to, { exact: true }).fill('2026-03-03');
		await press(info, form.getByRole('button', { name: R.record, exact: true }));
		await expect
			.poll(() => text(page))
			.toContain('booking dee 2026-03-02 - 2026-03-04 { sloppy 2 }');
		await expect(form.getByRole('list', { name: R.recorded })).toContainText('Mar 2 – Mar 3');
		await press(info, details.getByRole('button', { name: 'Close', exact: true }));
		await rig.barPoint('dee', 'discover.survey');
		await shot(page, info, 'lane');
		if (rig.touch) return;
		// The recorded days move Findings to the next week: the lanes are the new schedule's first.
		await engineIdle(page);
		// The form is one person's: the days typed for one are not kept for another.
		const findings = details.getByRole('button', { name: `${W.record}, Findings` });
		await rig.tap(await rig.barPoint('ana', 'discover.findings'));
		await findings.click();
		await expect(form.getByRole('heading')).toHaveText(R.titleFor('Ana'));
		const from = form.getByLabel(R.from, { exact: true });
		if ((await from.count()) === 0) await form.getByRole('button', { name: R.other }).click();
		await from.fill('2026-03-12');
		await rig.tap(await rig.barPoint('dee', 'discover.findings'));
		await expect(form.getByRole('heading')).toHaveText(R.titleFor('Dee'));
		const days = form.locator('input[type="date"]');
		expect(
			await days.evaluateAll((e) => e.map((x) => (x as HTMLInputElement).value)),
		).not.toContain('2026-03-12');
		// The legend is one press away.
		await page.getByTestId('lanes-legend-chip').click();
		const shown = page.getByText(L.legend.recorded, { exact: true }).filter({ visible: true });
		await expect(shown).toHaveCount(1);
		await shot(page, info, 'lane-legend');
	});

	test('the Gantt says both numbers for a task off its expected progress', async ({
		page,
	}, info) => {
		await page.goto(`/app?sample=ui-people${phone(info) ? '' : '&mode=visual&view=gantt'}`);
		if (phone(info)) await page.locator('#tab-gantt').tap();
		const row = page.getByRole('row', { name: /Survey/ });
		// The rows are there before the first schedule is.
		await expect(row).toContainText('Mar 5', { timeout: READY_TIMEOUT_MS });
		await press(info, row);
		await expect(page.locator('body')).toContainText(P.beside(60, 100));
		await shot(page, info, 'gantt');
	});
});
