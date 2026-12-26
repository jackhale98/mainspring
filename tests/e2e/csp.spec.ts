// SPDX-License-Identifier: GPL-2.0-or-later
// The content security policy refuses nothing the app does (phase-4.md 10.2, 13.2; T19; ADR-0020),
// on desktop, Pixel 7 and iPhone 14, against the production build served by the spec itself, in both
// forms the policy ships in:
//
// - `meta`: as GitHub Pages serves the site, the staging site for now (section 20): the pages carry
//   the policy in a `<meta>` tag, no response has a header.
// - `header`: as a host that applies the build's `_headers` serves it (Cloudflare, later): every
//   response carries the policy as a header, with `frame-ancestors`, and the other security headers.
//   Here the engine worker and the service worker run under the policy too (a meta tag reaches
//   neither), which is where 'unsafe-eval' was once needed (engine/bridge/wasm/tj_wasm_js.rb).
//
// The flows: a first visit from the landing page, the engine's boot, a schedule; the service worker:
// ready offline, an update taken with Reload, and the app reopened offline; GitHub sign-in with a
// token against the fake GitHub (and the device flow, in a build with a sign-in relay); Export of the
// Gantt as PNG, the tasks as CSV and the plan files as a zip; a report on screen and on paper; the
// conflict view, from a sync to a committed merge. Each test fails on any violation, console report or refused eval of the enforced
// policy (lib/csp-watch.ts), and writes the counts per step to test-results/csp/.
//
// The fake GitHub answers `api.github.com`, which the shipped policy allows; Playwright routes the
// request after the policy has let it go, so the policy is not loosened for it. The sign-in relay is
// in `connect-src` only in a build that configures it, and so is its test here (it skips without).
//
// CSP_STYLE_REPORT=1 also measures a stricter policy for styles (lib/csp-rig.ts). The service worker
// flow also runs under /mainspring/ (tests/base-path/csp.spec.ts).
import fs from 'node:fs';
import { unzipSync } from 'fflate';
import type { Download } from '@playwright/test';
import {
	DELIVERIES,
	deliveryName,
	expect,
	scheduled,
	serviceWorkerFlow,
	test,
} from './lib/csp-rig';
import { download, openPlan, pngSize, withoutClipboardItem, withoutShare } from './lib/export-rig';
import { goButton, openSheet, pickRepo, repoRow, seed, signIn, signInWith } from './lib/github-ui';
import { asProjectDevice, currentPlan, openChooser, pressFileButton } from './lib/plan-chooser';
import { control, call, openPlan as openGitHubPlan, TOKEN_A } from './lib/sync-rig';
import { pushTheirs, seedConflict, typeMine } from './lib/conflict-rig';
import {
	applyToDone,
	choose,
	commitMerge,
	openView,
	syncToConflict,
	view,
} from './lib/conflict-view-rig';
import { READY_TIMEOUT_MS, openApp, strip } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 5);

const bytesOf = async (file: Download): Promise<Buffer> => fs.readFileSync(await file.path());

