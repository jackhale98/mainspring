// SPDX-License-Identifier: GPL-2.0-or-later
// The controls of release 6 (phase-5.md "Release 6: Depth") on the desktop, the Pixel 7 and the
// iPhone 14: one change of each kind from the details, the text it writes, that the plan then
// schedules without an error, and one undo back to the bytes. The plan is tests/fixtures/depth,
// opened as a file. With DEPTH_SHOTS=<folder> it writes the pictures, in the dark theme with DEPTH_DARK.
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import type { ScheduleResult } from '../../src/engine/protocol';
import { fieldStrings as T } from '../../src/lib/strings-details';
import { placeholderStrings as P } from '../../src/lib/strings-placeholder';
import { hoursStrings, shiftStrings } from '../../src/lib/strings-resources';
import { workloadStrings as W } from '../../src/lib/strings-workload';
import { REPO } from '../golden/corpus';
import { openSettings } from './lib/details-rig';
import { openFilesVia, openWithHooks } from './lib/folder-rig';
import { Rig } from './lib/gantt-rig';
import { openCell } from './lib/rebalance-rig';
import { openPerson } from './lib/resources-rig';
import { asProjectDevice, currentPlan } from './lib/plan-chooser';
import { engineIdle, resultAfter, resultRevision } from './lib/settle';
import { kept } from './lib/stored';
import { READY_TIMEOUT_MS, strip } from './lib/text-mode';

const FIXTURE = path.join(REPO, 'tests/fixtures/depth/plan.tjp');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test.setTimeout(READY_TIMEOUT_MS * 2);

const phone = (info: TestInfo): boolean => info.project.name !== 'desktop';

interface Hooks {
	text(path?: string): string | null;
	result(): ScheduleResult | null;
}
const hook = <R>(page: Page, read: (h: Hooks) => R): Promise<R> =>
	page.evaluate(
		(src) =>
			(0, eval)(`(${src})`)(
				(window as unknown as { __mainspringEdits: Hooks }).__mainspringEdits,
			) as R,
		read.toString(),
	);
const text = (page: Page): Promise<string> => hook(page, (h) => h.text() ?? '');

async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['DEPTH_SHOTS'];
	const scheme = process.env['DEPTH_DARK'] ? '-dark' : '';
	if (dir) await page.screenshot({ path: `${dir}/${name}-${info.project.name}${scheme}.png` });
}

async function axe(page: Page, where = '[data-testid="inspector"], dialog[open]'): Promise<void> {
	const r = await new AxeBuilder({ page }).include(where).withTags(TAGS).analyze();
	expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}

/** The fixture opened from a file, then the app in Visual mode on the plan it kept. */
async function open(page: Page, info: TestInfo): Promise<void> {
	if (process.env['DEPTH_DARK']) await page.emulateMedia({ colorScheme: 'dark' });
	await asProjectDevice(page, info);
	if (!phone(info)) await page.setViewportSize({ width: 1440, height: 900 });
	await openWithHooks(page);
	await openFilesVia(page, [FIXTURE]);
	await expect(currentPlan(page)).toHaveText('plan');
	await expect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
	await kept(page, 'project depth');
	await page.goto(`/app?mode=visual&hooks=edits`);
	await expect(page.locator('[role="row"][data-key]').first()).toBeVisible({
		timeout: READY_TIMEOUT_MS,
	});
	await expect.poll(() => text(page)).toContain('project depth');
	await engineIdle(page);
}

/** The People table, and in it the details of one person, their rows closed. */
async function person(page: Page, info: TestInfo, id: string): Promise<Locator> {
	if (phone(info)) {
		await page.getByRole('tablist', { name: 'Panels' }).getByRole('tab', { name: 'People' }).tap();
		await page.getByRole('tab', { name: 'Team' }).tap();
	} else await page.goto(`/app?mode=visual&view=resources&hooks=edits`);
	await expect(page.getByTestId('resource-row').first()).toBeVisible({
		timeout: READY_TIMEOUT_MS,
	});
	await expect.poll(() => text(page)).toContain('project depth');
	await engineIdle(page);
	return openPerson(page, info, id, 'closed');
}

/** The details: the side panel on a desktop, the bottom sheet on a phone. */
const details = (page: Page, info: TestInfo): Locator =>
	phone(info)
		? page.getByRole('dialog', { name: /Task details|Link details|Person details/ })
		: page.getByRole('complementary', { name: 'Details' });

