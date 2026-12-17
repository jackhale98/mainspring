// SPDX-License-Identifier: GPL-2.0-or-later
// Page vitals of the landing page and the app (T23; phase-4.md 12.2, 12.3): what Lighthouse's
// performance score is built from, read in the page with the browser's own observers, because
// Lighthouse itself is not installed here. First contentful paint, largest contentful paint,
// cumulative layout shift, and the blocking time (the part of each long task over 50 ms) up to the
// first result of the engine on the app. Desktop is unthrottled; the phone project runs Lighthouse's
// mobile conditions (4x CPU, 1.6 Mbit/s, 150 ms round trip). Recorded, never asserted: the timing
// tier records phones (ADR-0016). Written to test-results/phase4-vitals-<page>-<project>.json.
import { expect, test } from '@playwright/test';
import { perfEnvironment, recordFile } from './lib/perf-env';
import { isTouch } from './lib/gantt-rig';
import { frames } from './lib/settle';
import { READY_TIMEOUT_MS } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 2);

for (const [name, url] of [
	['landing', '/'],
	['app', '/app?sample=ui-basic&mode=visual'],
] as const) {
	test(`vitals of ${name}`, { tag: '@timing' }, async ({ page }, info) => {
		// WebKit has no DevTools Protocol, so the iPhone runs unthrottled and records what its own
		// observers give (no long tasks or largest paint there: those are listed as unsupported).
		const chromium = page.context().browser()?.browserType().name() === 'chromium';
		const mobile = isTouch(info) && chromium;
		if (mobile) {
			const cdp = await page.context().newCDPSession(page);
			await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
			await cdp.send('Network.enable');
			await cdp.send('Network.emulateNetworkConditions', {
				offline: false,
				latency: 150,
				downloadThroughput: (1.6 * 1024 * 1024) / 8,
				uploadThroughput: (750 * 1024) / 8,
			});
		}
		await page.addInitScript(() => {
			const v = {
				fcp: 0,
				lcp: 0,
				cls: 0,
				longTasks: [] as Array<[number, number]>,
				unsupported: [] as string[],
			};
			(window as unknown as { __vitals: typeof v }).__vitals = v;
			const watch = (type: string, f: (e: PerformanceEntry) => void): void => {
				try {
					new PerformanceObserver((l) => l.getEntries().forEach(f)).observe({
						type,
						buffered: true,
					});
				} catch {
					v.unsupported.push(type);
				}
			};
			watch('paint', (e) => {
				if (e.name === 'first-contentful-paint') v.fcp = Math.round(e.startTime);
			});
			watch('largest-contentful-paint', (e) => (v.lcp = Math.round(e.startTime)));
			watch('layout-shift', (e) => {
				const s = e as PerformanceEntry & { value: number; hadRecentInput: boolean };
				if (!s.hadRecentInput) v.cls += s.value;
			});
			watch('longtask', (e) => v.longTasks.push([Math.round(e.startTime), Math.round(e.duration)]));
		});
		await page.goto(url, { waitUntil: 'load' });
		if (name === 'app') {
			await expect(page.getByRole('group', { name: 'Plan status' })).toContainText('Scheduled', {
				timeout: READY_TIMEOUT_MS,
			});
		}
		await frames(page, 90);
		const v = await page.evaluate(
			() =>
				(
					window as unknown as {
						__vitals: {
							fcp: number;
							lcp: number;
							cls: number;
							longTasks: Array<[number, number]>;
							unsupported: string[];
						};
					}
				).__vitals,
		);
		const tbt = v.longTasks
			.filter(([s]) => s >= v.fcp)
			.reduce((n, [, d]) => n + Math.max(0, d - 50), 0);
		const report = {
			environment: await perfEnvironment(page, info, mobile ? 4 : 1),
			network: mobile ? '1.6 Mbit/s down, 150 ms round trip (Lighthouse mobile)' : 'none',
			page: url,
			fcpMs: v.fcp,
			lcpMs: v.lcp,
			cls: Math.round(v.cls * 1000) / 1000,
			blockingTimeMs: tbt,
			longTasks: v.longTasks,
			unsupported: v.unsupported,
		};
		recordFile(`phase4-vitals-${name}-${info.project.name}`, report);
		console.log(`phase4 vitals ${name} ${info.project.name}`, JSON.stringify(report));
	});
}
