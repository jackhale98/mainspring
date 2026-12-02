// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import {
	INSTALL_HINT_KEY,
	dismissHint,
	formatBytes,
	hintDismissed,
	hintDue,
	installMode,
	offlineState,
	persistKey,
	usedShare,
} from './settings-view';

describe('installMode (9.2)', () => {
	it('is the button where the browser kept its prompt', () => {
		expect(installMode({ installed: false, installable: true }, false)).toBe('button');
	});
	it('is the steps on an iPhone or iPad that is not the installed app', () => {
		expect(installMode({ installed: false, installable: false }, true)).toBe('ios');
	});
	it('is nothing once installed, whatever else is true', () => {
		expect(installMode({ installed: true, installable: true }, true)).toBe('none');
		expect(installMode({ installed: true, installable: false }, true)).toBe('none');
	});
	it('is nothing where the browser offers no way (Firefox, Safari on a Mac)', () => {
		expect(installMode({ installed: false, installable: false }, false)).toBe('none');
	});
	it('prefers the prompt to the steps when both could apply', () => {
		expect(installMode({ installed: false, installable: true }, true)).toBe('button');
	});
});

describe('offlineState (9.1)', () => {
	it('says nothing where no service worker can run', () => {
		expect(offlineState({ supported: false, offlineReady: true, offlineFailed: false })).toBeNull();
	});
	it('is ready, failed or preparing, in that order of precedence', () => {
		expect(offlineState({ supported: true, offlineReady: true, offlineFailed: true })).toBe(
			'ready',
		);
		expect(offlineState({ supported: true, offlineReady: false, offlineFailed: true })).toBe(
			'failed',
		);
		expect(offlineState({ supported: true, offlineReady: false, offlineFailed: false })).toBe(
			'preparing',
		);
	});
});

describe('formatBytes and usedShare (9.4)', () => {
	it('counts in powers of 1000, with one digit under 100', () => {
		expect(formatBytes(0, 'en')).toBe('0 bytes');
		expect(formatBytes(999, 'en')).toBe('999 bytes');
		expect(formatBytes(1_500, 'en')).toBe('1.5 KB');
		expect(formatBytes(38_700_000, 'en')).toBe('38.7 MB');
		expect(formatBytes(238_700_000, 'en')).toBe('239 MB');
		expect(formatBytes(4_200_000_000, 'en')).toBe('4.2 GB');
	});
	it('keeps the unit of the largest size', () => {
		expect(formatBytes(5e15, 'en')).toBe('5,000 TB');
	});
	it('gives nothing for a size that is not one', () => {
		expect(formatBytes(-1)).toBe('');
		expect(formatBytes(Number.NaN)).toBe('');
	});
	it('uses the share of the quota, kept between 0 and 1', () => {
		expect(usedShare({ usage: 25, quota: 100 })).toBe(0.25);
		expect(usedShare({ usage: 200, quota: 100 })).toBe(1);
		expect(usedShare({ usage: 5, quota: 0 })).toBe(0);
	});
});

describe('persistKey', () => {
	it('maps the browser answer', () => {
		expect(persistKey(true)).toBe('yes');
		expect(persistKey(false)).toBe('no');
		expect(persistKey(null)).toBe('unknown');
	});
});

describe('the install hint (18.21)', () => {
	const base = {
		installed: false,
		installable: true,
		returning: true,
		kept: true,
		dismissed: false,
	};
	it('shows after a plan was kept on an earlier visit', () => {
		expect(hintDue(base, false)).toBe('button');
		expect(hintDue({ ...base, installable: false }, true)).toBe('ios');
	});
	it('never shows on a first visit, even after a save', () => {
		expect(hintDue({ ...base, returning: false }, false)).toBe('none');
		expect(hintDue({ ...base, returning: false, installable: false }, true)).toBe('none');
	});
	it('waits for a plan that is kept', () => {
		expect(hintDue({ ...base, kept: false }, false)).toBe('none');
	});
	it('is one hint: dismissed, it stays away', () => {
		expect(hintDue({ ...base, dismissed: true }, false)).toBe('none');
	});
	it('is not shown where nothing can be installed, or once installed', () => {
		expect(hintDue({ ...base, installable: false }, false)).toBe('none');
		expect(hintDue({ ...base, installed: true }, false)).toBe('none');
	});
	it('remembers a dismissal in the preferences, and survives a blocked one', () => {
		const map = new Map<string, string>();
		const p = {
			getItem: (k: string) => map.get(k) ?? null,
			setItem: (k: string, v: string) => void map.set(k, v),
		};
		expect(hintDismissed(p)).toBe(false);
		dismissHint(p);
		expect(map.get(INSTALL_HINT_KEY)).toBe('done');
		expect(hintDismissed(p)).toBe(true);
		expect(hintDismissed(null)).toBe(false);
		expect(() => dismissHint(null)).not.toThrow();
	});
});