for (const delivery of DELIVERIES) {
	test.describe(`the policy as ${deliveryName(delivery)}`, () => {
		test.use({ delivery });

		test.describe('with the service worker', () => {
			test.use({ serviceWorkers: 'allow' });

			test('first visit, engine boot, a schedule; ready offline, an update with Reload, offline reopen', async ({
				context,
				page,
				site,
				csp,
			}, info) => {
				await serviceWorkerFlow({ context, page, site, csp, delivery }, info);
			});
		});

		test.describe('without a service worker', () => {
			test('GitHub sign-in with a token against the fake, then a plan opened from it', async ({
				page,
				github,
				csp,
			}, info) => {
				await asProjectDevice(page, info);
				seed(github);
				await openApp(page, 'ui-basic');
				csp.step('open the app');
				await openSheet(page, 'open-github');
				await signInWith(page);
				await expect(repoRow(page, 'octo/home')).toBeEnabled();
				csp.step('sign in with a token');
				await pickRepo(page, 'octo/home');
				await page.locator('[data-folder="one"]').click();
				await goButton(page, 'open').click();
				await expect(currentPlan(page)).toHaveText('home/one');
				await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 30_000 });
				await expect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
				csp.step('a plan opened from GitHub');
			});

			test('GitHub sign-in with the device flow, where the build has a relay', async ({
				page,
				github,
				csp,
			}, info) => {
				await asProjectDevice(page, info);
				await openApp(page, 'ui-basic');
				await openSheet(page, 'open-github');
				await expect(signIn(page)).not.toHaveAttribute('data-screen', 'loading');
				const start = signIn(page).getByRole('button', { name: /Sign in with GitHub/ });
				test.skip(
					(await start.count()) === 0,
					'this build has no sign-in relay (PUBLIC_GITHUB_RELAY_ORIGIN, PUBLIC_GITHUB_APP_CLIENT_ID)',
				);
				await start.click();
				await expect.poll(() => github.device.flows[0]?.userCode ?? '').not.toBe('');
				await expect(page.getByTestId('device-code')).toHaveText(github.device.flows[0]!.userCode);
				csp.step('the device flow asks the relay for a code');
				github.device.approve({ login: 'octo' });
				await expect(page.getByTestId('github-repos')).toContainText('Signed in as octo', {
					timeout: 30_000,
				});
				csp.step('the relay gives a token, and the repositories are listed');
			});

			test('Export: the Gantt as PNG, the tasks as CSV, the plan files as a zip', async ({
				page,
				csp,
			}, info) => {
				// Every export downloads (no clipboard, no share sheet), so each runs the same way everywhere.
				await withoutClipboardItem(page);
				await withoutShare(page);
				await openPlan(page, info);
				csp.step('open the plan');
				const png = await download(page, info, 'Copy Gantt as image');
				expect(pngSize(await bytesOf(png)).width).toBeGreaterThan(100);
				csp.step('the Gantt as PNG');
				const csv = await download(page, info, 'Export tasks as CSV');
				expect((await bytesOf(csv)).toString('utf8')).toContain('id,name,start,end');
				csp.step('the tasks as CSV');
				await page.goto('app?sample=ui-multifile&mode=text');
				await scheduled(page);
				const [zipped] = await Promise.all([
					page.waitForEvent('download'),
					pressFileButton(page, 'export'),
				]);
				expect(zipped.suggestedFilename()).toMatch(/\.zip$/);
				expect(
					Object.keys(unzipSync(new Uint8Array(await bytesOf(zipped)))).length,
				).toBeGreaterThan(1);
				csp.step('the plan files as a zip');
			});

			test('Reports: a second engine, the frame of a report, and printing it', async ({
				page,
				csp,
			}, info) => {
				await openPlan(page, info);
				if (info.project.name === 'desktop') await page.locator('[data-choice="reports"]').click();
				else {
					await openChooser(page);
					await page.locator('[data-action="reports"]').tap();
				}
				const reports = page.getByTestId('reports-view');
				await reports.locator('[data-report="mainspring_gantt"]').click({ timeout: 60_000 });
				await expect(
					page.frameLocator('[data-testid="report-frame"]').locator('.taskbar').first(),
				).toBeVisible({ timeout: 120_000 });
				csp.step('a report on screen');
				await reports.getByRole('button', { name: /^Print/ }).click();
				await expect(
					page.frameLocator('iframe.report-paper').locator('.ms_part .taskbar').first(),
				).toBeAttached();
				csp.step('the report on paper');
			});

			test('the conflict view: a sync with conflicts, Download both versions, Keep mine, Apply, Commit', async ({
				page,
				github,
				csp,
			}) => {
				seedConflict(github);
				await openGitHubPlan(page, TOKEN_A);
				pushTheirs(github);
				await typeMine(page);
				await syncToConflict(page, () => call(page, 'sync'));
				csp.step('a sync finds conflicts');
				await openView(page);
				await page.evaluate(() => {
					for (const k of ['share', 'canShare'])
						Object.defineProperty(navigator, k, { value: undefined, configurable: true });
				});
				const [both] = await Promise.all([
					page.waitForEvent('download'),
					view(page).getByTestId('conflict-download').click(),
				]);
				expect(both.suggestedFilename()).toMatch(/-both-versions\.zip$/);
				csp.step('the conflict view, Download both versions');
				const groups = view(page).getByTestId('conflict-group');
				for (let i = 0; i < (await groups.count()); i++) await choose(groups.nth(i), 'Keep mine');
				await applyToDone(page);
				await commitMerge(page);
				csp.step('Keep mine, Apply, Commit the merge');
			});
		});
	});
}
