// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Serves the fake GitHub to a Playwright page or context: `https://api.github.com/**` and the
 * sign-in relay's host answer from the same `FakeGitHub`, in the test process, so two browser
 * contexts of one test share one GitHub (phase-4.md 13.3, 16.1). Route handlers run in the test
 * process, so `fake.commit(...)`, `fake.requests` and the other controls are plain calls.
 */
import type { BrowserContext, Page } from '@playwright/test';
import type { FakeGitHub } from './fake-github';

/** Routes the fake's hosts on `target` (a later route wins over an earlier one). */
export async function installFakeGitHub(
	target: Page | BrowserContext,
	fake: FakeGitHub,
): Promise<void> {
	const hosts = new Set(fake.hosts);
	const browser = 'browser' in target ? target.browser() : target.context().browser();
	const fullBodyFor304 = browser?.browserType().name() === 'webkit';
	await target.route(
		(url) => hosts.has(url.host),
		async (route) => {
			const req = route.request();
			const body = req.postDataBuffer();
			let res: Response;
			try {
				res = await fake.handle(
					new Request(req.url(), {
						method: req.method(),
						headers: req.headers(),
						...(body === null ? {} : { body: new Uint8Array(body) }),
					}),
					{ fullBodyFor304 },
				);
			} catch {
				await route.abort('internetdisconnected');
				return;
			}
			await route.fulfill({
				status: res.status,
				headers: Object.fromEntries(res.headers),
				body: Buffer.from(await res.arrayBuffer()),
			});
		},
	);
}
