// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the Settings specs share (phase-4.md 9.2, 11.1, 18.21; T17): opening Settings the two ways a
 * person can (the Sync panel's Settings… and the app's details), a stand-in for Chromium's install
 * prompt, and axe over the sheet and the hint.
 *
 * - **The install prompt** cannot be driven headless: the browser decides when `beforeinstallprompt`
 *   comes and `prompt()` opens its own window. `stubInstallPrompt` (an init script, before `goto`) gives
 *   the page `__offerInstall()`, which dispatches an event of that name with a `prompt()` that counts its
 *   calls and notes whether it ran inside a click's own task (a capture listener marks the click and a
 *   task after it clears the mark, so a prompt shown after an `await` that took a task is seen). It also
 *   notes the browser's transient activation where it has it.
 */
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures';
import { modKey } from './keys';
import { control, openPanel, panel } from './sync-rig';
import { editor } from './text-mode';
import { strings } from '../../../src/lib/strings';

const S = strings.panels;

/** A phone's sheet, or Settings beside the view (ADR-0025 #5), whose rows are its sections. */
export const settings = (page: Page): Locator =>
	page.locator('[data-testid="settings-sheet"][open], [data-testid="settings-panel"]');
export const section = (page: Page, id: string): Locator =>
	settings(page).locator(`[data-testid="settings-section-${id}"], [data-detail="${id}"]`);
/** Opens every row of the side panel; a phone's sheet has none to open. */
export async function openRows(page: Page): Promise<void> {
	const closed = settings(page).locator('details[data-detail]:not([open])');
	while ((await closed.count()) > 0) {
		const n = await closed.count();
		await closed.first().locator('> summary').click();
		await expect(closed).toHaveCount(n - 1);
	}
}
export const hint = (page: Page): Locator => page.getByTestId('install-hint');

/** What the stand-in prompt saw (`window.__install`). */
export interface InstallLog {
	prompts: number;
	/** For each call: whether it ran in the task of a click. */
	inClick: boolean[];
	/** For each call: `navigator.userActivation.isActive`, or null where the browser has none. */
	active: Array<boolean | null>;
}

/** Before `goto`: `__offerInstall(outcome?)` gives the page a kept install prompt, as Chromium would. */
export async function stubInstallPrompt(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const w = window as unknown as Record<string, unknown>;
		const log = { prompts: 0, inClick: [] as boolean[], active: [] as Array<boolean | null> };
		w['__install'] = log;
		let clicking = false;
		window.addEventListener(
			'click',
			() => {
				clicking = true;
				// A task after this one (a message), not a microtask: a prompt shown after an await that took a task is seen.
				const c = new MessageChannel();
				c.port1.onmessage = () => (clicking = false);
				c.port2.postMessage(0);
			},
			true,
		);
		w['__offerInstall'] = (outcome: 'accepted' | 'dismissed' = 'accepted') => {
			const e = new Event('beforeinstallprompt', { cancelable: true });
			Object.assign(e, {
				prompt: async () => {
					log.prompts++;
					log.inClick.push(clicking);
					const ua = (navigator as { userActivation?: { isActive: boolean } }).userActivation;
					log.active.push(ua ? ua.isActive : null);
				},
				userChoice: Promise.resolve({ outcome }),
			});
			window.dispatchEvent(e);
		};
	});
}

/** Gives the page its install prompt now (after load). */
export function offerInstall(page: Page, outcome: 'accepted' | 'dismissed' = 'accepted') {
	return page.evaluate(
		(o) => (window as unknown as { __offerInstall: (o: string) => void }).__offerInstall(o),
		outcome,
	);
}

export const installLog = (page: Page): Promise<InstallLog> =>
	page.evaluate(() => (window as unknown as { __install: InstallLog }).__install);

/** The Sync panel's Settings… (the way 11.1 names). */
export async function openSettingsFromPanel(page: Page): Promise<void> {
	await openPanel(page);
	await panel(page).getByTestId('sync-settings').click();
	// Three lazy chunks in a row the first time (the notice chunk, the host, the sheet).
	await expect(settings(page)).toBeVisible({ timeout: 20_000 });
	await expect(panel(page)).toBeHidden();
	await openRows(page);
}

/** The app's details (the status button's card) and its Settings… */
export async function openSettingsFromDetails(page: Page): Promise<void> {
	await page.getByTestId('status-button').click();
	const details = page.getByTestId('engine-info-details');
	await expect(details).toBeVisible();
	await details.getByTestId('app-settings').click();
	await expect(settings(page)).toBeVisible({ timeout: 20_000 });
	await expect(details).toBeHidden();
	await openRows(page);
}

export async function closeSettings(page: Page): Promise<void> {
	const x = page.getByRole('button', { name: S.settingsClose, exact: true });
	if (await x.isVisible()) await x.click();
	else await page.keyboard.press('Escape');
	await expect(settings(page)).toBeHidden();
}

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** axe finds nothing in what is open: the sheet, and the hint if it is there. */
export async function axeClean(page: Page, what: string): Promise<void> {
	let b = new AxeBuilder({ page }).withTags(TAGS);
	if (await settings(page).isVisible())
		b = b.include('[data-testid="settings-sheet"][open], [data-testid="settings-panel"]');
	else if (await hint(page).isVisible()) b = b.include('[data-testid="install-hint"]');
	const r = await b.analyze();
	expect(
		r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
		what,
	).toEqual([]);
}

/** Changes the open plan's text, so that a copy of the sample is kept in this browser (18.7), and waits for it. */
export async function keepPlan(page: Page): Promise<void> {
	await editor(page).click();
	await page.keyboard.press(`${await modKey(page)}+Home`);
	await page.keyboard.insertText('# kept\n');
	await expect(control(page)).toHaveAttribute('data-kind', 'browser-only', { timeout: 10_000 });
}

/** A frame or two of the page, so that something that should not appear has had its chance. */
export function frames(page: Page, n = 3): Promise<void> {
	return page.evaluate(
		(count) =>
			new Promise<void>((resolve) => {
				const step = (left: number): void =>
					left === 0 ? resolve() : void requestAnimationFrame(() => step(left - 1));
				step(count);
			}),
		n,
	);
}
