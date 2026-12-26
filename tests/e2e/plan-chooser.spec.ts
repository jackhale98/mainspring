// SPDX-License-Identifier: GPL-2.0-or-later
// The plan chooser (phase-4.md 4, 11.1, 12.3, 13.4, 25; T15), on every project: the plan chip opens
// it (a popover on a desktop, a full-height sheet on a tablet and a phone); it lists New plan…, the
// plans kept here, the Open and save group and the samples, marks the open plan, and opens a plan by a tap;
// the file buttons are the ones this browser can do (a capability, not a project), and each opens its
// picker from its own tap (`filechooser` fires, and the folder picker's stand-in sees a user
// activation); it is operable by keyboard (arrows, Home and End, Enter; Escape closes and the focus
// goes back to the chip); axe finds nothing with it open, light and dark; and its rows are 44 px on a
// phone. The pictures are plan-chooser-screenshots.spec.ts.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { strings } from '../../src/lib/strings';
import { chooserStrings as C } from '../../src/lib/strings-chooser';
import { isIphone, isTouch } from './lib/gantt-rig';
import { hasFolderApi, withPicker } from './lib/folder-rig';
import {
	asApple,
	asProjectDevice,
	chip,
	chooseSample,
	chooserPanel,
	closeChooser,
	currentPlan,
	fileButton,
	keptPlans,
	openChooser,
	sampleRows,
} from './lib/plan-chooser';
import { modKey } from './lib/keys';
import { panelSettled } from './lib/settle';
import { READY_TIMEOUT_MS, editor, openApp } from './lib/text-mode';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const SAMPLE = 'ui-basic';

test.setTimeout(READY_TIMEOUT_MS * 2 + 60_000);

test.beforeEach(async ({ page }, info) => {
	await withPicker(page);
	// An iPhone says so (Playwright's WebKit keeps the host's platform), so that its branch is the one tested.
	await asProjectDevice(page, info);
	// The picker's stand-in counts the times the app calls it.
	await page.addInitScript(() => {
		const w = window as unknown as { showDirectoryPicker?: () => Promise<unknown> };
		const was = w.showDirectoryPicker;
		if (typeof was !== 'function') return;
		w.showDirectoryPicker = function (...args: []) {
			sessionStorage.setItem(
				'picker-calls',
				String(Number(sessionStorage.getItem('picker-calls') ?? '0') + 1),
			);
			return was.apply(this, args);
		};
	});
});

async function axeOpen(page: Page, what: string): Promise<void> {
	const r = await new AxeBuilder({ page })
		.include('[data-testid="plan-chip"]')
		.include('[data-testid="plan-chooser"]')
		.withTags(TAGS)
		.analyze();
	expect(
		r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
		what,
	).toEqual([]);
}

test('opens from the chip with New plan… first, then Files and the samples, and marks the open plan', async ({
	page,
}, info) => {
	await openApp(page, SAMPLE);
	// The name is the visible text behind "Plan:".
	await expect(chip(page)).toHaveAccessibleName(
		new RegExp(`^${strings.topBar.plan(strings.samples[SAMPLE])}`),
	);
	await expect(chip(page)).toHaveAttribute('aria-expanded', 'false');
	await openChooser(page);
	await expect(chip(page)).toHaveAttribute('aria-expanded', 'true');
	// A popover beside the chip on a desktop, a sheet on a tablet and a phone (user, 2026-11-30).
	const sheet = (page.viewportSize()?.width ?? 1280) < 1024;
	await expect(chooserPanel(page)).toHaveJSProperty('tagName', sheet ? 'DIALOG' : 'DIV');
	await expect(chooserPanel(page).getByRole('heading', { name: C.title, level: 2 })).toBeVisible();
	// The chip says it opens a dialog: both forms are one, named by their heading.
	await expect(chip(page)).toHaveAttribute('aria-haspopup', 'dialog');
	await expect(page.getByRole('dialog', { name: C.title })).toBeVisible();
	const order = await chooserPanel(page).evaluate((el) =>
		[...el.querySelectorAll('[data-testid="plan-chooser-body"] :is(h3, button)')].map((e) =>
			e.tagName === 'H3' ? `group:${e.textContent}` : e.getAttribute('data-action') || 'plan',
		),
	);
	// A phone has the way to Reports above it: there is no tab for them (ADR-0031).
	const views = info.project.name === 'desktop' ? [] : ['reports'];
	expect(order.slice(0, views.length + 1)).toEqual([...views, 'new-plan']);
	expect(order.indexOf('group:Open and save')).toBeGreaterThan(0);
	expect(order.indexOf('group:Samples')).toBeGreaterThan(order.indexOf('group:Open and save'));
	// The open plan is marked (a check, aria-current), once.
	await expect(chooserPanel(page).locator('[aria-current="true"]')).toHaveCount(1);
	await expect(chooserPanel(page).locator(`[data-plan="${SAMPLE}"]`)).toHaveAttribute(
		'aria-current',
		'true',
	);
	// Open files and Export are in every browser; the folder buttons only where it has the API.
	await expect(fileButton(page, 'open-files')).toBeVisible();
	await expect(fileButton(page, 'export')).toBeVisible();
	// GitHub needs no capability of the browser (T15): open anywhere, save for a plan only in this browser.
	await expect(fileButton(page, 'open-github')).toBeVisible();
	await expect(fileButton(page, 'save-to-github')).toBeVisible();
	const folders = await hasFolderApi(page);
	await expect(fileButton(page, 'open-folder')).toHaveCount(folders ? 1 : 0);
	await expect(fileButton(page, 'save-to')).toHaveCount(folders ? 1 : 0);
	// An iPhone cannot import a folder (it has the input attribute and nothing to pick); others can.
	await expect(fileButton(page, 'import-folder')).toHaveCount(isIphone(info) ? 0 : 1);
	expect(await sampleRows(page).count()).toBeGreaterThan(5);
	// A tap on a sample opens it and closes the chooser.
	await chooseSample(page, 'ui-people');
	await expect(currentPlan(page)).toHaveText(strings.samples['ui-people']);
	await expect(chip(page)).toHaveAttribute('aria-expanded', 'false');
});

