// SPDX-License-Identifier: GPL-2.0-or-later
// Costs (ADR-0030; phase-5.md release 11) on the desktop, the Pixel 7 and the iPhone 14: turned on and undone
// byte for byte, a rate, a fixed cost, a payment and an account from the details, the Costs view with each of
// its choices, a budget, a task without an account, off again, axe in both themes, and by keyboard. With
// DETAIL_SHOTS=<folder> it writes the pictures.
// Over 400 lines: every test turns costs on for the same plan through the same steps.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import type { ScheduleResult } from '../../src/engine/protocol';
import { costsViewStrings as S } from '../../src/lib/strings-costs-view';
import { openPlanSettings, openSection } from './lib/details-rig';
import { openWithHooks } from './lib/folder-rig';
import { kept } from './lib/stored';
import { READY_TIMEOUT_MS, phone, press, show, text, typeInto } from './lib/new-file-rig';
import { chip, pressFileButton } from './lib/plan-chooser';

/** A sheet's head is a `header` in a modal dialog, over the page's own. */
const SHEET = ['landmark-no-duplicate-banner'];

const PLAN = `project p "Costs plan" 2026-01-05 +4m {
  timezone "UTC"
  now 2026-02-02
}
resource ann "Ann"
resource bob "Bob"
task design "Design" {
  effort 15d
  allocate ann
}
task build "Build" {
  task parts "Parts" {
    depends !!design
    effort 30d
    allocate bob
  }
  task check "Check" {
    depends !parts
    effort 8d
    allocate ann
  }
}
task ship "Ship" {
  depends !build
  milestone
}
`;

const view = (page: Page): Locator => page.getByTestId('costs-view');
const totals = (page: Page): Locator => page.getByTestId('costs-totals');
/** The details: a desktop's panel, or a phone's sheet. */
const inspector = (page: Page): Locator =>
	page.getByTestId('inspector').or(page.getByRole('dialog', { name: /^(Task|Person) details$/ }));
const toast = (page: Page): Locator => page.getByTestId('toast').last();

const result = (page: Page): Promise<ScheduleResult | null> =>
	page.evaluate(() =>
		(
			window as unknown as { __mainspringEdits: { result(): ScheduleResult | null } }
		).__mainspringEdits.result(),
	);

async function still(page: Page): Promise<void> {
	// Two frames first: a change of theme starts its colour transitions only then.
	await page.evaluate(
		() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
	);
	await page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				.filter((a) => a.effect?.getTiming().iterations !== Infinity)
				.map((a) => a.finished.catch(() => null)),
		),
	);
}

async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['DETAIL_SHOTS'];
	if (!dir) return;
	await still(page);
	await page.screenshot({ path: `${dir}/costs-${name}-${info.project.name}.png` });
}

/** The picture, and axe on what it shows, in the light theme and in the dark one. */
async function both(
	page: Page,
	info: TestInfo,
	name: string,
	include: string,
	darkToo = false,
): Promise<void> {
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await still(page);
		if (scheme === 'light') await shot(page, info, name);
		else if (darkToo) await shot(page, info, `${name}-dark`);
		const r = await new AxeBuilder({ page }).include(include).disableRules(SHEET).analyze();
		expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual(
			[],
		);
	}
	await page.emulateMedia({ colorScheme: 'light' });
}

/** The plan above (or `plan`), open and scheduled, in Text. */
async function open(page: Page, plan = PLAN): Promise<void> {
	await openWithHooks(page, 'ui-basic', 'files,edits');
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		pressFileButton(page, 'open-files'),
	]);
	await chooser.setFiles({ name: 'plan.tjp', mimeType: 'text/plain', buffer: Buffer.from(plan) });
	await expect.poll(() => text(page, 'plan.tjp'), { timeout: READY_TIMEOUT_MS }).toBe(plan);
	await expect
		.poll(async () => (await result(page))?.tasks.some((t) => t.id === 'ship') ?? false, {
			timeout: READY_TIMEOUT_MS,
		})
		.toBe(true);
}

