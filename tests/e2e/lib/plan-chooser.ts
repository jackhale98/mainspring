// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The plan chooser, as the specs drive it (phase-4.md 11.1; T15): the plan chip opens the chooser (a
 * popover on a desktop, a bottom sheet on a tablet and a phone), whose rows are real buttons. Before
 * T15 the chip was a native `<select>` (`getByLabel('Sample plan')`) and specs called `selectOption`
 * on it; these helpers keep that meaning, so a spec changes by one line:
 *
 *   chooser(page).selectOption('upstream-tutorial')        ->  chooseSample(page, 'upstream-tutorial')
 *   chooser(page).selectOption({ label: 'New plan…' })     ->  chooseNewPlan(page)
 *   chooser(page).selectOption({ label: 'Name (new)' })    ->  choosePlan(page, 'Name (new)')
 *   chooser(page).locator('option:checked')                ->  currentPlan(page)
 *   chooser(page).locator('optgroup[label="Your plans"]')  ->  keptPlans(page) (the chooser is open)
 *
 * The file buttons are pressed through `pressFileButton` or the `fileButton` locators, with the
 * chooser open: their pickers are real (a file chooser event on the hidden input).
 */
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { chooserStrings as C } from '../../../src/lib/strings-chooser';
import { isIphone } from './gantt-rig';

/** The plan chip in the top bar (the phone's title too). */
export const chip = (page: Page): Locator => page.getByTestId('plan-chip');

/** The chooser's popover or sheet, once open. */
export const chooserPanel = (page: Page): Locator => page.getByTestId('plan-chooser');

/** The name the chip shows for the open plan (what the select's checked option used to say). */
export const currentPlan = (page: Page): Locator => chip(page).locator('.name');

/** The chooser's rows of the plans kept in this browser, in order (the chooser is open). */
export const keptPlans = (page: Page): Locator =>
	chooserPanel(page).locator('section:has(#chooser-yours) [data-plan] .name');

/** The chooser's rows of the samples (the chooser is open). */
export const sampleRows = (page: Page): Locator =>
	chooserPanel(page).locator('section:has(#chooser-samples) [data-plan]');

/** A button of the chooser by its `data-action` (the chooser is open): 'new-plan', 'open-files', 'export', ... */
export const fileButton = (page: Page, action: string): Locator =>
	chooserPanel(page).locator(`[data-action="${action}"]`);

/**
 * Opens the chooser (a no-op when it is open). Whether it is open is the chip's `aria-expanded`, not
 * the panel's visibility: a sheet that was just closed is still on screen while it slides away.
 */
export async function openChooser(page: Page): Promise<void> {
	if ((await chip(page).getAttribute('aria-expanded')) !== 'true') await chip(page).click();
	await expect(chooserPanel(page)).toBeVisible();
	await expect(chip(page)).toHaveAttribute('aria-expanded', 'true');
}

/** Closes the chooser with Escape (a no-op when it is closed). */
export async function closeChooser(page: Page): Promise<void> {
	if ((await chip(page).getAttribute('aria-expanded')) === 'true')
		await page.keyboard.press('Escape');
	await expect(chooserPanel(page)).toBeHidden();
	// The popover hides at once, but `aria-expanded` follows its `toggle` event, a task later: read
	// too soon, a next `openChooser` takes the chooser for open and never presses the chip.
	await expect(chip(page)).toHaveAttribute('aria-expanded', 'false');
}

/** Opens a sample by its id (`selectOption('upstream-tutorial')` before). */
export async function chooseSample(page: Page, id: string): Promise<void> {
	await openChooser(page);
	await chooserPanel(page).locator(`[data-plan="${id}"]`).click();
	await expect(chooserPanel(page)).toBeHidden();
}

/** Opens a plan by the name its row shows ("Name (new)", "Tutorial (copy)", a sample's label). */
export async function choosePlan(page: Page, name: string): Promise<void> {
	await openChooser(page);
	await chooserPanel(page)
		.locator('[data-plan]')
		.filter({ has: page.locator('.name').getByText(name, { exact: true }) })
		.click();
	await expect(chooserPanel(page)).toBeHidden();
}

/** "New plan…": opens the New plan sheet. */
export async function chooseNewPlan(page: Page): Promise<void> {
	await openChooser(page);
	await fileButton(page, 'new-plan').click();
	await expect(chooserPanel(page)).toBeHidden();
}

/** Opens the chooser and presses a file button (the picker or file chooser opens from that tap). */
export async function pressFileButton(page: Page, action: string): Promise<void> {
	await openChooser(page);
	await fileButton(page, action).click();
	// The tap closes the chooser; what it started (a picker, a question) goes on without it.
	await expect(chooserPanel(page)).toBeHidden();
}

/** The label a file button shows. */
export const fileLabel = (action: keyof typeof C.actions): string => C.actions[action].label;

/**
 * Makes the page an Apple touch device where the chooser's capability check reads it
 * (`navigator.platform`, `maxTouchPoints`; lib/state/plan-chooser.ts). Playwright's WebKit keeps the
 * host's platform ("Linux x86_64"), so without this the iPhone project would run the non-Apple
 * branch and "Import folder…" would show. An iPhone says 'iPhone'; an iPad says it is a Mac with
 * touch points. Local to the specs that check it; before `goto`.
 */
export async function asApple(page: Page, device: 'iphone' | 'ipad'): Promise<void> {
	await page.addInitScript((d) => {
		const proto = Navigator.prototype;
		Object.defineProperty(proto, 'platform', {
			configurable: true,
			get: () => (d === 'iphone' ? 'iPhone' : 'MacIntel'),
		});
		if (d === 'ipad')
			Object.defineProperty(proto, 'maxTouchPoints', { configurable: true, get: () => 5 });
	}, device);
}

/** The iPhone project is an iPhone: the page says so (`asApple`). Other projects are left alone. */
export async function asProjectDevice(page: Page, info: TestInfo): Promise<void> {
	if (isIphone(info)) await asApple(page, 'iphone');
}
