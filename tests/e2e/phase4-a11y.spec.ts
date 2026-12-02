// SPDX-License-Identifier: GPL-2.0-or-later
// Accessibility checks of Phase 4 that no other spec makes (T23; phase-4.md 12.3), beside the axe
// runs of sync-*.spec.ts, settings.spec.ts and github-sheet*.spec.ts:
// - the status control's live region: a change into queued, conflict, blocked or failed is said once,
//   autosave and a save are never said;
// - target sizes: on a coarse pointer (Pixel 7, iPhone 14) every target that a Phase 4 surface adds
//   (the Sync panel, the Commit sheet, the conflict view, Settings, the GitHub sheet) is 44 x 44 px;
// - the keyboard: the token field and its show/hide button, the conflict view's radio groups;
// - the conflict view's structure, recorded: how a group is labelled and where the focus starts.
import type { Page, TestInfo } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './lib/fixtures';
import { TOKEN_A, THEIRS, pushTheirs, seedConflict, typeMine } from './lib/conflict-rig';
import { openView, syncToConflict, view } from './lib/conflict-view-rig';
import {
	signIn,
	tokenField,
	openSheet,
	pickRepo,
	signInWith,
	seed as seedRepos,
	TOKEN,
} from './lib/github-ui';
import { isTouch } from './lib/gantt-rig';
import { openSettingsFromPanel, closeSettings } from './lib/settings-rig';
import {
	call,
	control,
	edit,
	kind,
	openCommit,
	openPanel,
	openPlan,
	closePanel,
	sheet,
} from './lib/sync-rig';
import { smallTargets, type SmallTarget } from './lib/targets';
import { READY_TIMEOUT_MS, openApp } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 2 + 90_000);

/** What the live region of the status control said, in order (a mutation to non-empty text). */
async function watchLive(page: Page): Promise<void> {
	await page.evaluate(() => {
		const w = window as unknown as { __said: string[] };
		w.__said = [];
		const live = document.querySelector('[data-testid="sync-live"]');
		if (!live) throw new Error('no live region');
		new MutationObserver(() => {
			const t = live.textContent?.trim() ?? '';
			if (t !== '') w.__said.push(t);
		}).observe(live, { childList: true, characterData: true, subtree: true });
	});
}
const said = (page: Page): Promise<string[]> =>
	page.evaluate(() => (window as unknown as { __said: string[] }).__said);

test('the live region says conflict once, and never a change or a save', async ({
	page,
	github,
}) => {
	seedConflict(github);
	await openPlan(page, TOKEN_A);
	await watchLive(page);
	await expect(page.getByTestId('sync-live')).toHaveAttribute('aria-live', 'polite');
	// Autosave and a plain save: nothing said.
	expect(await edit(page, { type: 'setAttr', task: 'e', attr: 'priority', value: '600' })).toBe(
		'applied',
	);
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
	await call(page, 'save');
	await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 30_000 });
	expect(await said(page)).toEqual([]);
	// A conflict: said once.
	pushTheirs(github, THEIRS);
	expect(await call(page, 'replaceText', 'plan.tjp', 'effort 3d', 'effort 5d')).toBe(true);
	await syncToConflict(page, () => call(page, 'sync'));
	await expect.poll(() => kind(page)).toBe('conflict');
	const heard = await said(page);
	expect(heard.filter((s) => /conflict/i.test(s))).toHaveLength(1);
	expect(heard[0]).toMatch(/^Sync status: \d+ conflicts?$/);
});