/** The plan's settings, opened unless they are open already (a desktop's panel stays). */
async function planSettings(page: Page, info: TestInfo): Promise<Locator> {
	const open = page.locator(
		'dialog[open][data-testid="project-settings"], [data-testid="settings-panel"]',
	);
	if ((await open.count()) > 0) return open;
	await show(page, info, 'gantt');
	return openPlanSettings(page);
}

/** The plan's settings, with the Costs row open. */
async function costSettings(page: Page, info: TestInfo): Promise<Locator> {
	const settings = await planSettings(page, info);
	const row = settings.locator('[data-detail="costs"]');
	await expect(row).toBeVisible({ timeout: 30_000 });
	if ((await row.getAttribute('open')) === null) await press(info, row.locator('> summary'));
	await expect(row.getByTestId('costs-setting')).toBeVisible();
	return row;
}

async function closeSheets(page: Page): Promise<void> {
	await page.keyboard.press('Escape');
	await expect(page.locator('dialog[open]')).toHaveCount(0);
}

async function turnOn(page: Page, info: TestInfo, rate = '400'): Promise<Locator> {
	const row = await costSettings(page, info);
	// The form that turns them on: just after an Undo the other one may still be there.
	await expect(row.getByTestId('costs-on')).toBeVisible({ timeout: READY_TIMEOUT_MS });
	await row.getByLabel(S.setting.rate).fill(rate);
	await row.getByLabel(S.setting.currency, { exact: true }).fill('EUR');
	await press(info, row.getByTestId('costs-on'));
	await expect.poll(() => text(page, 'plan.tjp')).toContain('balance');
	await expect(row.getByTestId('costs-open')).toBeVisible({ timeout: READY_TIMEOUT_MS });
	return row;
}

/** The Costs view, from the bar on a desktop and from the plan's menu on a phone. */
async function toCosts(page: Page, info: TestInfo): Promise<void> {
	if (phone(info)) {
		await press(info, chip(page));
		await press(info, page.getByTestId('plan-chooser').locator('[data-action="costs"]'));
	} else {
		await page
			.getByRole('radiogroup', { name: 'Views' })
			.getByRole('radio', { name: S.title })
			.click();
	}
	await expect(totals(page)).toBeVisible({ timeout: READY_TIMEOUT_MS });
}

const choose = (page: Page, info: TestInfo, name: string): Promise<void> =>
	press(info, view(page).getByRole('radio', { name, exact: true }));

const task = (page: Page, name: string): Locator =>
	view(page).locator('tbody').getByRole('button', { name, exact: true });

/** Opens the details of a task or person from the view, and the Cost part of them. */
async function details(page: Page, info: TestInfo, name: string): Promise<Locator> {
	await press(info, task(page, name));
	await expect(inspector(page)).toBeVisible({ timeout: 30_000 });
	return inspector(page);
}

/** A task's "Cost" (the sheet's row, or the panel's section). */
async function costPart(page: Page, info: TestInfo, key: 'cost' | 'charge'): Promise<Locator> {
	const at = inspector(page);
	if (!phone(info)) {
		await expect(at.locator('details[data-section="cost"]')).toBeVisible({ timeout: 30_000 });
		await openSection(at, 'cost');
		return at.locator('details[data-section="cost"]');
	}
	const row = at.locator(`[data-detail="${key}"]`);
	await expect(at.locator('[data-detail="cost"]')).toBeVisible({ timeout: 30_000 });
	if ((await row.count()) === 0) {
		await press(info, at.getByRole('button', { name: 'Add a setting' }));
		await press(info, at.locator(`[data-offer="${key}"]`));
	} else if ((await row.getAttribute('open')) === null) {
		await press(info, row.locator('> summary'));
	}
	return row;
}

async function closeDetails(page: Page, info: TestInfo): Promise<void> {
	if (phone(info)) {
		// Its own button: Escape reaches the sheet only with the focus in it.
		await inspector(page).getByRole('button', { name: 'Close', exact: true }).tap();
		await expect(inspector(page)).toBeHidden();
	}
}

const undo = (page: Page, info: TestInfo): Promise<void> =>
	press(
		info,
		phone(info) ? page.getByTestId('undo') : toast(page).getByRole('button', { name: 'Undo' }),
	);