test('on a phone the plan name reads whole across the top, and its row opens the chooser', async ({
	page,
}, info) => {
	test.skip(!isTouch(info), 'the phone layout');
	for (const [width, sample] of [
		[390, SAMPLE],
		// The longest names, on the narrowest phone.
		[320, 'fedora-res'],
	] as const) {
		await page.setViewportSize({ width, height: 700 });
		await openApp(page, sample);
		const name = chip(page).locator('.name');
		await expect(name).toHaveText(strings.samples[sample]);
		const cut = await name.evaluate((el) => [
			el.scrollWidth - el.clientWidth,
			el.scrollHeight - el.clientHeight,
		]);
		expect(Math.max(...cut), `${width} px`).toBeLessThanOrEqual(1);
		const box = await chip(page).boundingBox();
		const undo = await page.getByTestId('undo').boundingBox();
		expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
		// The name's button fills the row, up to plan health's when the plan has findings (T35).
		const health = page.getByTestId('health-button');
		const end = (await health.count()) > 0 ? await health.boundingBox() : box;
		const right = (box?.x ?? 0) + (box?.width ?? 0);
		expect((end?.x ?? 0) + (end?.width ?? 0)).toBeGreaterThan(width - 30);
		if (end !== box) expect((end?.x ?? 0) - right).toBeLessThanOrEqual(12);
		expect(undo?.y ?? 0).toBeGreaterThanOrEqual((box?.y ?? 0) + (box?.height ?? 0));
	}
	await openChooser(page);
	await expect(chooserPanel(page)).toBeVisible();
});

test('lists the plans kept here, newest first, with where each lives', async ({ page }) => {
	await openApp(page, SAMPLE);
	await editor(page).click();
	await page.keyboard.press(`${await modKey(page)}+Home`);
	await page.keyboard.insertText('# mine\n');
	await expect(page).not.toHaveURL(/[?&]sample=/, { timeout: 10_000 });
	await openChooser(page);
	await expect(keptPlans(page)).toHaveText([strings.keep.copy(strings.samples[SAMPLE])]);
	await expect(chooserPanel(page).locator('[data-plan^="ws:"]')).toContainText(C.where.browser);
	await expect(chooserPanel(page).locator('[data-plan^="ws:"]')).toHaveAttribute(
		'aria-current',
		'true',
	);
});

test('the file buttons open their pickers from the tap', async ({ page }) => {
	await openApp(page, SAMPLE);
	const folders = await hasFolderApi(page);
	// Open files…: the browser's file chooser opens from the tap (the gesture path), for several files.
	const [files] = await Promise.all([
		page.waitForEvent('filechooser'),
		openChooser(page).then(() => fileButton(page, 'open-files').click()),
	]);
	expect(files.isMultiple()).toBe(true);
	await expect(chooserPanel(page)).toBeHidden();
	// Import folder…, where this browser has it (a directory input that works).
	await openChooser(page);
	if ((await fileButton(page, 'import-folder').count()) > 0) {
		const [dir] = await Promise.all([
			page.waitForEvent('filechooser'),
			fileButton(page, 'import-folder').click(),
		]);
		expect(dir.isMultiple()).toBe(true);
		await expect(chooserPanel(page)).toBeHidden();
		await openChooser(page);
	}
	// Open folder…: the tap reaches the picker (the stand-in counted one call).
	if (folders) {
		await page.evaluate(() => sessionStorage.setItem('picker-folder', 'empty-one'));
		await fileButton(page, 'open-folder').click();
		await expect.poll(() => page.evaluate(() => sessionStorage.getItem('picker-calls'))).toBe('1');
	} else {
		await closeChooser(page);
	}
});

