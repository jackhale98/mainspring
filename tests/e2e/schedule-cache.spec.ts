// SPDX-License-Identifier: GPL-2.0-or-later
// The last-schedule cache in the app (ADR-0015; phase-4.md 35, T28c), merge tier, on desktop Chrome,
// Pixel 7 and iPhone 14, on the small plans of tests/fixtures/ui/cache (opened through "Open files…",
// so they are stored plans) and on a sample:
// - A1: a reopen of an unchanged stored plan, or of a sample opened twice, posts no `schedule`
//   message to the engine worker and shows the Gantt; the first edit posts exactly one;
// - A2: a changed stored file, a rewritten `build` in the entry, and (day-bound plan) a new local
//   day or a clock set back each make the reopen post exactly one;
// - A3: a plan with a fixed `now` is reused on a later day; a day-bound plan 3 h later the same day;
// - A8: removing a plan (here by "Save to…" a folder, the one way the app removes a stored plan)
//   removes its entry;
// - A9: the engine details say "Reused the last schedule: ..." and list no timings for a cached
//   result, the timings come back after the first edit's run, and axe passes.
// The messages are counted by an init script that wraps `Worker.prototype.postMessage` (the engine
// client posts `{ type: 'schedule', request }`, src/engine/protocol.ts). The cache entry is read from
// IndexedDB (`mainspring-schedules`, store `last`, ADR-0015 #7). The writer waits 2 s after a result,
// so a test polls for the entry before it reopens. The unit and the property tests cover every other
// case of A2 and A4.
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { isTouch } from './lib/gantt-rig';
import { modKey } from './lib/keys';
import {
	hasFolderApi,
	openFilesVia,
	openWithHooks,
	pickNext,
	seedFolder,
	withPicker,
} from './lib/folder-rig';
import { currentPlan, pressFileButton } from './lib/plan-chooser';
import { READY_TIMEOUT_MS, editor, strip } from './lib/text-mode';

const FIXED = path.join(process.cwd(), 'tests/fixtures/ui/cache/fixed-now.tjp');
const CLOCK = path.join(process.cwd(), 'tests/fixtures/ui/cache/clock-now.tjp');
const SAMPLE = 'ui-basic';
const REUSED = 'Reused the last schedule: the plan has not changed since it ran.';
const HOUR = 3_600_000;

// The day rule reads the device's local calendar date; UTC makes it computable here.
test.use({ timezoneId: 'UTC' });
test.setTimeout(READY_TIMEOUT_MS * 2 + 60_000);

interface Entry {
	key: string;
	value: { v: number; text: string; build: string; host: string; ranFrom: number; clock: boolean };
}

/** Counts the `schedule` messages posted to any worker, per page load, in `window.__schedules`. */
async function countSchedules(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const w = window as unknown as { __schedules: number };
		w.__schedules = 0;
		const post = Worker.prototype.postMessage;
		Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
			const m = args[0] as { type?: string } | null;
			if (m && typeof m === 'object' && m.type === 'schedule') w.__schedules += 1;
			return (post as (...a: unknown[]) => void).apply(this, args);
		} as typeof Worker.prototype.postMessage;
	});
}
const schedules = (page: Page): Promise<number> =>
	page.evaluate(() => (window as unknown as { __schedules: number }).__schedules);

/** The cache's entries now (none when its database does not exist yet). */
function entries(page: Page): Promise<Entry[]> {
	return page.evaluate(async () => {
		const dbs = await indexedDB.databases();
		if (!dbs.some((d) => d.name === 'mainspring-schedules')) return [];
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const r = indexedDB.open('mainspring-schedules');
			r.onsuccess = () => resolve(r.result);
			r.onerror = () => reject(r.error);
		});
		if (!db.objectStoreNames.contains('last')) {
			db.close();
			return [];
		}
		const out = await new Promise<Entry[]>((resolve) => {
			const s = db.transaction('last').objectStore('last');
			const keys = s.getAllKeys();
			const values = s.getAll();
			values.onsuccess = () =>
				resolve(
					(keys.result as string[]).map((key, i) => ({
						key,
						value: values.result[i] as Entry['value'],
					})),
				);
		});
		db.close();
		return out;
	});
}

/** Waits for the writer (2 s after the result) and returns the entry of the one plan kept. */
async function written(page: Page, key?: string): Promise<Entry> {
	await expect
		.poll(
			async () => (await entries(page)).filter((e) => key === undefined || e.key === key).length,
			{
				timeout: 30_000,
				message: 'the cache entry',
			},
		)
		.toBe(1);
	return (await entries(page)).filter((e) => key === undefined || e.key === key)[0]!;
}

/** The entry of the stored plan (the one that is not a sample's). */
async function storedEntry(page: Page): Promise<Entry> {
	await expect
		.poll(async () => (await entries(page)).filter((e) => !e.key.startsWith('sample:')).length, {
			timeout: 30_000,
			message: 'the stored plan’s cache entry',
		})
		.toBe(1);
	return (await entries(page)).find((e) => !e.key.startsWith('sample:'))!;
}

