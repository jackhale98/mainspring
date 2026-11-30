// SPDX-License-Identifier: GPL-2.0-or-later
// "New file…" (phase-4.md 21, 28; T27b), on a small plan, on the desktop, the Pixel 7 and the
// iPhone 14: a people file made from the file switcher, a resource typed into it, and the schedule
// and the Resources view show it; a tasks file with a task, and the Gantt shows it; a name that is
// not valid or already there, and a main file that ends in a syntax error, are refused with their
// sentence and nothing is created; Undo marks the file "Not included" and keeps it in the switcher,
// Redo brings the include back; a reload keeps both files (T4); the dialog works from the keyboard;
// axe finds nothing in it, light and dark; the phone's targets are 44 px. The pictures are
// new-file-screenshots.spec.ts.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { newFileStrings as N } from '../../src/lib/strings-newfile';
import { strings } from '../../src/lib/strings';
import {
	READY_TIMEOUT_MS,
	create,
	createButton,
	dialog,
	editor,
	expectOpen,
	fileEntry,
	kind,
	listed,
	nameField,
	openDialog,
	openPlan,
	phone,
	plus,
	press,
	problem,
	show,
	text,
	typeInto,
} from './lib/new-file-rig';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const status = (page: Page) => page.getByRole('group', { name: 'Plan status' });

