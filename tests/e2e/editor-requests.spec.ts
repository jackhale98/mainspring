// SPDX-License-Identifier: GPL-2.0-or-later
// The editor requests moved before the Phase 4 gate (phase-4.md section 36), on desktop, Pixel 7 and
// iPhone 14:
// - T29, the text size: chosen in Settings, shown at once in the open editor (whose lines are measured
//   again), kept over a reload, and never under 16 px on a touch device;
// - T30, jump to definition across files: F12, a click with Ctrl or Cmd, the docs sheet's button for a
//   finger, and a note where there is nothing to go to.
import type { Page } from '@playwright/test';
import { expect, test } from './lib/fixtures';
import { axeClean, closeSettings, openSettingsFromPanel, settings } from './lib/settings-rig';
import { READY_TIMEOUT_MS, editor, openApp, wordBox } from './lib/text-mode';
import { editorStrings } from '../../src/lib/strings';

test.setTimeout(READY_TIMEOUT_MS + 60_000);

const SAMPLE = 'ui-multifile';
const fontSize = (page: Page): Promise<number> =>
	editor(page).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
const line = (page: Page, text: string | RegExp) => page.locator('.cm-line', { hasText: text });

/** Scrolls the editor until a line is drawn (it draws only what is near the screen), and gives it. */
async function drawn(page: Page, text: string | RegExp) {
	const at = line(page, text);
	await expect(async () => {
		await page.locator('.cm-scroller').evaluate((el) => el.scrollBy(0, el.clientHeight / 2));
		await expect(at).toHaveCount(1, { timeout: 200 });
	}).toPass({ timeout: 15_000 });
	await at.scrollIntoViewIfNeeded();
	return at;
}

test.describe('T29: the editor text size', () => {
	test('is chosen in Settings, shows at once and is kept', async ({ page, hasTouch }) => {
		await openApp(page, SAMPLE);
		expect(await fontSize(page)).toBe(16);
		const before = (await line(page, 'project uimulti').boundingBox())!.height;
		await openSettingsFromPanel(page);
		const select = settings(page).getByLabel('Text size');
		await expect(select).toHaveValue('standard');
		expect(await select.locator('option').allTextContents()).toEqual([
			...(hasTouch ? [] : ['Small']),
			'Standard',
			'Large',
			'Larger',
			'Largest',
		]);
		await select.selectOption('largest');
		await axeClean(page, 'Settings with the text size');
		await closeSettings(page);
		await expect.poll(() => fontSize(page)).toBe(24);
		expect((await line(page, 'project uimulti').boundingBox())!.height).toBeGreaterThan(
			before * 1.3,
		);
		// The gutter follows the lines: each number is level with its line.
		const top = async (sel: string, text: string): Promise<number> =>
			(await page.locator(sel, { hasText: text }).first().boundingBox())!.y;
		await expect
			.poll(async () =>
				Math.abs(
					(await top('.cm-line', 'macro owner')) -
						(await top('.cm-lineNumbers .cm-gutterElement', '10')),
				),
			)
			.toBeLessThan(3);
		await page.reload();
		await expect(editor(page)).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await expect.poll(() => fontSize(page)).toBe(24);
	});

	test('a Small kept elsewhere is still 16 px for a finger', async ({ page, hasTouch }) => {
		await page.addInitScript(() => localStorage.setItem('mainspring.editor.size', 'small'));
		await openApp(page, SAMPLE);
		await expect.poll(() => fontSize(page)).toBe(hasTouch ? 16 : 14);
	});
});

test.describe('T30: jump to definition', () => {
	const inPeople = (page: Page) => expect(editor(page)).toHaveAccessibleName(/people\.tji/);

	test('F12 goes to the declaration in another file; on nothing it says so', async ({ page }) => {
		await openApp(page, SAMPLE);
		await (await drawn(page, /^\s*allocate ben$/)).click();
		await page.keyboard.press('End');
		await page.keyboard.press('F12');
		await inPeople(page);
		await expect(page.locator('.cm-activeLine')).toContainText('resource ben');
		await line(page, 'resource ben').click();
		await page.keyboard.press('Home');
		await page.keyboard.press('F12');
		await expect(page.getByText(editorStrings.noDefinition)).toBeVisible();
	});

	test('a click with Ctrl or Cmd goes there', async ({ page, hasTouch }) => {
		test.skip(hasTouch, 'a finger has no modifier key: the docs sheet’s button is for it');
		await openApp(page, SAMPLE);
		const l = await drawn(page, /^\s*supplement task delivery\.build/);
		const box = await wordBox(l, 'delivery.build');
		await page.keyboard.down('ControlOrMeta');
		await page.mouse.click(box.x + box.width - 6, box.y + box.height / 2);
		await page.keyboard.up('ControlOrMeta');
		await expect(editor(page)).toHaveAccessibleName(/delivery\.tji/);
		await expect(page.locator('.cm-activeLine')).toContainText('task build');
	});

	test('the docs sheet has a button for it', async ({ page }) => {
		await openApp(page, SAMPLE);
		await (await drawn(page, /^\s*allocate ben$/)).click();
		await page.keyboard.press('End');
		await page.getByRole('button', { name: 'Docs' }).click();
		const go = page.getByTestId('docs-go-to-definition');
		await expect(go).toBeVisible();
		await axeClean(page, 'the docs sheet with the button');
		await go.click();
		await expect(page.getByRole('dialog', { name: 'Documentation' })).toBeHidden();
		await inPeople(page);
		// Already on the declaration: nowhere to go.
		await line(page, 'resource ben').click();
		await page.getByRole('button', { name: 'Docs' }).click();
		await expect(page.getByRole('dialog', { name: 'Documentation' })).toBeVisible();
		await expect(go).toHaveCount(0);
	});
});