/** Rewrites the cache entry of `key` with `change` applied (another tab's or build's entry). */
function rewrite(page: Page, key: string, field: string, value: unknown): Promise<void> {
	return page.evaluate(
		async ({ key, field, value }) => {
			const db = await new Promise<IDBDatabase>((resolve, reject) => {
				const r = indexedDB.open('mainspring-schedules');
				r.onsuccess = () => resolve(r.result);
				r.onerror = () => reject(r.error);
			});
			await new Promise<void>((resolve, reject) => {
				const t = db.transaction('last', 'readwrite');
				const s = t.objectStore('last');
				s.get(key).onsuccess = (e) => {
					const v = (e.target as IDBRequest).result as Record<string, unknown>;
					s.put({ ...v, [field]: value }, key);
				};
				t.oncomplete = () => resolve();
				t.onerror = () => reject(t.error);
			});
			db.close();
		},
		{ key, field, value },
	);
}

/** Appends a comment to every file the local store holds for the plan (the plan changed in storage). */
function changeStoredText(page: Page): Promise<void> {
	return page.evaluate(async () => {
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const r = indexedDB.open('mainspring');
			r.onsuccess = () => resolve(r.result);
			r.onerror = () => reject(r.error);
		});
		await new Promise<void>((resolve, reject) => {
			const t = db.transaction('files', 'readwrite');
			const c = t.objectStore('files').openCursor();
			c.onsuccess = () => {
				const cur = c.result;
				if (!cur) return;
				cur.update(String(cur.value) + '\n# changed in storage\n');
				cur.continue();
			};
			t.oncomplete = () => resolve();
			t.onerror = () => reject(t.error);
		});
		db.close();
	});
}

async function ready(page: Page): Promise<void> {
	await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
		timeout: READY_TIMEOUT_MS,
	});
	await expect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
}

/** Opens a plan file as a stored plan (the real "Open files…" button), scheduled. */
async function openStored(page: Page, file: string): Promise<void> {
	await openWithHooks(page, SAMPLE);
	await openFilesVia(page, [file]);
	await expect(currentPlan(page)).toHaveText(path.basename(file, '.tjp'));
	await ready(page);
}

/** Reopens the last plan in Visual mode, with the Gantt showing. */
async function reopen(page: Page): Promise<void> {
	await page.goto('/app?mode=visual');
	await ready(page);
	await showGantt(page);
}

async function showGantt(page: Page): Promise<void> {
	const tab = page.getByRole('tab', { name: 'Gantt', exact: true });
	if (await tab.isVisible()) await tab.click();
	await expect(page.getByTestId('gantt')).toBeVisible();
	await expect(page.getByTestId('gantt-overlay')).toBeVisible();
	await expect(page.getByRole('treegrid').getByRole('row').first()).toBeAttached();
}

/** Shows the Text editor (the tab on a phone, the View switch on a desktop). */
async function showText(page: Page): Promise<void> {
	const tab = page.getByRole('tab', { name: 'Text', exact: true });
	if (await tab.isVisible()) await tab.click();
	else
		await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Text' }).click();
	await expect(editor(page)).toBeVisible();
}

/** The first edit: a comment line at the start of the open file. */
async function firstEdit(page: Page): Promise<void> {
	await showText(page);
	await editor(page).click();
	await page.keyboard.press(`${await modKey(page)}+Home`);
	await page.keyboard.insertText('# first edit\n');
	const state = strip(page).locator('.state');
	await expect(state)
		.toHaveAttribute('data-kind', 'scheduling', { timeout: 5_000 })
		.catch(() => undefined);
	await expect(state).not.toHaveAttribute('data-kind', 'scheduling', { timeout: READY_TIMEOUT_MS });
}

/** A time on the device's local (UTC) day of `from`, as late as 3 h, 1 h or 10 min after it allows. */
function sameDay(from: number): number {
	const day = (t: number): string => new Date(t).toISOString().slice(0, 10);
	const offsets = [3 * HOUR, HOUR, 10 * 60_000];
	return from + (offsets.find((o) => day(from + o) === day(from)) ?? 0);
}

// ---------------------------------------------------------------------------------------------

test.describe('A1: reopening an unchanged plan runs no schedule', () => {
	test('a stored plan: no schedule message, the Gantt shows, the first edit posts exactly one', async ({
		page,
	}) => {
		await countSchedules(page);
		await openStored(page, FIXED);
		expect(await schedules(page)).toBeGreaterThanOrEqual(1);
		await storedEntry(page);

		await reopen(page);
		// The engine is up (Ready) and still nothing was sent to it.
		expect(await schedules(page)).toBe(0);
		await expect(strip(page)).toContainText('Scheduled');

		await firstEdit(page);
		expect(await schedules(page)).toBe(1);
	});

	test('a sample opened twice: the second visit posts none, its first edit exactly one', async ({
		page,
	}) => {
		await countSchedules(page);
		await page.goto(`/app?sample=${SAMPLE}&mode=visual`);
		await ready(page);
		expect(await schedules(page)).toBeGreaterThanOrEqual(1);
		await written(page, `sample:${SAMPLE}`);

		await page.goto(`/app?sample=${SAMPLE}&mode=visual`);
		await ready(page);
		await showGantt(page);
		expect(await schedules(page)).toBe(0);

		await firstEdit(page);
		expect(await schedules(page)).toBe(1);
	});
});

