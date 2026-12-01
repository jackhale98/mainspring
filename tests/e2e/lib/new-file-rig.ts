// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the "New file…" specs share (phase-4.md 21; T27b): opening a small plan with the editor on
 * screen, the dialog and its parts, showing the Text, Gantt or Resources view on a desktop and on a
 * phone, and reading the open file and the marks of the file switcher on either of their forms (tabs
 * on a desktop and a tablet, a select on a phone).
 */
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { isTouch } from './gantt-rig';
import { modKey } from './keys';
import { READY_TIMEOUT_MS, editor, openApp } from './text-mode';

export { READY_TIMEOUT_MS, editor };

/** A phone: the Pixel 7 and the iPhone 14 (the switcher is a select, the views are tabs). */
export const phone = (info: TestInfo): boolean => info.project.name !== 'desktop';

export const text = (page: Page, path?: string): Promise<string> =>
	page.evaluate(
		(p) =>
			(
				window as unknown as { __mainspringEdits: { text(p?: string): string | null } }
			).__mainspringEdits.text(p) ?? '',
		path,
	);

/** Opens a small plan in Text mode (the editor and the file switcher on screen). */
export async function openPlan(page: Page, sample = 'ui-people'): Promise<void> {
	await openApp(page, sample, true);
}

export const plus = (page: Page): Locator => page.getByTestId('new-file-button');
export const dialog = (page: Page): Locator => page.getByRole('dialog', { name: 'New file' });
export const nameField = (page: Page): Locator => dialog(page).getByLabel('Name', { exact: true });
export const problem = (page: Page): Locator => dialog(page).getByTestId('new-file-problem');
export const createButton = (page: Page): Locator =>
	dialog(page).getByRole('button', { name: 'Create' });
export const kind = (page: Page, label: 'People and settings' | 'Tasks'): Locator =>
	dialog(page).getByRole('radio', { name: new RegExp(`^${label}`) });

/** A click, or a finger's tap. */
export async function press(info: TestInfo, target: Locator): Promise<void> {
	if (isTouch(info)) await target.tap();
	else await target.click();
}

export async function openDialog(page: Page, info: TestInfo): Promise<void> {
	await press(info, plus(page));
	await expect(dialog(page)).toBeVisible();
	await expect(nameField(page)).toBeFocused();
}

/** Fills the dialog and presses Create; the dialog closes. */
export async function create(
	page: Page,
	info: TestInfo,
	name: string,
	what: 'People and settings' | 'Tasks',
): Promise<void> {
	await openDialog(page, info);
	await nameField(page).fill(name);
	if (what === 'Tasks') await press(info, kind(page, 'Tasks'));
	await expect(createButton(page)).toBeEnabled();
	await press(info, createButton(page));
	await expect(dialog(page)).toBeHidden();
}

/** The switcher's control for a file: a tab, or on a phone the select's option. */
export const fileEntry = (page: Page, info: TestInfo, path: string): Locator =>
	phone(info)
		? page.getByRole('combobox', { name: 'File' }).locator(`option[value="${path}"]`)
		: page.getByRole('tablist', { name: 'Files' }).getByRole('tab', { name: path, exact: false });

/** The paths the switcher lists, in order. */
export async function listed(page: Page, info: TestInfo): Promise<string[]> {
	if (phone(info)) {
		return page
			.getByRole('combobox', { name: 'File' })
			.locator('option')
			.evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
	}
	return page
		.getByRole('tablist', { name: 'Files' })
		.getByRole('tab')
		.evaluateAll((ts) => ts.map((t) => t.getAttribute('title')?.split(':')[0] ?? ''));
}

export async function expectOpen(page: Page, info: TestInfo, path: string): Promise<void> {
	if (phone(info)) await expect(page.getByRole('combobox', { name: 'File' })).toHaveValue(path);
	else await expect(fileEntry(page, info, path)).toHaveAttribute('aria-selected', 'true');
	await expect(page.getByRole('textbox', { name: `Editor for ${path}` })).toBeVisible();
}

/** Types into the open file, at its end. */
export async function typeInto(page: Page, path: string, line: string): Promise<void> {
	const box = page.getByRole('textbox', { name: `Editor for ${path}` });
	await box.click();
	await page.keyboard.press(`${await modKey(page)}+End`);
	await page.keyboard.insertText(line);
}

const viewRadio = (page: Page, name: string): Locator =>
	page.getByRole('radiogroup', { name: 'Views' }).getByRole('radio', { name });

/** Shows the Text, the Gantt or the Resources view with what is on screen (module comment). */
export async function show(
	page: Page,
	info: TestInfo,
	what: 'text' | 'gantt' | 'resources',
): Promise<void> {
	if (phone(info)) {
		const tabs = page.getByRole('tablist', { name: 'Panels' });
		if (what === 'text') await tabs.getByRole('tab', { name: 'Text', exact: true }).tap();
		else if (what === 'gantt') await tabs.getByRole('tab', { name: 'Gantt', exact: true }).tap();
		else {
			await tabs.getByRole('tab', { name: 'People', exact: true }).tap();
			await page.getByRole('tab', { name: 'Team', exact: true }).tap();
		}
		return;
	}
	await page
		.getByRole('button', { name: what === 'text' ? 'Text' : 'Visual', exact: true })
		.click();
	if (what === 'text') return;
	const name = what === 'gantt' ? 'Gantt' : 'Resources';
	const radio = viewRadio(page, name);
	if (await radio.isVisible()) await radio.click();
	else await page.getByRole('combobox', { name: 'Views' }).selectOption({ label: name });
}

/**
 * Starts recording every sentence the dialog shows under the name (`new-file-problem`), in the page,
 * so that a test can tell that none was ever shown, even for a frame. Read it with `problemsSeen`.
 */
export async function watchProblems(page: Page): Promise<void> {
	await page.evaluate(() => {
		const w = window as unknown as { __problems?: string[] };
		w.__problems = [];
		new MutationObserver(() => {
			for (const el of document.querySelectorAll('[data-testid="new-file-problem"]')) {
				w.__problems?.push(el.textContent?.trim() ?? '');
			}
		}).observe(document.body, { subtree: true, childList: true, characterData: true });
	});
}

export const problemsSeen = (page: Page): Promise<string[]> =>
	page.evaluate(() => (window as unknown as { __problems?: string[] }).__problems ?? []);