test('an iPad (a Mac with touch points) has no folder import either', async ({ page }) => {
	await asApple(page, 'ipad');
	await openApp(page, SAMPLE);
	await openChooser(page);
	await expect(fileButton(page, 'open-files')).toBeVisible();
	await expect(fileButton(page, 'import-folder')).toHaveCount(0);
});

test('is operable by keyboard: arrows, Home and End; Escape closes and the focus returns to the chip', async ({
	page,
}) => {
	await openApp(page, SAMPLE);
	await chip(page).focus();
	await page.keyboard.press('Enter');
	await expect(chooserPanel(page)).toBeVisible();
	// The open plan has the focus.
	const rows = chooserPanel(page).locator('[data-testid="plan-chooser-body"] button');
	await expect(chooserPanel(page).locator(`[data-plan="${SAMPLE}"]`)).toBeFocused();
	const count = await rows.count();
	await page.keyboard.press('Home');
	await expect(rows.first()).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(rows.nth(1)).toBeFocused();
	await page.keyboard.press('ArrowUp');
	await expect(rows.first()).toBeFocused();
	await page.keyboard.press('ArrowUp');
	await expect(rows.nth(count - 1)).toBeFocused();
	await page.keyboard.press('End');
	await expect(rows.nth(count - 1)).toBeFocused();
	// Tab goes through the same buttons.
	await page.keyboard.press('Shift+Tab');
	await expect(rows.nth(count - 2)).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(chooserPanel(page)).toBeHidden();
	await expect(chip(page)).toBeFocused();
	await expect(chip(page)).toHaveAttribute('aria-expanded', 'false');

	// Enter on a sample opens it; Enter on the chip again opens the chooser (its chunk is loaded now).
	await page.keyboard.press('Enter');
	await expect(chooserPanel(page)).toBeVisible();
	await chooserPanel(page).locator('[data-plan="ui-people"]').focus();
	await page.keyboard.press('Enter');
	await expect(chooserPanel(page)).toBeHidden();
	await expect(currentPlan(page)).toHaveText(strings.samples['ui-people']);
	// "New plan…" by keyboard opens its sheet; Escape there leaves the plan as it was.
	await chip(page).focus();
	await page.keyboard.press('Enter');
	await fileButton(page, 'new-plan').focus();
	await page.keyboard.press('Enter');
	const sheet = page.getByRole('dialog', { name: 'New plan' });
	await expect(sheet).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(sheet).toBeHidden();
	await expect(currentPlan(page)).toHaveText(strings.samples['ui-people']);
});

for (const scheme of ['light', 'dark'] as const) {
	test(`axe finds nothing with the chooser open (${scheme})`, async ({ page }) => {
		await page.emulateMedia({ colorScheme: scheme });
		await openApp(page, SAMPLE);
		await axeOpen(page, 'the chip');
		await openChooser(page);
		await panelSettled(chooserPanel(page));
		await axeOpen(page, 'the chip and the chooser');
	});
}

test('its buttons are 44 px high on a phone', async ({ page }, info) => {
	test.skip(!isTouch(info), 'a coarse pointer has the 44 px rule');
	await openApp(page, SAMPLE);
	await openChooser(page);
	await panelSettled(chooserPanel(page));
	const small = await chooserPanel(page)
		.locator('[data-plan], [data-action]')
		.evaluateAll((els) =>
			els
				.map((e) => ({
					what: e.getAttribute('data-plan') ?? e.getAttribute('data-action'),
					r: e.getBoundingClientRect(),
				}))
				.filter(({ r }) => r.height > 0 && (r.height < 43.5 || r.width < 43.5))
				.map(({ what, r }) => `${what}: ${Math.round(r.width)} x ${Math.round(r.height)}`),
		);
	expect(small).toEqual([]);
	// The chip itself is a 44 px target too.
	const b = await chip(page).boundingBox();
	expect(b?.height ?? 0).toBeGreaterThanOrEqual(43.5);
});

test('on a tablet it is a bottom sheet, as on a phone, and the Sync panel is too', async ({
	page,
}, info) => {
	test.skip(info.project.name !== 'desktop', 'sets the viewport');
	await page.setViewportSize({ width: 820, height: 1180 });
	await openApp(page, SAMPLE);
	await openChooser(page);
	await panelSettled(chooserPanel(page));
	await expect(chooserPanel(page)).toHaveJSProperty('tagName', 'DIALOG');
	await expect(chooserPanel(page)).not.toHaveAttribute('popover', /.*/);
	const box = await chooserPanel(page).boundingBox();
	expect(box && box.x >= 0 && box.x + box.width <= 820).toBe(true);
	// Its foot is the screen's foot.
	expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBe(1180);
	await closeChooser(page);
	await page.getByTestId('sync-status').click();
	await expect(page.getByTestId('sync-panel')).toHaveJSProperty('tagName', 'DIALOG');
});