test.describe('New file…', () => {
	test.setTimeout(READY_TIMEOUT_MS * 2);

	test('a people file: made, opened, a resource typed into it shows in the schedule and the Resources view', async ({
		page,
	}, info) => {
		await openPlan(page);
		await openDialog(page, info);
		await nameField(page).fill('team');
		// `.tji` is added, and the dialog says so.
		await expect(dialog(page)).toContainText(N.createdAs('team.tji'));
		await expect(kind(page, 'People and settings')).toBeChecked();
		await expect(createButton(page)).toBeEnabled();
		await press(info, createButton(page));
		await expect(dialog(page)).toBeHidden();

		await expectOpen(page, info, 'team.tji');
		expect(await text(page, 'team.tji')).toBe('');
		// The include is after the project header and before the first statement that follows it.
		const entry = await text(page);
		expect(entry.indexOf('include "team.tji"')).toBeGreaterThan(entry.indexOf('project uipeople'));
		expect(entry.indexOf('include "team.tji"')).toBeLessThan(entry.indexOf('flags urgent'));

		await typeInto(page, 'team.tji', 'resource zed "Zed Quinn"\n');
		await expect.poll(() => text(page, 'team.tji')).toContain('resource zed');
		await expect(status(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });

		await show(page, info, 'resources');
		await expect(page.locator('[data-testid="resource-row"][data-key="resource:zed"]')).toBeVisible(
			{ timeout: READY_TIMEOUT_MS },
		);
	});

	test('a tasks file: a task typed into it shows in the Gantt, and its include is at the end', async ({
		page,
	}, info) => {
		await openPlan(page);
		await create(page, info, 'work/extra.tji', 'Tasks');
		await expectOpen(page, info, 'work/extra.tji');
		expect((await text(page)).trimEnd().endsWith('include "work/extra.tji"')).toBe(true);

		await typeInto(page, 'work/extra.tji', 'task extra "Extra work" { duration 2d }\n');
		await expect(status(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
		await show(page, info, 'gantt');
		await expect(page.locator('[role="row"][data-key="task:extra"]')).toBeVisible({
			timeout: READY_TIMEOUT_MS,
		});
	});

	test('a name that is not valid, or is already there, is refused with its sentence and nothing is made', async ({
		page,
	}, info) => {
		await openPlan(page, 'ui-basic');
		const before = await listed(page, info);
		const entry = await text(page);
		expect(before).toEqual(['plan.tjp', 'lib/people.tji', 'lib/build.tji']);

		await openDialog(page, info);
		// Empty: nothing to say yet, and nothing to create.
		await expect(createButton(page)).toBeDisabled();
		await expect(problem(page)).toHaveText('');
		const cases: Array<[string, string]> = [
			['notes.txt', N.nameProblems['bad-suffix']],
			['plan.tjp', N.nameProblems['bad-suffix']],
			['../outside', N.nameProblems.invalid],
			['a\\b', N.nameProblems.invalid],
			['lib/people', N.nameProblems.exists],
			['LIB/People.tji', N.nameProblems.exists],
			['lib/people.tji/x', N.nameProblems.clash],
		];
		for (const [name, sentence] of cases) {
			await nameField(page).fill(name);
			await expect(problem(page), name).toHaveText(sentence);
			await expect(nameField(page), name).toHaveAttribute('aria-invalid', 'true');
			await expect(createButton(page), name).toBeDisabled();
		}
		// A good name takes the sentence away and enables Create.
		await nameField(page).fill('more');
		await expect(problem(page)).toHaveText('');
		await expect(createButton(page)).toBeEnabled();
		await nameField(page).fill('lib/people');
		await expect(createButton(page)).toBeDisabled();
		await press(info, dialog(page).getByRole('button', { name: 'Cancel' }));
		await expect(dialog(page)).toBeHidden();

		expect(await listed(page, info)).toEqual(before);
		expect(await text(page)).toBe(entry);
	});

	test('a main file that ends in a syntax error refuses a Tasks file before anything is made', async ({
		page,
	}, info) => {
		await openPlan(page);
		await typeInto(page, 'plan.tjp', '\ntask {{ {\n');
		await expect(status(page)).toContainText('last good', { timeout: READY_TIMEOUT_MS });
		const entry = await text(page);

		await openDialog(page, info);
		await nameField(page).fill('late');
		await press(info, kind(page, 'Tasks'));
		await expect(problem(page)).toHaveText(N.includeProblem('syntax-error'));
		await expect(createButton(page)).toBeDisabled();
		// Enter does not create it either.
		await nameField(page).press('Enter');
		await expect(dialog(page)).toBeVisible();
		await press(info, dialog(page).getByRole('button', { name: 'Cancel' }));
		await expect(dialog(page)).toBeHidden();

		expect(await listed(page, info)).toEqual(['plan.tjp']);
		expect(await text(page)).toBe(entry);
	});

	test('Undo marks the file "Not included" and keeps it; Redo brings the include back', async ({
		page,
	}, info) => {
		await openPlan(page);
		await create(page, info, 'team.tji', 'People and settings');
		await expectOpen(page, info, 'team.tji');
		expect(await text(page)).toContain('include "team.tji"');
		await expect(page.getByText(strings.editor.notIncluded)).toHaveCount(0);

		await page.getByTestId('undo').click();
		await expect.poll(async () => await text(page)).not.toContain('include "team.tji"');
		// Still in the switcher, in text that says why (not colour alone).
		expect(await listed(page, info)).toEqual(['plan.tjp', 'team.tji']);
		const mark = fileEntry(page, info, 'team.tji');
		if (phone(info)) await expect(mark).toHaveText(`team.tji (${strings.editor.notIncluded})`);
		else {
			await expect(mark).toContainText(strings.editor.notIncluded);
			await expect(mark).toHaveAttribute('title', new RegExp(strings.editor.notIncludedHint));
			await expect(mark).toHaveAccessibleDescription(strings.editor.notIncludedHint);
		}
		// The file is open to type in, and nothing was deleted.
		await page.getByRole('textbox', { name: /^Editor for / }).waitFor();
		await show(page, info, 'text');
		if (phone(info)) {
			await page.getByRole('combobox', { name: 'File' }).selectOption('team.tji');
		} else await fileEntry(page, info, 'team.tji').click();
		await expectOpen(page, info, 'team.tji');

		await page.getByTestId('redo').click();
		await expect.poll(async () => await text(page)).toContain('include "team.tji"');
		await expect(page.getByText(strings.editor.notIncluded)).toHaveCount(0);
		expect(await listed(page, info)).toEqual(['plan.tjp', 'team.tji']);
	});

	test('a reload keeps both files, with the include, and a file Undo left out stays out', async ({
		page,
	}, info) => {
		await openPlan(page);
		await create(page, info, 'team.tji', 'People and settings');
		await typeInto(page, 'team.tji', 'resource zed "Zed Quinn"\n');
		await create(page, info, 'spare.tji', 'Tasks');
		await page.getByTestId('undo').click();
		await expect.poll(async () => await text(page)).not.toContain('spare.tji');
		// The plan is kept in this browser once it has changed: the address stops naming the sample.
		await expect(page).not.toHaveURL(/[?&]sample=/, { timeout: 10_000 });
		await expect(page.getByTestId('sync-status')).toHaveAttribute('data-kind', 'browser-only');
		// What autosave keeps now: the typed text, and the empty file that Undo left out.
		await expect
			.poll(() => storedTexts(page), { timeout: 15_000 })
			.toContainEqual(expect.stringContaining('resource zed'));
		await expect
			.poll(async () => (await storedKeys(page)).some((k) => k.endsWith('spare.tji')), {
				timeout: 15_000,
			})
			.toBe(true);
		await expect
			.poll(async () => (await storedTexts(page)).some((t) => t.includes('spare.tji')), {
				timeout: 15_000,
			})
			.toBe(false);

		await page.reload();
		await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
			timeout: READY_TIMEOUT_MS,
		});
		await expect(editor(page)).toBeVisible();
		expect((await listed(page, info)).sort()).toEqual(['plan.tjp', 'spare.tji', 'team.tji']);
		expect(await text(page)).toContain('include "team.tji"');
		expect(await text(page)).not.toContain('spare.tji');
		expect(await text(page, 'team.tji')).toContain('resource zed "Zed Quinn"');
		await expect(fileEntry(page, info, 'spare.tji')).toContainText(strings.editor.notIncluded);
		await expect(fileEntry(page, info, 'team.tji')).not.toContainText(strings.editor.notIncluded);
		await expect(status(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
		await show(page, info, 'resources');
		await expect(page.locator('[data-testid="resource-row"][data-key="resource:zed"]')).toBeVisible(
			{ timeout: READY_TIMEOUT_MS },
		);
	});

	test('the keyboard does it all: open, name, choose, create; Escape leaves and gives the focus back', async ({
		page,
	}, info) => {
		await openPlan(page);
		await plus(page).focus();
		await page.keyboard.press('Enter');
		await expect(nameField(page)).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(dialog(page)).toBeHidden();
		await expect(plus(page)).toBeFocused();

		await page.keyboard.press('Enter');
		await expect(nameField(page)).toBeFocused();
		await page.keyboard.type('keys/more');
		// Name, then the kinds (one stop: the arrows choose), Cancel, Create.
		await page.keyboard.press('Tab');
		await expect(kind(page, 'People and settings')).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await expect(kind(page, 'Tasks')).toBeChecked();
		await page.keyboard.press('Tab');
		await expect(dialog(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(createButton(page)).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(dialog(page)).toBeHidden();
		await expectOpen(page, info, 'keys/more.tji');
		expect((await text(page)).trimEnd().endsWith('include "keys/more.tji"')).toBe(true);

		// Enter in the name creates too.
		await openDialog(page, info);
		await page.keyboard.type('quick');
		await page.keyboard.press('Enter');
		await expect(dialog(page)).toBeHidden();
		await expectOpen(page, info, 'quick.tji');
	});

	test('the dialog has nothing axe can find, light and dark, with a sentence showing', async ({
		page,
	}, info) => {
		await openPlan(page);
		await openDialog(page, info);
		await nameField(page).fill('notes.txt');
		await expect(problem(page)).toHaveText(N.nameProblems['bad-suffix']);
		for (const scheme of ['light', 'dark'] as const) {
			await page.emulateMedia({ colorScheme: scheme });
			const axe = await new AxeBuilder({ page })
				.include('[data-testid="new-file"]')
				.withTags(TAGS)
				.analyze();
			expect(axe.violations, scheme).toEqual([]);
		}
		// And the switcher with a file marked "Not included".
		await nameField(page).fill('team');
		await press(info, createButton(page));
		await expect(dialog(page)).toBeHidden();
		await page.getByTestId('undo').click();
		await expect(fileEntry(page, info, 'team.tji')).toBeAttached();
		for (const scheme of ['light', 'dark'] as const) {
			await page.emulateMedia({ colorScheme: scheme });
			const axe = await new AxeBuilder({ page }).include('.toolbar').withTags(TAGS).analyze();
			expect(axe.violations, `switcher ${scheme}`).toEqual([]);
		}
	});

	test('on a phone every target is 44 px, and the sheet comes up from the bottom', async ({
		page,
	}, info) => {
		test.skip(!phone(info), 'the phones');
		await openPlan(page);
		const box = async (l: ReturnType<typeof plus>) => {
			const b = await l.boundingBox();
			if (!b) throw new Error('not on screen');
			return b;
		};
		const add = await box(plus(page));
		expect(add.width).toBeGreaterThanOrEqual(44);
		expect(add.height).toBeGreaterThanOrEqual(44);
		expect((await box(page.getByRole('combobox', { name: 'File' }))).height).toBeGreaterThanOrEqual(
			44,
		);
		await openDialog(page, info);
		expect(await dialog(page).evaluate((el) => el.tagName)).toBe('DIALOG');
		const sheet = await box(dialog(page));
		const viewport = page.viewportSize();
		expect(sheet.y + sheet.height).toBeGreaterThan((viewport?.height ?? 0) - 2);
		await nameField(page).fill('team');
		for (const target of [
			nameField(page),
			kind(page, 'People and settings').locator('xpath=ancestor::label'),
			kind(page, 'Tasks').locator('xpath=ancestor::label'),
			dialog(page).getByRole('button', { name: 'Cancel' }),
			createButton(page),
		]) {
			expect((await box(target)).height).toBeGreaterThanOrEqual(44 - 0.5);
		}
	});

	test('on a tablet it is a sheet, on a desktop a popover beside the +', async ({ page }, info) => {
		test.skip(phone(info), 'a viewport size stands in for the tablet');
		await openPlan(page);
		await openDialog(page, info);
		expect(await dialog(page).evaluate((el) => el.hasAttribute('popover'))).toBe(true);
		const at = await dialog(page).boundingBox();
		const from = await plus(page).boundingBox();
		expect(Math.abs((at?.y ?? 0) - ((from?.y ?? 0) + (from?.height ?? 0)))).toBeLessThan(40);
		await page.keyboard.press('Escape');
		await expect(dialog(page)).toBeHidden();

		await page.setViewportSize({ width: 820, height: 1180 });
		await expect(plus(page)).toBeVisible();
		await openDialog(page, info);
		expect(await dialog(page).evaluate((el) => el.tagName)).toBe('DIALOG');
		const sheet = await dialog(page).boundingBox();
		expect((sheet?.y ?? 0) + (sheet?.height ?? 0)).toBeGreaterThan(1180 - 2);
	});

	test('a read-only tab has no +', async ({ page }, info) => {
		await openPlan(page);
		await typeInto(page, 'plan.tjp', '# first page\n');
		await expect(page).not.toHaveURL(/[?&]sample=/, { timeout: 10_000 });
		const url = page.url();
		const second = await page.context().newPage();
		await second.goto(url);
		await expect(second.getByTestId('plan-notice')).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await expect(editor(second)).toBeVisible();
		await expect(plus(second)).toHaveCount(0);
		await second.close();
	});
});

/** The keys of the files the local store holds now, read from IndexedDB in the page. */
function storedKeys(page: Page): Promise<string[]> {
	return page.evaluate(
		() =>
			new Promise<string[]>((resolve) => {
				const r = indexedDB.open('mainspring');
				r.onerror = () => resolve([]);
				r.onsuccess = () => {
					const db = r.result;
					const q = db.transaction('files').objectStore('files').getAllKeys();
					q.onsuccess = () => {
						db.close();
						resolve(q.result.map(String));
					};
				};
			}),
	);
}

/** The file texts the local store holds now, read from IndexedDB in the page. */
function storedTexts(page: Page): Promise<string[]> {
	return page.evaluate(
		() =>
			new Promise<string[]>((resolve) => {
				const r = indexedDB.open('mainspring');
				r.onerror = () => resolve([]);
				r.onsuccess = () => {
					const db = r.result;
					const q = db.transaction('files').objectStore('files').getAll();
					q.onsuccess = () => {
						db.close();
						resolve(q.result as string[]);
					};
				};
			}),
	);
}
