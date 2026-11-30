// SPDX-License-Identifier: GPL-2.0-or-later
// The app opens and schedules offline after one visit (phase-4.md 16.2, the gate's second
// criterion; 9.1; 13.2), on desktop, Pixel 7 and iPhone 14, against the production build with
// service workers allowed (lib/sw-rig.ts). The steps are lib/offline-scenario.ts; the same run
// under /mainspring/ is tests/base-path/offline.spec.ts. Timings from the cache go to
// test-results/offline.json.
import { offlineScenario } from './lib/offline-scenario';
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