test.describe('A2: what makes the reopen run once', () => {
	test('a stored file that changed', async ({ page }) => {
		await countSchedules(page);
		await openStored(page, FIXED);
		await storedEntry(page);
		await changeStoredText(page);

		await reopen(page);
		expect(await schedules(page)).toBe(1);
	});

	test('another build id in the entry', async ({ page }) => {
		await countSchedules(page);
		await openStored(page, FIXED);
		const entry = await storedEntry(page);
		await rewrite(page, entry.key, 'build', `${entry.value.build}-other`);

		await reopen(page);
		expect(await schedules(page)).toBe(1);
	});

	test('a day-bound plan on the next local day', async ({ page }) => {
		await countSchedules(page);
		await openStored(page, CLOCK);
		const entry = await storedEntry(page);
		expect(entry.value.clock).toBe(true);

		await page.clock.setFixedTime(entry.value.ranFrom + 30 * HOUR);
		await reopen(page);
		expect(await schedules(page)).toBe(1);
	});

	test('a day-bound plan with the clock set back', async ({ page }) => {
		await countSchedules(page);
		await openStored(page, CLOCK);
		const entry = await storedEntry(page);
		expect(entry.value.clock).toBe(true);

		await page.clock.setFixedTime(entry.value.ranFrom - 3 * HOUR);
		await reopen(page);
		expect(await schedules(page)).toBe(1);
	});
});

test.describe('A3: the clock rule', () => {
	test('a plan with a fixed now is reused on a later day', async ({ page }) => {
		await countSchedules(page);
		await openStored(page, FIXED);
		const entry = await storedEntry(page);
		expect(entry.value.clock).toBe(false);

		await page.clock.setFixedTime(entry.value.ranFrom + 40 * 24 * HOUR);
		await reopen(page);
		expect(await schedules(page)).toBe(0);
	});

	test('a day-bound plan is reused 3 h later on the same local day', async ({ page }) => {
		await countSchedules(page);
		await openStored(page, CLOCK);
		const entry = await storedEntry(page);
		expect(entry.value.clock).toBe(true);

		await page.clock.setFixedTime(sameDay(entry.value.ranFrom));
		await reopen(page);
		expect(await schedules(page)).toBe(0);
	});
});

test.describe('A8: deleting a plan removes its entry', () => {
	test('Save to… a folder removes the browser copy and its entry', async ({ page }) => {
		await withPicker(page);
		await page.goto('/dev/folder');
		test.skip(
			!(await hasFolderApi(page)),
			'This browser has no File System Access API, the one way the app removes a stored plan.',
		);
		await openStored(page, FIXED);
		const entry = await storedEntry(page);

		await seedFolder(page, 'dest', {});
		await pickNext(page, 'dest');
		await pressFileButton(page, 'save-to');
		await expect(currentPlan(page)).toHaveText('dest');
		await expect
			.poll(async () => (await entries(page)).some((e) => e.key === entry.key), {
				timeout: 30_000,
				message: 'the removed plan’s entry is gone',
			})
			.toBe(false);
	});
});

test.describe('A9: the engine details', () => {
	const detailsButton = (page: Page, info: TestInfo) =>
		isTouch(info) ? page.getByTestId('status-button') : page.getByTestId('engine-info');

	async function details(page: Page, info: TestInfo) {
		await detailsButton(page, info).click();
		const d = page.getByTestId('engine-info-details');
		await expect(d).toBeVisible();
		return d;
	}

	test('a cached result says so and lists no timings; they return after the first edit', async ({
		page,
	}, info) => {
		await countSchedules(page);
		await openStored(page, FIXED);
		await storedEntry(page);
		await reopen(page);
		expect(await schedules(page)).toBe(0);

		let d = await details(page, info);
		// The reuse line stands in place of the timings, under the same heading (ADR-0015 #10).
		await expect(d.getByTestId('engine-reused')).toHaveText(REUSED);
		await expect(d.getByText('Scheduler total')).toHaveCount(0);
		const axe = await new AxeBuilder({ page })
			.include('[data-testid="engine-info-details"]')
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		expect(axe.violations).toEqual([]);
		await page.keyboard.press('Escape');
		await expect(d).toBeHidden();

		await firstEdit(page);
		d = await details(page, info);
		await expect(d.getByRole('heading', { name: 'Last run', exact: true })).toBeVisible();
		await expect(d.getByText('Scheduler total')).toBeVisible();
		await expect(d).not.toContainText(REUSED);
	});
});
