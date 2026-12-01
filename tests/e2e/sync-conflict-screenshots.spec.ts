// SPDX-License-Identifier: GPL-2.0-or-later
// Pictures of the conflict view (SCREENSHOTS=1; phase-4.md 8.3, 11.1, 28; T16), light and dark, on a
// desktop (1440 px), a tablet (820 x 1180 on the desktop project), the Pixel 7 and the iPhone 14:
// an attribute group, a block (side by side, stacked on a phone), Keep both, Edit…, after Apply with
// errors, and ready to commit: docs/phases/screenshots/phase-4/t16-<what>-<device>-<scheme>.png.
// Without SCREENSHOTS=1 the tests are skipped (each boots the engine).
import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { REPO } from '../golden/corpus';
import { pushTheirs, seedConflict, typeMine } from './lib/conflict-rig';
import {
	applyToDone,
	choose,
	group,
	openView,
	syncToConflict,
	typeEdit,
	view,
} from './lib/conflict-view-rig';
import { expect, test } from './lib/fixtures';
import { deviceName } from './lib/gantt-rig';
import { pictureReady } from './lib/settle';
import { TOKEN_A, call, openPlan } from './lib/sync-rig';
import { READY_TIMEOUT_MS } from './lib/text-mode';

const DIR = path.join(REPO, 'docs', 'phases', 'screenshots', 'phase-4');
test.setTimeout(READY_TIMEOUT_MS * 2 + 180_000);
test.skip(!process.env['SCREENSHOTS'], 'pictures only on request');

const file = (what: string, info: TestInfo, scheme: string, device = deviceName(info)): string =>
	path.join(DIR, `t16-${what}-${device}-${scheme}.png`);

/** Scrolls `where` to the middle of the view's own scroll, so that the picture is of it. */
async function center(where: Locator): Promise<void> {
	await where.evaluate((el) => el.scrollIntoView({ block: 'center' }));
}

/** The picture at each size of the project (the desktop project also does a tablet). */
async function shoot(
	page: Page,
	what: string,
	info: TestInfo,
	scheme: string,
	prepare: () => Promise<void>,
): Promise<void> {
	await prepare();
	await pictureReady(page);
	await page.screenshot({ path: file(what, info, scheme) });
	if (info.project.name !== 'desktop') return;
	await page.setViewportSize({ width: 820, height: 1180 });
	await prepare();
	await pictureReady(page);
	await page.screenshot({ path: file(what, info, scheme, 'tablet') });
	await page.setViewportSize({ width: 1440, height: 900 });
}

for (const scheme of ['light', 'dark'] as const) {
	test.describe(`the conflict view (${scheme})`, () => {
		test.beforeEach(async ({ page, github }, info) => {
			fs.mkdirSync(DIR, { recursive: true });
			seedConflict(github);
			await page.emulateMedia({ colorScheme: scheme });
			if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
			await openPlan(page, TOKEN_A);
			pushTheirs(github);
			await typeMine(page);
			await syncToConflict(page, () => call(page, 'sync'));
			await openView(page);
		});

		test('an attribute, a block, Keep both, and Edit…', async ({ page }, info) => {
			const alpha = group(page, 'Alpha');
			await choose(alpha, 'Take theirs');
			await shoot(page, 'attribute', info, scheme, () => center(alpha));
			const gamma = group(page, 'Gamma');
			await choose(gamma, 'Keep mine');
			await shoot(page, 'block', info, scheme, () => center(gamma));
			const text = group(page, 'plan.tjp', 'text');
			await choose(text, 'Keep both');
			await shoot(page, 'keep-both', info, scheme, () => center(text));
			const beta = group(page, 'Beta Mine');
			await choose(beta, 'Edit…');
			await typeEdit(beta, 'task b "Beta Merged" {\n  effort 2d\n  allocate dev\n}\n');
			await shoot(page, 'edit', info, scheme, () => center(beta));
		});

		test('after Apply: with errors, and ready to commit', async ({ page }, info) => {
			// The first run ends in an error: an Edit… that names a task that is not there.
			await choose(group(page, 'Alpha'), 'Edit…');
			await typeEdit(group(page, 'Alpha'), 'effort 5d\n  depends !nope');
			for (const [name, label] of [
				['Beta Mine', 'Keep mine'],
				['Gamma', 'Keep mine'],
				['Delta', 'Take theirs'],
			] as const)
				await choose(group(page, name), label);
			await choose(group(page, 'plan.tjp', 'text'), 'Keep both');
			await choose(group(page, 'work/more.tji', 'file'), 'Keep mine');
			await choose(group(page, 'notes.tji', 'file'), 'Take theirs');
			const done = await applyToDone(page);
			await expect(done.getByTestId('conflict-done-heading')).toHaveText(
				'The merge does not schedule',
			);
			await shoot(page, 'errors', info, scheme, async () => center(done));
			expect(await call(page, 'status').then((s) => s?.kind)).toBe('blocked');
		});

		test('ready to commit', async ({ page }, info) => {
			await choose(group(page, 'Alpha'), 'Keep mine');
			for (const [name, label] of [
				['Beta Mine', 'Keep mine'],
				['Gamma', 'Keep mine'],
				['Delta', 'Take theirs'],
			] as const)
				await choose(group(page, name), label);
			await choose(group(page, 'plan.tjp', 'text'), 'Keep both');
			await choose(group(page, 'work/more.tji', 'file'), 'Keep mine');
			await choose(group(page, 'notes.tji', 'file'), 'Take theirs');
			const done = await applyToDone(page);
			await expect(done.getByTestId('conflict-done-heading')).toHaveText('The merge is applied');
			await shoot(page, 'ready', info, scheme, async () => center(done));
		});
	});
}
