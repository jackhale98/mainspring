// SPDX-License-Identifier: GPL-2.0-or-later
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env['E2E_PORT'] ?? 4321);

// Use a preinstalled Chromium when CHROMIUM_PATH is set (e.g. sandboxes without downloads).
const launchOptions = process.env['CHROMIUM_PATH']
	? { executablePath: process.env['CHROMIUM_PATH'] }
	: {};

export default defineConfig({
	// Two tiers (ADR-0016 section 1): the merge run uses `--grep-invert @timing`; the timing job
	// (ci.yml `timing`, nightly.yml) runs `--grep @timing --workers=1`, alone on its runner.
	testDir: 'tests/e2e',
	// Vitest unit tests live beside the helpers; responsiveness has its own config. The Text mode
	// timings (about 8 minutes, serial) run only with E2E_PERF=1: nightly and `npm run test:e2e:perf`.
	// The engine cost measurement (minutes per project) runs only with ENGINE_COST=1, by hand.
	testIgnore: [
		'**/*.test.ts',
		'**/engine-responsiveness.spec.ts',
		'**/workload-responsiveness.spec.ts',
		...(process.env['E2E_PERF'] === '1' ? [] : ['**/text-mode-perf.spec.ts']),
		...(process.env['ENGINE_COST'] === '1' ? [] : ['**/engine-cost.spec.ts']),
	],
	fullyParallel: true,
	forbidOnly: !!process.env['CI'],
	retries: process.env['CI'] ? 1 : 0,
	// CI also writes the JSON results, which scripts/ci/flaky-summary.mjs reads to name the tests
	// that passed only on their retry (ADR-0016 section 5).
	reporter: process.env['CI']
		? [['github'], ['json', { outputFile: 'test-results/e2e-results.json' }]]
		: 'list',
	use: {
		baseURL: `http://localhost:${PORT}/`,
		trace: 'retain-on-failure',
		// The app registers its service worker after the first result (phase-4.md 9.1): blocked here,
		// so caching and routing never reach a spec. Only the service worker specs allow it
		// (tests/e2e/lib/sw-rig.ts: offline.spec.ts, pwa-update.spec.ts; 13.4).
		serviceWorkers: 'block',
	},
	projects: [
		{ name: 'desktop', use: { ...devices['Desktop Chrome'], launchOptions } },
		{ name: 'pixel-7', use: { ...devices['Pixel 7'], launchOptions } },
		// WebKit. Needs `playwright install webkit` (CI installs it).
		{ name: 'iphone-14', use: { ...devices['iPhone 14'] } },
	],
	webServer: {
		command: `npm run preview -- --port ${PORT} --host localhost --ignore-lock`,
		url: `http://localhost:${PORT}/`,
		reuseExistingServer: !process.env['CI'],
	},
});
