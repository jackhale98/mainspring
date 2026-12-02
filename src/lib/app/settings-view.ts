// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the Settings sheet and the install hint decide from the PWA's state (phase-4.md 9.1, 9.2,
 * 9.4, 18.21; T17): pure, so that it is tested without a page. Lazy, with the sheet.
 *
 * - **Install** (`installMode`): "Install app" where Chromium kept its prompt; the Add to Home
 *   Screen steps on an iPhone or iPad that is not running as the installed app (iOS has no prompt);
 *   nothing where the app is installed already or the browser offers neither.
 * - **Offline** (`offlineState`): only where a service worker can run (`supported`).
 * - **Storage** (`persistLine`, `usageLine`): the persistence result and usage over quota.
 * - **The hint** (`hintDue`): one dismissable line, after a plan has been kept on an earlier
 *   visit, never on a first one (18.21; the same rule as the persistence request, pwa.svelte.ts).
 */
import type { PrefStorage } from '../state/storage';
import { readPref, writePref } from '../state/storage';
import { INSTALL_HINT_KEY } from './pwa.svelte';

export type InstallMode = 'button' | 'ios' | 'none';

/** What `installMode` reads of `app.pwa`. */
export interface InstallFacts {
	readonly installed: boolean;
	readonly installable: boolean;
}

/**
 * Which way to install, if any. `apple` is an iPhone or iPad (state/plan-chooser.ts `pageEnv`),
 * where "Install app" does not exist and the steps are shown instead.
 */
export function installMode(p: InstallFacts, apple: boolean): InstallMode {
	if (p.installed) return 'none';
	if (p.installable) return 'button';
	return apple ? 'ios' : 'none';
}

export type OfflineState = 'ready' | 'preparing' | 'failed';

/** What `offlineState` reads of `app.pwa`. */
export interface OfflineFacts {
	readonly supported: boolean;
	readonly offlineReady: boolean;
	readonly offlineFailed: boolean;
}

/** The offline line, or null where no service worker can run (nothing to say, 9.1). */
export function offlineState(p: OfflineFacts): OfflineState | null {
	if (!p.supported) return null;
	return p.offlineReady ? 'ready' : p.offlineFailed ? 'failed' : 'preparing';
}

const UNITS = ['bytes', 'KB', 'MB', 'GB', 'TB'] as const;

/** 1,234,567 as "1.2 MB" (powers of 1000, as a browser's storage panel counts); `locale` for the digits. */
export function formatBytes(n: number, locale?: string): string {
	if (!Number.isFinite(n) || n < 0) return '';
	let i = 0;
	let v = n;
	while (v >= 1000 && i < UNITS.length - 1) {
		v /= 1000;
		i++;
	}
	const digits = i === 0 || v >= 100 ? 0 : 1;
	const num = new Intl.NumberFormat(locale, {
		maximumFractionDigits: digits,
		minimumFractionDigits: 0,
	}).format(i === 0 ? Math.round(v) : v);
	return `${num} ${UNITS[i]}`;
}

/** The share of the quota in use, 0 to 1; 0 when the quota is not known. */
export function usedShare(e: { readonly usage: number; readonly quota: number }): number {
	return e.quota > 0 ? Math.min(1, Math.max(0, e.usage / e.quota)) : 0;
}

/** `PwaState.persisted` as a key for the words. */
export function persistKey(persisted: boolean | null): 'yes' | 'no' | 'unknown' {
	return persisted === true ? 'yes' : persisted === false ? 'no' : 'unknown';
}

/** The preference that remembers the hint was dismissed (or acted on). */
export { INSTALL_HINT_KEY };

export function hintDismissed(prefs: PrefStorage | null): boolean {
	return readPref(prefs, INSTALL_HINT_KEY) === 'done';
}

/** Never shown again, on this device. */
export function dismissHint(prefs: PrefStorage | null): void {
	writePref(prefs, INSTALL_HINT_KEY, 'done');
}

/** What `hintDue` reads. */
export interface HintFacts extends InstallFacts {
	/** Plans were kept here before this page started (`AppPwa.returning`): not a first visit. */
	readonly returning: boolean;
	/** The open plan is kept (saved) here. */
	readonly kept: boolean;
	readonly dismissed: boolean;
}

/** Whether the one install hint shows now, and for which way to install. */
export function hintDue(f: HintFacts, apple: boolean): InstallMode {
	if (!f.returning || !f.kept || f.dismissed) return 'none';
	return installMode(f, apple);
}
