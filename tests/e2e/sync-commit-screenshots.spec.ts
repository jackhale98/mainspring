// SPDX-License-Identifier: GPL-2.0-or-later
// Pictures of the Commit sheet and the GitHub states of the Sync panel (SCREENSHOTS=1; phase-4.md 11.1,
// 26; T14 part two), light and dark, on a desktop (1440 px), a tablet (820 x 1180 on the desktop
// project), the Pixel 7 and the iPhone 14: the Commit sheet, the Commit sheet of a plan with an error,
// a commit queued offline, Reconnect, and a merge that needs review with a new error and with a new
// warning: docs/phases/screenshots/phase-4/t14b-<what>-<device>-<scheme>.png. Without SCREENSHOTS=1
// the tests are skipped (each boots the engine).
import fs from 'node:fs';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { REPO } from '../golden/corpus';
import { expect, test, type Device } from './lib/fixtures';
import { deviceName } from './lib/gantt-rig';
import { modKey } from './lib/keys';
import { pictureReady } from './lib/settle';
import {
	TOKEN_A,
	TOKEN_B,
	call,
	closePanel,
	control,
	edit,
	kind,
	openPanel,
	openPlan,
	panel,
	seed,
	sheet,
	warm,
} from './lib/sync-rig';
import { READY_TIMEOUT_MS } from './lib/text-mode';

const DIR = path.join(REPO, 'docs', 'phases', 'screenshots', 'phase-4');
test.setTimeout(READY_TIMEOUT_MS * 3 + 180_000);
test.skip(!process.env['SCREENSHOTS'], 'pictures only on request');

const file = (what: string, info: TestInfo, scheme: string, device = deviceName(info)): string =>
	path.join(DIR, `t14b-${what}-${device}-${scheme}.png`);
const EFFORT = { type: 'setAttr', task: 'x', attr: 'effort', value: '5d' } as const;

type Surface = 'panel' | 'sheet';

/** The panel's disclosure of what each side changed, open for the picture. */
async function details(page: Page): Promise<void> {
	await panel(page).getByText('What changed on each side').click();
}

/** Opens the surface the picture is of; the Commit sheet by the key, as a person with a keyboard does. */
async function show(page: Page, surface: Surface): Promise<void> {
	if (surface === 'panel') await openPanel(page);
	else {
		await page.keyboard.press(`${await modKey(page)}+s`);
		await expect(sheet(page)).toBeVisible();
		await expect(sheet(page).getByTestId('commit-check')).not.toHaveText(/^Checking/);
	}
}

async function hide(page: Page, surface: Surface): Promise<void> {
	if (surface === 'panel') await closePanel(page);
	else {
		await page.keyboard.press('Escape');
		await expect(sheet(page)).toBeHidden();
	}
}

/** The picture at each size of the project (the desktop project also does a tablet). */
async function shoot(
	page: Page,
	what: string,
	info: TestInfo,
	scheme: string,
	surface: Surface,
	prepare: (page: Page) => Promise<void> = async () => undefined,
): Promise<void> {
	await show(page, surface);
	await prepare(page);
	await pictureReady(page);
	await page.screenshot({ path: file(what, info, scheme) });
	await hide(page, surface);
	if (info.project.name !== 'desktop') return;
	await page.setViewportSize({ width: 820, height: 1180 });
	await show(page, surface);
	await prepare(page);
	await pictureReady(page);
	await page.screenshot({ path: file(what, info, scheme, 'tablet') });
	await hide(page, surface);
	await page.setViewportSize({ width: 1440, height: 900 });
}

