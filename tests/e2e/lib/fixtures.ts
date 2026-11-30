// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The shared e2e fixtures of the specs written from Phase 4 on (phase-4.md 13.3):
 *
 *   import { test, expect } from './lib/fixtures';
 *
 * - `guard` (automatic): the network guard on the test's context; the test fails at its end if a
 *   request went to a host that is not the app, the fake GitHub or `networkAllow`.
 * - `github`: one `FakeGitHub` for the test, routed on the test's context and allowed in the guard.
 *   A test that does not ask for it has no GitHub: `api.github.com` is a violation.
 * - `newDevice()`: another browser context with the project's emulation (a second device), guarded
 *   and served by the same `github`, for the two-device spec.
 * - `networkAllow`: an option, `test.use({ networkAllow: ['fonts.example'] })`.
 *
 * Specs written before Phase 4 import `test` from `@playwright/test` and are not guarded.
 */
import { test as base, expect, type BrowserContextOptions, type Page } from '@playwright/test';
import { FakeGitHub } from '../../fakes/github/fake-github';
import { installFakeGitHub } from '../../fakes/github/playwright';
import { NetworkGuard } from './network-guard';

export interface Device {
	readonly page: Page;
	close(): Promise<void>;
}

interface Fixtures {
	networkAllow: string[];
	guard: NetworkGuard;
	github: FakeGitHub;
	newDevice: () => Promise<Device>;
}

export const test = base.extend<Fixtures>({
	networkAllow: [[], { option: true }],

	guard: [
		async ({ context, baseURL, networkAllow }, use) => {
			const guard = new NetworkGuard(
				new URL(baseURL ?? 'http://localhost:4321/').origin,
				networkAllow,
			);
			await guard.attach(context);
			await use(guard);
			if (guard.violations.length > 0) {
				throw new Error(
					`The test requested hosts outside the app, the fake GitHub and networkAllow:\n  ${guard.violations.join('\n  ')}`,
				);
			}
		},
		{ auto: true },
	],

	github: async ({ context, guard }, use) => {
		const fake = new FakeGitHub();
		guard.allowHost(...fake.hosts);
		await installFakeGitHub(context, fake);
		await use(fake);
	},

	newDevice: async ({ browser, guard, github, baseURL }, use, testInfo) => {
		const opened: Device[] = [];
		await use(async () => {
			// A context made by hand does not inherit the project's `use`: pass it on.
			const { defaultBrowserType: _browser, ...projectUse } = testInfo.project.use;
			const context = await browser.newContext({
				...(projectUse as BrowserContextOptions),
				...(baseURL === undefined ? {} : { baseURL }),
			});
			await guard.attach(context);
			await installFakeGitHub(context, github);
			const device: Device = { page: await context.newPage(), close: () => context.close() };
			opened.push(device);
			return device;
		});
		await Promise.all(opened.map((d) => d.close().catch(() => undefined)));
	},
});

export { expect };
