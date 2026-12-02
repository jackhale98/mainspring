// SPDX-License-Identifier: GPL-2.0-or-later
// The content security policy under the GitHub Pages base path (phase-4.md 10.2, section 20: "the
// served page carries the CSP <meta> and csp.spec.ts passes under /mainspring/"; T19, ADR-0020).
// Run by `npm run test:base-path` (desktop Chromium) on the build made with
// MAINSPRING_BASE=/mainspring/: the first visit, the engine's boot, a schedule, ready offline, an
// update taken with Reload and an offline reopen refuse nothing, with the policy as the meta tag
// Pages serves, and as the header the build's `_headers` gives `/mainspring/*`. The other flows of
// tests/e2e/csp.spec.ts open the app by root paths, so they run at the root base only.
import { DELIVERIES, deliveryName, expect, serviceWorkerFlow, test } from '../e2e/lib/csp-rig';
import { READY_TIMEOUT_MS } from '../e2e/lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 5);
test.use({ serviceWorkers: 'allow' });

for (const delivery of DELIVERIES) {
	test.describe(`the policy as ${deliveryName(delivery)}`, () => {
		test.use({ delivery });

		test('under the base path, the service worker flow refuses nothing', async ({
			context,
			page,
			site,
			csp,
		}, info) => {
			expect(site.base, 'a build made with MAINSPRING_BASE=/mainspring/').not.toBe('/');
			await serviceWorkerFlow({ context, page, site, csp, delivery }, info);
		});
	});
}