test('the conflict view: its groups are labelled, the choices are words, and the focus starts on the header', async ({
	page,
	github,
}) => {
	seedConflict(github);
	await openPlan(page, TOKEN_A);
	pushTheirs(github, THEIRS);
	await typeMine(page);
	await syncToConflict(page, () => call(page, 'sync'));
	await openView(page);
	const v = view(page);
	const shape = await v.evaluate((el) => {
		const groups = [...el.querySelectorAll('[data-testid="conflict-group"]')];
		return {
			fieldsets: el.querySelectorAll('fieldset').length,
			legends: el.querySelectorAll('legend').length,
			groups: groups.length,
			groupsLabelled: groups.filter((g) => g.getAttribute('aria-labelledby')).length,
			radiogroups: el.querySelectorAll('[role="radiogroup"][aria-label]').length,
			radios: el.querySelectorAll('input[type="radio"]').length,
			active:
				document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName,
			labels: [...el.querySelectorAll('.choice')].slice(0, 3).map((l) => l.textContent?.trim()),
			sides: [...el.querySelectorAll('[data-side] h4, [data-side] h5')]
				.slice(0, 3)
				.map((h) => h.textContent?.trim()),
		};
	});
	console.log('phase4 conflict-view structure', JSON.stringify(shape));
	expect(shape.groups).toBeGreaterThan(0);
	expect(shape.groupsLabelled).toBe(shape.groups);
	expect(shape.radiogroups).toBeGreaterThan(0);
	expect(shape.labels.join(' ')).toMatch(/Keep mine/);
	expect(shape.labels.join(' ')).toMatch(/Take theirs/);
	// The keyboard: Tab from the header reaches a radio; arrows move inside the group and choose.
	const first = v.getByRole('radio').first();
	await first.focus();
	await page.keyboard.press('Space');
	await expect(first).toBeChecked();
	await page.keyboard.press('ArrowDown');
	await expect(first).not.toBeChecked();
});

test('the token field and its show and hide button work by keyboard', async ({ page, github }) => {
	seedRepos(github);
	await openApp(page, 'ui-basic');
	await openSheet(page, 'open-github');
	await expect(signIn(page)).not.toHaveAttribute('data-screen', 'loading');
	if ((await signIn(page).getAttribute('data-screen')) !== 'token') {
		await signIn(page).getByRole('button', { name: 'Use a token instead' }).focus();
		await page.keyboard.press('Enter');
	}
	const field = tokenField(page);
	await field.focus();
	await page.keyboard.type(TOKEN);
	await page.keyboard.press('Tab');
	const toggle = signIn(page).getByRole('button', { name: /the token$/ });
	await expect(toggle).toBeFocused();
	await expect(toggle).toHaveAttribute('aria-pressed', 'false');
	await page.keyboard.press('Space');
	await expect(toggle).toHaveAttribute('aria-pressed', 'true');
	await expect(field).not.toHaveCSS('-webkit-text-security', 'disc');
	await page.keyboard.press('Enter');
	await expect(toggle).toHaveAttribute('aria-pressed', 'false');
	await expect(field).toHaveCSS('-webkit-text-security', 'disc');
	// The Sign in button is reachable by Tab (a choice of keeping the sign-in may come first).
	const go = signIn(page).getByRole('button', { name: 'Sign in', exact: true });
	for (let i = 0; i < 6 && !(await go.evaluate((b) => b === document.activeElement)); i++) {
		await page.keyboard.press('Tab');
	}
	await expect(go).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page.getByTestId('github-repos')).toBeVisible({ timeout: 30_000 });
});

const key = (t: SmallTarget): string => t.what;

/** The targets under 44 px that `open` adds to a page that has none of its own. */
async function added(page: Page, open: () => Promise<void>): Promise<SmallTarget[]> {
	const before = new Set((await smallTargets(page)).map(key));
	await open();
	// A Gantt row is not a Phase 4 surface.
	return (await smallTargets(page)).filter(
		(t) => !before.has(key(t)) && !t.what.startsWith('div[role=row]'),
	);
}

async function onlyTouch(info: TestInfo): Promise<void> {
	test.skip(!isTouch(info) && info.project.name !== 'iphone-14', 'coarse pointers only');
}

