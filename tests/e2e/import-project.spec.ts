// SPDX-License-Identifier: GPL-2.0-or-later
// Import from Microsoft Project (ADR-0027; phase-5.md, release 7), on every project, with the real worker and
// engine: the plan chooser's button takes a Project XML file, the report says what became of it, "Open plan"
// opens it as a copy with its baseline, and a file that is no plan gets one message and leaves the
// open plan alone. What the converter makes of a file is src/lib/import/msproject's own tests.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { chooserStrings as C } from '../../src/lib/strings-chooser';
import { importStrings as S } from '../../src/lib/strings-import';
import { asProjectDevice, currentPlan, fileButton, openChooser } from './lib/plan-chooser';
import { openWithHooks } from './lib/folder-rig';
import { engineIdle } from './lib/settle';
import { READY_TIMEOUT_MS, strip } from './lib/text-mode';

const SHOTS = process.env.IMPORT_SHOTS;
test.setTimeout(READY_TIMEOUT_MS * 2 + 60_000);
// Project's files have no time zone: the browser's is used, so the same one everywhere.
test.use({ timezoneId: 'Europe/Berlin' });

const fixture = (name: string): string => `tests/fixtures/msproject/${name}.xml`;
const sheet = (page: Page) => page.getByTestId('import-sheet');

async function choose(page: Page, file: Parameters<Page['setInputFiles']>[1]): Promise<void> {
	await openChooser(page);
	const picker = page.waitForEvent('filechooser');
	await fileButton(page, 'import-project').click();
	await (await picker).setFiles(file);
	await expect(sheet(page)).toBeVisible();
}
async function axe(page: Page): Promise<void> {
	const r = await new AxeBuilder({ page }).include('[data-testid="import-sheet"]').analyze();
	expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}
async function shot(page: Page, name: string, project: string): Promise<void> {
	if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${project}.png` });
}

test.beforeEach(async ({ page }, info) => {
	await asProjectDevice(page, info);
	await openWithHooks(page);
});

test('a Project file is reported on, then opens as a plan kept here', async ({ page }, info) => {
	await choose(page, fixture('left-out'));
	await expect(page.getByTestId('import-name')).toHaveText('Left-out');
	const dates = sheet(page).locator('[data-part="import-dates"]');
	await expect(dates).not.toContainText(S.checking, { timeout: READY_TIMEOUT_MS });
	await expect(dates).not.toContainText(S.unscheduled);
	// A line opens to the tasks it is about.
	const split = sheet(page).locator('[data-kind="split"]');
	await expect(split).toContainText(S.note.split[0]);
	await expect(split.locator('.names')).toBeHidden();
	await split.locator('summary').click();
	await expect(split.locator('.names')).toBeVisible();
	await axe(page);
	await shot(page, 'report', info.project.name);
	await page.getByTestId('import-open').click();
	await expect(sheet(page)).toBeHidden();
	await expect(currentPlan(page)).toHaveText('Left-out');
	await expect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
	// Kept: a reload opens it again.
	await page.reload();
	await expect(currentPlan(page)).toHaveText('Left-out', { timeout: READY_TIMEOUT_MS });
});

test('dates that differ from Project are listed, with both', async ({ page }, info) => {
	await choose(page, fixture('work'));
	const dates = sheet(page).locator('[data-part="import-dates"]');
	await expect(dates.locator('summary')).toBeVisible({ timeout: READY_TIMEOUT_MS });
	await dates.locator('summary').click();
	await expect(dates.locator('.names li').first()).toContainText('→');
	await axe(page);
	await shot(page, 'dates', info.project.name);
});

test('a file that is no plan gets one message, and the open plan stays', async ({ page }, info) => {
	const was = (await currentPlan(page).textContent()) ?? '';
	const mpp = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
	await choose(page, { name: 'plan.mpp', mimeType: 'application/octet-stream', buffer: mpp });
	await expect(page.getByTestId('import-failed')).toHaveText(S.failure.mpp);
	await axe(page);
	await shot(page, 'mpp', info.project.name);
	// Another try from the same place: a file that is cut off, then a good one.
	const again = async (file: Parameters<Page['setInputFiles']>[1]): Promise<void> => {
		const picker = page.waitForEvent('filechooser');
		await sheet(page).getByRole('button', { name: S.choose }).click();
		await (await picker).setFiles(file);
	};
	await again({ name: 'cut.xml', mimeType: 'text/xml', buffer: Buffer.from('<Project><Tasks>') });
	await expect(page.getByTestId('import-failed')).toHaveText(S.failure['cut-off']);
	// The button went with the message it was under: the focus is in the sheet, at its start.
	await expect(sheet(page).locator('.body')).toBeFocused();
	await again(fixture('outline'));
	await expect(sheet(page).locator('[data-part="import-dates"]')).toContainText(S.same, {
		timeout: READY_TIMEOUT_MS,
	});
	await shot(page, 'exact', info.project.name);
	await sheet(page).getByRole('button', { name: S.cancel }).click();
	await expect(sheet(page)).toBeHidden();
	await expect(currentPlan(page)).toHaveText(was);
});

test('a Project file chosen with "Open files…" is imported too', async ({ page }) => {
	await openChooser(page);
	const picker = page.waitForEvent('filechooser');
	await fileButton(page, 'open-files').click();
	// The browser's own picker shows only what is accepted; the test's does not look.
	expect(await page.getByTestId('plan-open-files-input').getAttribute('accept')).toContain('.xml');
	await (await picker).setFiles(fixture('outline'));
	await expect(sheet(page)).toBeVisible();
	await expect(page.getByTestId('import-name')).not.toBeEmpty();
	expect(C.actions['import-project'].label).toContain('Microsoft Project');
});

test('a plan past the limits is refused in the sheet, and one that opens can be cancelled', async ({
	page,
}) => {
	const was = (await currentPlan(page).textContent()) ?? '';
	const note = 'All of it. '.repeat(150);
	const task = (i: number): string =>
		`<Task><UID>${i}</UID><ID>${i}</ID><Name>T${i}</Name><OutlineLevel>1</OutlineLevel><Duration>PT8H0M0S</Duration><Notes>${note}</Notes></Task>`;
	const tasks = Array.from({ length: 1500 }, (_, i) => task(i + 1)).join('');
	const large = `<Project xmlns="http://schemas.microsoft.com/project"><Title>Large</Title><StartDate>2026-03-02T08:00:00</StartDate><Tasks>${tasks}</Tasks></Project>`;
	await choose(page, { name: 'large.xml', mimeType: 'text/xml', buffer: Buffer.from(large) });
	await expect(page.getByTestId('import-failed')).toHaveText(S.failure['plan-too-large']);
	const picker = page.waitForEvent('filechooser');
	await sheet(page).getByRole('button', { name: S.choose }).click();
	await (await picker).setFiles(fixture('outline'));
	await expect(page.getByTestId('import-name')).toBeVisible();
	// Cancel in the same moment as "Open plan": the plan that was open stays.
	await page.evaluate((cancel) => {
		const root = document.querySelector('[data-testid="import-sheet"]');
		root?.querySelector<HTMLElement>('[data-testid="import-open"]')?.click();
		[...(root?.querySelectorAll('button') ?? [])].find((b) => b.textContent === cancel)?.click();
	}, S.cancel);
	await expect(sheet(page)).toBeHidden();
	await engineIdle(page);
	await expect(currentPlan(page)).toHaveText(was);
});
