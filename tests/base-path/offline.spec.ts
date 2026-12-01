// SPDX-License-Identifier: GPL-2.0-or-later
// The gate's offline criterion under the GitHub Pages base path (phase-4.md 16.2, 13.5 `base-path`;
// ADR-0006): the service worker registers with scope /mainspring/ and the app opens, schedules and
// keeps an edit offline after one visit. Run by `npm run test:base-path` (desktop Chromium) on the
// build made with MAINSPRING_BASE=/mainspring/; the site is served under the base it was built with
// (tests/e2e/lib/sw-rig.ts), and the steps are those of tests/e2e/offline.spec.ts.
import { offlineCommitScenario, offlineScenario } from '../e2e/lib/offline-scenario';
import { expect, test } from '../e2e/lib/sw-rig';
import { READY_TIMEOUT_MS } from '../e2e/lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 4);

test('under the base path, the app opens and schedules offline after one visit', async ({
	context,
	page,
	site,
}, info) => {
	expect(site.base, 'a build made with MAINSPRING_BASE=/mainspring/').not.toBe('/');
	// Every request of the run, the service worker's own included, stays under the base.
	const outside: string[] = [];
	context.on('request', (r) => {
		const u = new URL(r.url());
		if (u.origin === site.origin && !u.pathname.startsWith(site.base)) outside.push(u.href);
	});
	const last = await offlineScenario({ context, page, site }, info);
	expect(
		await last.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.scope),
	).toBe(site.url);
	expect(outside).toEqual([]);
	expect(site.hits.filter((h) => !h.startsWith(site.base))).toEqual([]);
});

test('under the base path, a commit made offline is queued and pushed back online', async ({
	context,
	page,
	site,
	github,
}) => {
	await offlineCommitScenario({ context, page, site, github });
});