/** Selects a task by its row, and waits for its details. */
async function select(page: Page, info: TestInfo, name: string): Promise<Locator> {
	const cell = page
		.locator('[role="treegrid"] [role="row"][data-key] [data-col="name"]')
		.filter({ has: page.locator('.label', { hasText: name }) })
		.first();
	await cell.click();
	const panel = details(page, info);
	if (phone(info) && (await panel.count()) === 0) await cell.click();
	await expect(panel.getByLabel('Name', { exact: true })).toHaveValue(name);
	return panel;
}

/** The text changed as `want` says, the plan schedules again without an error, and Undo gives the bytes back. */
async function written(
	page: Page,
	info: TestInfo,
	before: { text: string; revision: number },
	want: (now: string) => void,
): Promise<void> {
	await expect.poll(() => text(page)).not.toBe(before.text);
	want(await text(page));
	// The schedule of the changed text, not the one before it.
	await resultAfter(page, before.revision);
	await engineIdle(page);
	expect(
		await hook(page, (h) => {
			const r = h.result();
			return r ? [r.ok, ...r.messages.filter((m) => m.level === 'error').map((m) => m.text)] : null;
		}),
	).toEqual([true]);
	await new Rig(page, info).undoNewest();
	await expect.poll(() => text(page)).toBe(before.text);
	await engineIdle(page);
}

/** The text and its schedule's revision, read before a change. */
const state = async (page: Page): Promise<{ text: string; revision: number }> => ({
	text: await text(page),
	revision: await resultRevision(page),
});

test('the type of a link is chosen in the link and written where TaskJuggler reads it', async ({
	page,
}, info) => {
	await open(page, info);
	const panel = await select(page, info, 'API');
	await openSettings(panel, 'waitsFor');
	await panel.getByRole('button', { name: T.dependency.options('Design') }).click();
	const type = panel.getByTestId('link-type');
	await expect(type).toHaveValue('finish-start');
	await expect(type.locator('option[value="start-finish"]')).toHaveAttribute('disabled', '');
	await shot(page, info, 'link-type');
	const before = await state(page);
	await type.selectOption('start-start');
	await expect(panel.getByTestId('link-type')).toHaveValue('start-start');
	await shot(page, info, 'link-type-changed');
	await axe(page);
	await written(page, info, before, (now) => expect(now).toContain('depends !design { onstart }'));
});

test('a link can change to every type and back, and keeps its row and the focus', async ({
	page,
}, info) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await open(page, info);
	const panel = await select(page, info, 'API');
	await openSettings(panel, 'waitsFor');
	await panel.getByRole('button', { name: T.dependency.options('Design') }).click();
	const type = panel.getByTestId('link-type');
	// Finish to finish is written in the other task, so these leave one task's text for the other's.
	for (const [value, want] of [
		['start-start', 'depends !design { onstart }'],
		['finish-finish', 'precedes !api { onend }'],
		['finish-start', 'depends !design\n'],
		['finish-finish', 'precedes !api { onend }'],
		['start-start', 'depends !design { onstart }'],
	] as const) {
		const before = await state(page);
		await type.focus();
		await type.selectOption(value);
		await expect.poll(() => text(page)).toContain(want);
		await expect(type).toHaveValue(value);
		await expect(type).toBeFocused();
		await resultAfter(page, before.revision);
		await engineIdle(page);
		expect(await hook(page, (h) => h.result()?.ok)).toBe(true);
		await expect(type).toHaveCount(1);
		await expect(type).toHaveValue(value);
		await expect(type).toBeFocused();
		await expect(panel.getByText(T.dependency.engineOnly)).toHaveCount(0);
	}
	expect(errors).toEqual([]);
});