for (const scheme of ['light', 'dark'] as const) {
	test.describe(`the sync UI of a GitHub plan (${scheme})`, () => {
		test.beforeEach(async ({ page, github }, info) => {
			fs.mkdirSync(DIR, { recursive: true });
			seed(github, [TOKEN_A, TOKEN_B]);
			await page.emulateMedia({ colorScheme: scheme });
			if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
		});

		test('the Commit sheet, with an error, queued offline, and Reconnect', async ({
			page,
			github,
		}, info) => {
			await openPlan(page, TOKEN_A);
			await warm(page);
			expect(await edit(page, EFFORT)).toBe('applied');
			await expect(control(page)).toHaveAttribute('data-kind', 'changes');
			await shoot(page, 'commit', info, scheme, 'sheet');

			// An error in the text: "Commit anyway", with the error named.
			expect(
				await call(page, 'replaceText', 'plan.tjp', 'effort 5d', 'effort 5d\n  depends !nope'),
			).toBe(true);
			await shoot(page, 'commit-errors', info, scheme, 'sheet');
			expect(await call(page, 'replaceText', 'plan.tjp', '\n  depends !nope', '')).toBe(true);

			// Offline: the commit is kept and listed.
			await page.context().setOffline(true);
			github.setOffline(true);
			await page.keyboard.press(`${await modKey(page)}+s`);
			await expect(sheet(page).getByTestId('commit-check')).toHaveText('The plan schedules.');
			await sheet(page)
				.getByRole('textbox', { name: 'Commit message' })
				.fill('Longer effort for X');
			await sheet(page).getByTestId('commit-button').click();
			await expect(control(page)).toHaveAttribute('data-kind', 'queued');
			await shoot(page, 'queued', info, scheme, 'panel');
			await page.context().setOffline(false);
			github.setOffline(false);
			await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 60_000 });

			// The sign-in is revoked: the next commit waits for Reconnect.
			github.expireToken(TOKEN_A);
			expect(await edit(page, { ...EFFORT, value: '6d' })).toBe('applied');
			await page.keyboard.press(`${await modKey(page)}+s`);
			await expect(sheet(page).getByTestId('commit-check')).toHaveText('The plan schedules.');
			await sheet(page).getByTestId('commit-button').click();
			await expect.poll(() => kind(page), { timeout: 30_000 }).toBe('queued');
			await shoot(page, 'reconnect', info, scheme, 'panel');
		});

		test.describe('a merge that needs review', () => {
			let b: Device;
			test.beforeEach(async ({ newDevice }) => {
				b = await newDevice();
				await b.page.emulateMedia({ colorScheme: scheme });
			});

			test('with a new error, and with a new warning', async ({ page }, info) => {
				// B is the picture's device: it takes the project's size.
				const vp = page.viewportSize();
				if (vp) await b.page.setViewportSize(vp);
				await openPlan(page, TOKEN_A);
				await openPlan(b.page, TOKEN_B);
				// The new warning first: A limits X's end, B makes X longer.
				expect(
					await call(
						page,
						'replaceText',
						'plan.tjp',
						'  effort 3d\n',
						'  effort 3d\n  maxend 2027-01-07\n',
					),
				).toBe(true);
				expect(await call(page, 'save')).toMatchObject({ kind: 'synced' });
				expect(await edit(b.page, { ...EFFORT, value: '8d' })).toBe('applied');
				await openPanel(b.page);
				await panel(b.page).getByRole('button', { name: 'Sync now' }).click();
				await expect(control(b.page)).toHaveAttribute('data-kind', 'review', { timeout: 60_000 });
				await shoot(b.page, 'review-warnings', info, scheme, 'panel', details);
				// Accept it; then the new error: A deletes T, B makes X depend on T.
				await openPanel(b.page);
				await panel(b.page).getByRole('button', { name: 'Accept the warning and commit' }).click();
				await expect(control(b.page)).toHaveAttribute('data-kind', 'saved', { timeout: 60_000 });
				await closePanel(b.page);
				await call(page, 'sync');
				expect(await edit(page, { type: 'deleteTask', task: 't' })).toBe('applied');
				expect(await call(page, 'save')).toMatchObject({ kind: 'synced' });
				expect(await edit(b.page, { type: 'addDepends', task: 'x', target: 't' })).toBe('applied');
				await openPanel(b.page);
				await panel(b.page).getByRole('button', { name: 'Sync now' }).click();
				await expect(control(b.page)).toHaveAttribute('data-kind', 'blocked', { timeout: 60_000 });
				await shoot(b.page, 'review-error', info, scheme, 'panel', details);
			});
		});
	});
}