const money = (s: string | null): number => Number((s ?? '').replace(/[^\d.-]/g, ''));
const tile = async (page: Page, name: string): Promise<number> =>
	money(await totals(page).locator('div').filter({ hasText: name }).locator('dd').textContent());

test.use({
	locale: 'en-US',
	// The desktop's pictures at twice the size.
	deviceScaleFactor: async ({ deviceScaleFactor, isMobile }, use) =>
		use(process.env['DETAIL_SHOTS'] && !isMobile ? 2 : deviceScaleFactor),
});

test.describe('costs', () => {
	test.setTimeout(3 * READY_TIMEOUT_MS);

	test('turns on with one Undo, and off again keeping the amounts', async ({ page }, info) => {
		await open(page);
		// Off: nothing about costs but its row in Settings.
		await show(page, info, 'gantt');
		if (!phone(info)) {
			await expect(
				page.getByRole('radiogroup', { name: 'Views' }).getByRole('radio', { name: S.title }),
			).toHaveCount(0);
		}
		const row = await costSettings(page, info);
		await expect(row.locator('> summary')).toContainText(S.off);
		await expect(row.getByText(S.setting.readers)).toBeVisible();
		// Nothing is said before something is wrong.
		await expect(row.getByRole('alert')).toHaveCount(0);
		await row.getByLabel(S.setting.rate).fill('four');
		await press(info, row.getByTestId('costs-on'));
		await expect(row.getByRole('alert')).toContainText('450');
		await row.getByLabel(S.setting.rate).fill('1,200');
		await row.getByLabel(S.setting.currency, { exact: true }).fill('eur');
		await both(page, info, 'off', '[data-testid="costs-setting"]');
		await press(info, row.getByTestId('costs-on'));
		await expect.poll(() => text(page, 'plan.tjp')).toContain('rate 1200');
		expect(await text(page, 'plan.tjp')).toContain('currency "EUR"');
		await expect(row.locator('> summary')).toContainText('€1,200 a day', {
			timeout: READY_TIMEOUT_MS,
		});
		await both(page, info, 'on', '[data-testid="costs-setting"]');
		if (phone(info)) await closeSheets(page);
		await undo(page, info);
		await expect.poll(() => text(page, 'plan.tjp')).toBe(PLAN);

		await turnOn(page, info);
		const on = await text(page, 'plan.tjp');
		// The rate and the currency change in place, each one Undo.
		const again = await costSettings(page, info);
		const rate = again.getByLabel(S.setting.rate);
		await rate.fill('425');
		await rate.press('Enter');
		await expect.poll(() => text(page, 'plan.tjp')).toContain('rate 425');
		await press(info, again.getByTestId('costs-off'));
		await expect.poll(() => text(page, 'plan.tjp')).not.toContain('balance');
		expect(await text(page, 'plan.tjp')).toContain('rate 425');
		await expect(again.locator('> summary')).toContainText(S.off, { timeout: READY_TIMEOUT_MS });
		if (phone(info)) await closeSheets(page);
		await undo(page, info);
		await expect.poll(() => text(page, 'plan.tjp')).toBe(on.replace('rate 400', 'rate 425'));
	});

	test('a rate, a fixed cost, a payment and an account, and the view with each choice', async ({
		page,
	}, info) => {
		await open(page);
		await turnOn(page, info);
		if (phone(info)) await closeSheets(page);
		if (phone(info)) {
			await press(info, chip(page));
			await expect(page.getByTestId('plan-chooser')).toBeVisible();
			await shot(page, info, 'menu');
			await page.keyboard.press('Escape');
			await expect(page.getByTestId('plan-chooser')).toBeHidden();
		}
		await toCosts(page, info);
		// 15 + 30 + 8 days at 400.
		await expect.poll(() => tile(page, S.view.atCompletion)).toBe(21_200);
		await expect(task(page, 'Parts')).toBeVisible();
		// No revenue yet: no revenue and no balance.
		await expect(totals(page)).not.toContainText(S.view.balance);

		// A person's rate: their own, or what reaches them and from where.
		await choose(page, info, S.view.people);
		let at = await details(page, info, 'Bob');
		const rate = at.getByTestId('person-costs').getByLabel(S.details.rate);
		await expect(rate).toBeVisible({ timeout: 30_000 });
		await expect(at.getByTestId('person-costs')).toContainText('€400 by default.');
		await rate.fill('500');
		await rate.press('Enter');
		await expect.poll(() => text(page, 'plan.tjp')).toContain('rate 500');
		await expect(at.getByTestId('person-costs')).toContainText('€15,000', {
			timeout: READY_TIMEOUT_MS,
		});
		// The sheet scrolls what the person costs into the picture.
		await at.getByTestId('person-costs').locator('dl').scrollIntoViewIfNeeded();
		await both(page, info, 'person', '[data-testid="person-costs"]');
		await closeDetails(page, info);
		await expect.poll(() => tile(page, S.view.atCompletion)).toBe(24_200);

		// A fixed cost, from the task's details.
		await choose(page, info, S.view.tasks);
		await details(page, info, 'Parts');
		let part = await costPart(page, info, 'charge');
		// A sheet's row names the amount; the side panel's section has both fields under "Cost".
		const fixed = part.getByLabel(phone(info) ? S.details.amount : S.details.fixed, {
			exact: true,
		});
		await fixed.fill('1,200.50');
		await fixed.press('Enter');
		await expect.poll(() => text(page, 'plan.tjp')).toContain('charge 1200.50 onend');
		await part.getByLabel(S.details.when).selectOption('onstart');
		await expect.poll(() => text(page, 'plan.tjp')).toContain('charge 1200.50 onstart');
		if (!phone(info)) await both(page, info, 'task', '[data-testid="task-cost"]');
		else await both(page, info, 'task', 'dialog[open]');
		await closeDetails(page, info);
		await expect.poll(() => tile(page, S.view.atCompletion)).toBe(25_401);

		// A payment at a milestone is revenue.
		await details(page, info, 'Ship');
		part = await costPart(page, info, 'charge');
		const payment = part.getByLabel(phone(info) ? S.details.amount : S.details.payment, {
			exact: true,
		});
		await payment.fill('40000');
		await payment.press('Enter');
		await expect.poll(() => text(page, 'plan.tjp')).toContain('charge 40000');
		await expect.poll(async () => (await result(page))?.ok).toBe(true);
		await closeDetails(page, info);
		await expect.poll(() => tile(page, S.view.revenue), { timeout: READY_TIMEOUT_MS }).toBe(40_000);
		await expect.poll(() => tile(page, S.view.balance)).toBe(14_600);

		// The account of a task: what inherits it follows.
		await details(page, info, 'Build');
		part = await costPart(page, info, 'cost');
		const account = part.getByLabel(S.details.account);
		await expect(account).toBeVisible();
		await expect(part).toContainText(S.details.subtasks);
		await expect(account.locator('optgroup')).toHaveCount(1);
		if (phone(info)) await both(page, info, 'account', 'dialog[open]');
		await closeDetails(page, info);

		await both(page, info, 'tasks', '[data-testid="costs-view"]', true);
		// The tree closes and opens.
		await press(info, view(page).getByRole('button', { name: S.view.collapse('Build') }));
		await expect(task(page, 'Parts')).toHaveCount(0);
		await press(info, view(page).getByRole('button', { name: S.view.expand('Build') }));
		await expect(task(page, 'Parts')).toBeVisible();

		await choose(page, info, S.view.accounts);
		await expect(view(page).getByRole('rowheader', { name: 'Labor' })).toBeVisible();
		await both(page, info, 'accounts', '[data-testid="costs-view"]');
		await choose(page, info, S.view.people);
		await expect(task(page, 'Ann')).toBeVisible();
		await both(page, info, 'people', '[data-testid="costs-view"]');
		await choose(page, info, S.view.months);
		await expect(view(page).locator('thead th')).toContainText(['Account', 'Jan 2026', 'Feb 2026']);
		await both(page, info, 'months', '[data-testid="costs-view"]');

		if (phone(info)) {
			await press(info, page.getByTestId('costs-back'));
			await expect(view(page)).toBeHidden();
		}
	});

	test('opens at once, keeps what was taken back away, and says when a plan has an error', async ({
		page,
	}, info) => {
		await open(page);
		const row = await costSettings(page, info);
		await row.getByLabel(S.setting.rate).fill('400');
		await row.getByLabel(S.setting.currency, { exact: true }).fill('EUR');
		await press(info, row.getByTestId('costs-on'));
		// Before the first result with costs: the view waits for it, and has the focus.
		await press(info, row.getByTestId('costs-open'));
		await expect(view(page).getByRole('radio', { name: S.view.tasks })).toBeFocused();
		await expect.poll(() => tile(page, S.view.atCompletion)).toBe(21_200);

		await details(page, info, 'Parts');
		const part = await costPart(page, info, 'charge');
		const fixed = part.getByLabel(phone(info) ? S.details.amount : S.details.fixed, {
			exact: true,
		});
		const when = part.getByLabel(S.details.when);
		// The time goes with the amount just typed, not with the one of before.
		await fixed.fill('700');
		await fixed.press('Enter');
		await when.selectOption('onstart');
		await expect.poll(() => text(page, 'plan.tjp')).toContain('charge 700 onstart');
		await undo(page, info);
		await expect.poll(() => text(page, 'plan.tjp')).toContain('charge 700 onend');
		await undo(page, info);
		await expect.poll(() => text(page, 'plan.tjp')).not.toContain('charge ');
		await expect(fixed).toHaveValue('');
		// Alone it writes nothing: one Undo after the next amount leaves none.
		await when.selectOption('perday');
		await fixed.fill('1.200');
		await fixed.press('Enter');
		await expect(part).toContainText(S.details.badAmount('1200'));
		await fixed.fill('5');
		await fixed.press('Enter');
		await expect.poll(() => text(page, 'plan.tjp')).toContain('charge 5 perday');
		await undo(page, info);
		await expect.poll(() => text(page, 'plan.tjp')).not.toContain('charge ');
		if (phone(info)) {
			await closeDetails(page, info);
			await press(info, page.getByTestId('costs-back'));
			await expect(page.getByRole('tab', { selected: true })).toBeFocused();
			return;
		}

		// A plan that cannot be scheduled, opened on this view: not "Scheduling…" for ever.
		await show(page, info, 'text');
		await typeInto(page, 'plan.tjp', 'task broken "Broken" { depends nowhere }\n');
		await show(page, info, 'gantt');
		await toCosts(page, info);
		await expect(view(page)).toContainText(S.view.outdated, { timeout: READY_TIMEOUT_MS });
		await kept(page, 'nowhere');
		await page.goto('/app');
		await expect(view(page)).toContainText(S.view.stuck, { timeout: READY_TIMEOUT_MS });
		const bar = page.getByRole('radiogroup', { name: 'Views' });
		await expect(bar.getByRole('radio', { name: S.title })).toBeChecked();
	});

	test('a budget from a baseline, and a task without an account', async ({ page }, info) => {
		await open(page);
		await turnOn(page, info);
		if (phone(info)) await closeSheets(page);
		const settings = await planSettings(page, info);
		const baselines = settings.locator('[data-detail="baseline"]');
		await press(info, baselines.locator('> summary'));
		await press(info, baselines.getByTestId('set-baseline'));
		await expect
			.poll(() => text(page, 'plan.tjp'), { timeout: READY_TIMEOUT_MS })
			.toContain('balance');
		await expect(baselines.locator('[data-testid="manage-baseline"] li')).toHaveCount(1, {
			timeout: READY_TIMEOUT_MS,
		});
		if (phone(info)) await closeSheets(page);

		// A new cost, and a task written without an account.
		await show(page, info, 'text');
		await typeInto(
			page,
			'plan.tjp',
			'supplement task design {\n  charge 2000 onend\n}\ntask extra "Training" {\n  effort 3d\n  allocate ann\n}\n',
		);
		await expect
			.poll(async () => (await result(page))?.tasks.some((t) => t.id === 'extra'), {
				timeout: READY_TIMEOUT_MS,
			})
			.toBe(true);
		await show(page, info, 'gantt');
		await toCosts(page, info);
		await expect.poll(() => tile(page, S.view.budget)).toBe(21_200);
		await expect.poll(() => tile(page, S.view.variance)).toBe(2_000);
		const without = page.getByTestId('costs-without');
		await expect(without).toContainText(S.view.without(1));
		await press(info, without.getByRole('button', { name: S.view.showTasks }));
		await expect(without.getByRole('button', { name: 'Training' })).toBeVisible();
		// The picture from the top of the view.
		await view(page)
			.locator('.scroller')
			.evaluate((el) => el.scrollTo(0, 0));
		await both(page, info, 'budget', '[data-testid="costs-view"]', true);

		await press(info, without.getByTestId('costs-give'));
		await expect(without).toBeHidden({ timeout: READY_TIMEOUT_MS });
		await expect.poll(() => tile(page, S.view.atCompletion)).toBe(24_400);
		await expect(view(page).locator('tbody tr').filter({ hasText: 'Training' })).toContainText(
			S.view.added,
		);
		await undo(page, info);
		await expect(without).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await view(page).getByTestId('costs-budget').selectOption('none');
		await expect(totals(page)).not.toContainText(S.view.variance);
	});

	test('asks which accounts count, and leads to the text for what only it can change', async ({
		page,
	}, info) => {
		const plan = PLAN.replace(
			'resource ann "Ann"',
			'account dev "Development"\naccount sales "Sales"\nresource ann "Ann"',
		);
		await open(page, plan);
		const row = await costSettings(page, info);
		await row.getByLabel(S.setting.rate).fill('400');
		await press(info, row.getByTestId('costs-on'));
		await expect(row.getByRole('alert')).toHaveText(S.setting.needPick);
		await row.getByLabel(S.setting.costAccount).selectOption('dev');
		await row.getByLabel(S.setting.revenueAccount).selectOption('sales');
		await expect(row.getByRole('alert')).toHaveCount(0);
		await both(page, info, 'choose', '[data-testid="costs-setting"]');
		await press(info, row.getByTestId('costs-on'));
		await expect.poll(() => text(page, 'plan.tjp')).toContain('balance dev sales');
		if (phone(info)) await closeSheets(page);

		await show(page, info, 'text');
		await typeInto(
			page,
			'plan.tjp',
			'supplement task design {\n  charge 5 onstart\n  charge 6 onend\n}\n',
		);
		await show(page, info, 'gantt');
		await toCosts(page, info);
		await details(page, info, 'Design');
		const part = await costPart(page, info, 'charge');
		await expect(part).toContainText(S.lock.several, { timeout: READY_TIMEOUT_MS });
		await expect(part.getByRole('textbox')).toHaveCount(0);
		await both(page, info, 'locked', phone(info) ? 'dialog[open]' : '[data-testid="task-cost"]');
	});

	test('a long plan mounts only the rows in view', async ({ page }, info) => {
		const long =
			PLAN +
			Array.from({ length: 400 }, (_, i) => `task t${i} "Step ${i}" {\n  duration 1d\n}\n`).join(
				'',
			);
		await open(page, long);
		await turnOn(page, info);
		if (phone(info)) await closeSheets(page);
		await toCosts(page, info);
		const rows = view(page).locator('tbody tr[data-row]');
		await expect.poll(() => rows.count()).toBeLessThan(80);
		await view(page)
			.locator('.scroller')
			.evaluate((el) => el.scrollTo(0, el.scrollHeight));
		await expect(task(page, 'Step 399')).toBeVisible();
		await expect.poll(() => rows.count()).toBeLessThan(80);
	});

	test('a task added right after a plan with costs is opened gets its account', async ({
		page,
	}, info) => {
		await open(page);
		await turnOn(page, info);
		const on = await text(page, 'plan.tjp');
		// The plan is kept in the browser. A new start of the app, without the sample in the address: nothing
		// of costs is loaded yet.
		await kept(page, 'balance cost revenue');
		await page.goto('/app?mode=text&hooks=files,edits');
		await expect
			.poll(() => text(page, 'plan.tjp').catch(() => ''), { timeout: READY_TIMEOUT_MS })
			.toBe(on);
		if (phone(info)) {
			await press(info, page.getByRole('tab', { name: 'Plan', exact: true }));
		} else await show(page, info, 'gantt');
		const add = phone(info)
			? page.locator('#panel-plan').getByTestId('add-task')
			: page.getByTestId('add-task');
		await expect(add).toBeEnabled({ timeout: READY_TIMEOUT_MS });
		await press(info, add);
		if (phone(info)) {
			const form = page.getByTestId('plan-add-task');
			await form.getByRole('textbox').fill('New task');
			await press(info, form.getByRole('button', { name: 'Add', exact: true }));
		}
		await expect
			.poll(() => text(page, 'plan.tjp'), { timeout: READY_TIMEOUT_MS })
			.toMatch(/task new_task "New task" \{\s*chargeset \w+/);
	});

	test('a phone has Back and the four choices in one row, also at 320 px', async ({
		page,
	}, info) => {
		test.skip(!phone(info), 'the phone head');
		await open(page);
		await turnOn(page, info);
		await closeSheets(page);
		await toCosts(page, info);
		const back = view(page).getByTestId('costs-back');
		const choices = view(page).getByRole('radiogroup', { name: S.view.by }).getByRole('radio');
		await expect(choices).toHaveCount(4);
		for (const width of [360, 320]) {
			await page.setViewportSize({ width, height: 700 });
			await still(page);
			const first = (await back.boundingBox())!;
			const boxes = await choices.evaluateAll((all) =>
				all.map((el) => {
					const r = el.getBoundingClientRect();
					const cut = el.scrollWidth > el.clientWidth + 1;
					return { y: r.y + r.height / 2, height: r.height, right: r.right, cut };
				}),
			);
			for (const box of boxes) {
				expect(Math.abs(box.y - (first.y + first.height / 2))).toBeLessThan(2);
				expect(box.height).toBeGreaterThanOrEqual(44);
				expect(box.right).toBeLessThanOrEqual(width);
				expect(box.cut).toBe(false);
			}
		}
		await shot(page, info, 'narrow');
	});

	test('the Costs view goes by keyboard', async ({ page }, info) => {
		test.skip(phone(info), 'a keyboard is the desktop');
		await open(page);
		await turnOn(page, info);
		const bar = page.getByRole('radiogroup', { name: 'Views' });
		// In the bar once the engine has the costs.
		await expect(bar.getByRole('radio', { name: S.title })).toBeVisible({
			timeout: READY_TIMEOUT_MS,
		});
		await bar.getByRole('radio', { name: 'Gantt' }).press('End');
		await expect(bar.getByRole('radio', { name: S.title })).toBeFocused();
		await expect(totals(page)).toBeVisible({ timeout: READY_TIMEOUT_MS });

		const by = view(page).getByRole('radiogroup', { name: S.view.by });
		await by.getByRole('radio', { name: S.view.tasks }).focus();
		await page.keyboard.press('Tab');
		await expect(task(page, 'Design')).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await expect(task(page, 'Build')).toBeFocused();
		await page.keyboard.press('ArrowLeft');
		await expect(task(page, 'Parts')).toHaveCount(0);
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('ArrowDown');
		await expect(task(page, 'Parts')).toBeFocused();
		await page.keyboard.press('ArrowLeft');
		await expect(task(page, 'Build')).toBeFocused();
		await page.keyboard.press('End');
		await expect(task(page, 'Ship')).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(inspector(page)).toBeVisible({ timeout: 30_000 });
		await expect(inspector(page).locator('details[data-section="cost"]')).toBeVisible({
			timeout: 30_000,
		});

		await by.getByRole('radio', { name: S.view.tasks }).press('ArrowRight');
		await expect(by.getByRole('radio', { name: S.view.accounts })).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(view(page).getByRole('button', { name: S.view.collapse('Cost') })).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(view(page).getByRole('button', { name: S.view.expand('Cost') })).toBeFocused();
	});
});