test("a person's options open from their chip, and each change keeps the ones before it", async ({
	page,
}, info) => {
	await open(page, info);
	const panel = await select(page, info, 'API');
	await openSettings(panel, 'people');
	const name = (chip: string) => panel.getByRole('button', { name: T.person.open(chip) });
	await name('Ben').click();
	const options = panel.getByRole('group', { name: T.person.options('Ben') });
	await expect(options).toBeVisible();
	await expect(options.getByTestId('choose-by')).toHaveCount(0);

	const first = await state(page);
	await options.getByTestId('add-alternative').selectOption('ana');
	await expect(name('Ben or Ana')).toBeVisible();
	await options.getByTestId('choose-by').selectOption('order');
	await expect.poll(() => text(page)).toContain('select order');
	// Two quick ones: the second is planned on the text with the first in it.
	await options.getByRole('checkbox', { name: T.person.persistent }).check();
	await options.getByRole('checkbox', { name: T.person.mandatory }).check();
	await expect.poll(() => text(page)).toContain('mandatory');
	const all = await text(page);
	for (const word of ['alternative ana', 'select order', 'persistent', 'mandatory'])
		expect(all).toContain(word);
	await shot(page, info, 'person-options');
	await axe(page);
	await resultAfter(page, first.revision);
	await engineIdle(page);
	expect(await hook(page, (h) => h.result()?.ok)).toBe(true);
	// The chip goes with its button; the focus stays in the options.
	const gone = options.getByRole('button', { name: T.person.removeAlternative('Ana') });
	await gone.focus();
	await gone.press('Enter');
	await expect(gone).toHaveCount(0);
	await expect(options.getByTestId('add-alternative')).toBeFocused();
	// One undo step each.
	for (let i = 0; i < 5; i++) {
		const now = await text(page);
		await page.getByTestId('undo').click();
		await expect.poll(() => text(page)).not.toBe(now);
	}
	await expect.poll(() => text(page)).toBe(first.text);
});

test("a task's limit and a person's are written, and a group's are kept", async ({
	page,
}, info) => {
	await open(page, info);
	const task = await select(page, info, 'API');
	await openSettings(task, 'limits');
	const day = task.getByLabel(T.limits.per.dailymax, { exact: true });
	await expect(day).toHaveValue('');
	let before = await state(page);
	await day.fill('6');
	await day.press('Enter');
	await expect(day).toHaveValue('6h');
	await shot(page, info, 'limits-task');
	await axe(page);
	await written(page, info, before, (now) => expect(now).toContain('limits { dailymax 6h }'));

	const ana = await person(page, info, 'ana');
	await openSettings(ana, 'limits');
	await expect(ana.getByText(T.limits.from('Team'), { exact: true })).toBeVisible();
	await expect(ana.getByLabel(T.limits.per.weeklymax, { exact: true })).toHaveValue('30h');
	const own = ana.getByLabel(T.limits.per.dailymax, { exact: true });
	before = await state(page);
	await own.fill('4');
	await own.press('Enter');
	await expect(own).toHaveValue('4h');
	await shot(page, info, 'limits-person');
	await axe(page);
	await written(page, info, before, (now) =>
		expect(now).toMatch(/limits \{\s+weeklymax 30h\s+dailymax 4h\s+\}/),
	);
});

test("the plan's own fields are written for a task and for a person", async ({ page }, info) => {
	await open(page, info);
	const task = await select(page, info, 'API');
	await openSettings(task, 'custom:Customer', 'custom:Review');
	const customer = task.getByLabel('Customer', { exact: true });
	let before = await state(page);
	await customer.fill('Acme');
	await customer.press('Enter');
	await written(page, info, before, (now) => expect(now).toContain('Customer "Acme"'));

	const review = task.getByLabel('Review date', { exact: true });
	await expect(review).toHaveAttribute('type', 'date');
	before = await state(page);
	await review.fill('2026-03-10');
	await review.press('Enter');
	await expect(review).toHaveValue('2026-03-10');
	await shot(page, info, 'fields-task');
	await axe(page);
	await written(page, info, before, (now) => expect(now).toContain('Review 2026-03-10'));

	const ana = await person(page, info, 'ana');
	await openSettings(ana, 'custom:Phone');
	const tel = ana.getByLabel('Phone', { exact: true });
	before = await state(page);
	await tel.fill('555 0100');
	await tel.press('Enter');
	await expect(tel).toHaveValue('555 0100');
	await shot(page, info, 'fields-person');
	await axe(page);
	await written(page, info, before, (now) => expect(now).toContain('Phone "555 0100"'));
});

