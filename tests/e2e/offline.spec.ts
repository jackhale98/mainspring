// SPDX-License-Identifier: GPL-2.0-or-later
// The app opens and schedules offline after one visit (phase-4.md 16.2, the second gate
// criterion; 9.1; 13.2), on desktop, Pixel 7 and iPhone 14, against the production build with
// service workers allowed (lib/sw-rig.ts). The steps are lib/offline-scenario.ts; the same run
// under /mainspring/ is tests/base-path/offline.spec.ts. Timings from the cache go to
// test-results/offline.json.
import { offlineCommitScenario, offlineScenario } from './lib/offline-scenario';
import { skipOnWebKitIfAllowlisted } from './lib/webkit-allowlist';
import { test } from './lib/sw-rig';
import { READY_TIMEOUT_MS } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 4);

test('after one visit the app opens, schedules and keeps an edit offline', async ({
	context,
	page,
	site,
}, info) => {
	await offlineScenario({ context, page, site }, info);
});

test('a commit made offline is queued, and pushed back online (16.2 step 5)', async ({
	context,
	page,
	site,
	github,
}, info) => {
	// WebKit in Playwright does not route a request the service worker passes on: the fake GitHub
	// cannot answer there (webkit-allowlist.ts, 'webkit-sw').
	skipOnWebKitIfAllowlisted(info);
	await offlineCommitScenario({ context, page, site, github });
});