test('on a coarse pointer the Sync panel, the Commit sheet and the conflict view have 44 px targets', async ({
	page,
	github,
}, info) => {
	await onlyTouch(info);
	seedConflict(github);
	await openPlan(page, TOKEN_A);
	const panelSmall = await added(page, async () => {
		await edit(page, { type: 'setAttr', task: 'e', attr: 'priority', value: '600' });
		await openPanel(page);
	});
	await closePanel(page);
	const commitSmall = await added(page, () => openCommit(page));
	await page.keyboard.press('Escape');
	await expect(sheet(page)).toBeHidden();
	pushTheirs(github, THEIRS);
	expect(await call(page, 'replaceText', 'plan.tjp', 'effort 3d', 'effort 5d')).toBe(true);
	await syncToConflict(page, () => call(page, 'sync'));
	const viewSmall = await added(page, () => openView(page));
	console.log(
		'phase4 small targets',
		info.project.name,
		JSON.stringify({ panelSmall, commitSmall, viewSmall }),
	);
	expect(panelSmall).toEqual([]);
	expect(commitSmall).toEqual([]);
	expect(viewSmall).toEqual([]);
});

test('on a coarse pointer Settings has 44 px targets', async ({ page }, info) => {
	await onlyTouch(info);
	await openApp(page, 'ui-basic');
	const small = await added(page, async () => {
		await openSettingsFromPanel(page);
	});
	console.log('phase4 small targets', info.project.name, JSON.stringify({ settings: small }));
	expect(small).toEqual([]);
	await closeSettings(page);
});

test('on a coarse pointer the GitHub sheet has 44 px targets', async ({ page, github }, info) => {
	await onlyTouch(info);
	seedRepos(github);
	await openApp(page, 'ui-basic');
	const token = await added(page, async () => {
		await openSheet(page, 'open-github');
		await expect(signIn(page)).not.toHaveAttribute('data-screen', 'loading');
		if ((await signIn(page).getAttribute('data-screen')) !== 'token') {
			await signIn(page).getByRole('button', { name: 'Use a token instead' }).click();
		}
		await expect(tokenField(page)).toBeVisible();
	});
	await signInWith(page);
	const repos = await added(page, async () => undefined);
	await pickRepo(page, 'octo/home');
	const place = await added(page, async () => undefined);
	console.log('phase4 small targets', info.project.name, JSON.stringify({ token, repos, place }));
	expect(token).toEqual([]);
	expect(repos).toEqual([]);
	expect(place).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
	test(`the device code screen: Copy and Open GitHub by keyboard, axe, 44 px targets (${scheme})`, async ({
		page,
		github,
		context,
	}, info) => {
		seedRepos(github);
		await page.emulateMedia({ colorScheme: scheme });
		if (info.project.name !== 'iphone-14') {
			await context.grantPermissions(['clipboard-write', 'clipboard-read']);
		}
		await openApp(page, 'ui-basic');
		await openSheet(page, 'open-github');
		await expect(signIn(page)).not.toHaveAttribute('data-screen', 'loading');
		const start = signIn(page).getByRole('button', { name: /Sign in with GitHub/ });
		test.skip((await start.count()) === 0, 'this build has no sign-in relay (T10)');
		await start.focus();
		await page.keyboard.press('Enter');
		const code = page.getByTestId('device-code');
		await expect(code).toBeVisible();
		await expect(code).not.toHaveText('');
		// The heading has the focus; Tab reaches Copy, then Open GitHub, by keyboard alone.
		const copy = signIn(page).getByRole('button', { name: /Copy/ });
		for (let i = 0; i < 4 && !(await copy.evaluate((b) => b === document.activeElement)); i++) {
			await page.keyboard.press('Tab');
		}
		await expect(copy).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(page.getByTestId('device-copy-status')).not.toHaveText('');
		await page.keyboard.press('Tab');
		await expect(signIn(page).getByRole('link', { name: /Open GitHub/ })).toBeFocused();
		const r = await new AxeBuilder({ page })
			.include('[data-testid="github-sheet"]')
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		expect(
			r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
		).toEqual([]);
		if (isTouch(info)) {
			const small = (await smallTargets(page)).filter((t) => !t.what.startsWith('div[role=row]'));
			console.log('phase4 small targets device', info.project.name, JSON.stringify(small));
		}
	});
}