test('a person gets a new shift for some days, and is taken off it', async ({ page }, info) => {
	await open(page, info);
	const ana = await person(page, info, 'ana');
	await openSettings(ana, 'shifts');
	await ana.getByRole('button', { name: shiftStrings.add }).click();
	await expect(ana.getByRole('button', { name: shiftStrings.put, exact: true })).toBeDisabled();
	await ana.getByTestId('shift-choice').selectOption({ label: shiftStrings.newShift });
	const form = ana.getByRole('group', { name: shiftStrings.add });
	await form.getByLabel(shiftStrings.name, { exact: true }).fill('Early');
	const from = ana.getByLabel(hoursStrings.start(hoursStrings.day.mon, 1), { exact: true });
	await from.fill('6:00');
	await from.press('Enter');
	await expect(from).toHaveValue('6:00');
	await shot(page, info, 'shift-new');
	await axe(page);
	const before = await state(page);
	await ana.getByRole('button', { name: shiftStrings.create }).click();
	await expect.poll(() => text(page)).toContain('shift early "Early"');
	await expect(ana.getByTestId('shift-choice')).toHaveValue('early');

	const day = (label: string) => ana.getByLabel(label, { exact: true });
	await day(shiftStrings.first).fill('2026-03-09');
	await day(shiftStrings.first).press('Enter');
	await day(shiftStrings.last).fill('2026-03-13');
	await day(shiftStrings.last).press('Enter');
	const declared = await state(page);
	const put = ana.getByRole('button', { name: shiftStrings.put, exact: true });
	await put.focus();
	await put.press('Enter');
	await expect.poll(() => text(page)).toContain('shifts early 2026-03-09 - 2026-03-14');
	await expect(ana.getByRole('button', { name: shiftStrings.add })).toBeFocused();
	const remove = ana.getByRole('button', { name: /^Remove Early/ });
	await expect(remove).toBeVisible();
	await shot(page, info, 'shift-person');
	await axe(page);
	await resultAfter(page, declared.revision);
	await engineIdle(page);
	expect(await hook(page, (h) => h.result()?.ok)).toBe(true);

	const assigned = await state(page);
	await remove.click();
	await expect.poll(() => text(page)).not.toContain('shifts early');
	await resultAfter(page, assigned.revision);
	await engineIdle(page);
	expect(await hook(page, (h) => h.result()?.ok)).toBe(true);
	// One undo step each: the removal, the assignment, the new shift.
	for (const want of [assigned.text, declared.text, before.text]) {
		await page.getByTestId('undo').click();
		await expect.poll(() => text(page)).toBe(want);
	}
});

test('a placeholder is marked, and replaced on their tasks in one step', async ({ page }, info) => {
	await open(page, info);
	const ana = await person(page, info, 'ana');
	const swap = ana.getByTestId('replace-with');
	await expect(swap).toHaveCount(0);
	const before = await state(page);
	await openSettings(ana, 'placeholder');
	await ana.getByLabel(P.mark, { exact: true }).check();
	await expect.poll(() => text(page)).toContain('flags placeholder');
	// Now among the first fields, and only there.
	await expect(swap).toHaveCount(1);
	await expect(ana.locator('.avatar.open')).toBeVisible();
	await shot(page, info, 'placeholder');
	await axe(page);

	const marked = await state(page);
	await swap.focus();
	await swap.selectOption({ label: 'Cy' });
	await expect.poll(() => text(page)).toMatch(/task design "Design" \{\s+effort 3d\s+allocate cy/);
	await expect(swap).toHaveCount(0);
	// The next field has the focus, not the page.
	await expect(ana.locator(':focus')).toHaveCount(1);
	await resultAfter(page, marked.revision);
	await engineIdle(page);
	expect(await hook(page, (h) => h.result()?.ok)).toBe(true);
	for (const want of [marked.text, before.text]) {
		await page.getByTestId('undo').click();
		await expect.poll(() => text(page)).toBe(want);
	}
});

test("a person's limit shows in the Workload", async ({ page }, info) => {
	await open(page, info);
	const ana = await person(page, info, 'ana');
	await openSettings(ana, 'limits');
	const before = await state(page);
	const day = ana.getByLabel(T.limits.per.dailymax, { exact: true });
	await day.fill('4');
	await day.press('Enter');
	await resultAfter(page, before.revision);
	await kept(page, 'dailymax 4h');
	await engineIdle(page);

	await page.goto('/app?mode=visual&view=workload&hooks=edits,workload');
	if (phone(info)) {
		await page.getByRole('tablist', { name: 'Panels' }).getByRole('tab', { name: 'People' }).tap();
		await page.getByRole('tab', { name: 'Load', exact: true }).tap();
	}
	await expect(page.getByTestId('heat-cell').first()).toBeAttached({ timeout: READY_TIMEOUT_MS });
	await engineIdle(page);
	// Three days of work at 4 hours a day: the week is full with 20 of its 40 hours.
	const week = await openCell(page, info, 'ana', 0);
	await expect(week).toContainText(W.details.limit('20'));
	await expect(week).toContainText(W.details.atLimit);
	await shot(page, info, 'limit-workload');
	await axe(page, '[data-testid="cell-details"]');
});
