// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// The one install hint (SettingsInstallHint.svelte, phase-4.md 9.2, 18.21; T17): only on a visit after a
// plan was kept, only where something can be installed, "Install app" calls the prompt inside the click,
// and any of its buttons ends it for good.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INSTALL_HINT_KEY } from '../../lib/app/settings-view';
import type { AppState } from '../../lib/state/app.svelte';
import { installHintStrings as H } from '../../lib/strings-install-hint';
import SettingsInstallHint from './SettingsInstallHint.svelte';

const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => {
	for (const m of mounted.splice(0)) void unmount(m);
	document.body.innerHTML = '';
	vi.unstubAllGlobals();
});

interface Over {
	returning?: boolean;
	kept?: boolean;
	installable?: boolean;
	installed?: boolean;
	platform?: string;
	dismissed?: boolean;
}

function setup(o: Over = {}) {
	const map = new Map<string, string>(o.dismissed ? [[INSTALL_HINT_KEY, 'done']] : []);
	const install = vi.fn(async () => 'accepted' as const);
	const app = $state({
		openSettings: vi.fn(),
		keeping: { keep: { kind: o.kept === false ? 'sample' : 'stored', at: 1 } },
		pwa: {
			returning: o.returning ?? true,
			installable: o.installable ?? true,
			installed: o.installed ?? false,
			install,
			prefs: {
				getItem: (k: string) => map.get(k) ?? null,
				setItem: (k: string, v: string) => void map.set(k, v),
			},
		},
	});
	vi.stubGlobal('navigator', { platform: o.platform ?? 'Linux x86_64', maxTouchPoints: 0 });
	const target = document.createElement('div');
	document.body.append(target);
	mounted.push(mount(SettingsInstallHint, { target, props: { app: app as unknown as AppState } }));
	flushSync();
	const q = (id: string) => target.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
	return { app, map, install, q, hint: () => q('install-hint') };
}

describe('when the hint shows', () => {
	it('shows with Install app on a visit after a plan was kept, where the browser kept its prompt', () => {
		const s = setup();
		expect(s.hint()?.dataset['mode']).toBe('button');
		expect(s.hint()?.textContent).toContain(H.text.button);
		expect(s.q('install-hint-install')?.textContent?.trim()).toBe(H.button);
	});

	it('never shows on a first visit, even with the prompt kept and a plan saved', () => {
		expect(setup({ returning: false }).hint()).toBeNull();
	});

	it('waits for a plan that is kept', () => {
		expect(setup({ kept: false }).hint()).toBeNull();
	});

	it('shows nothing where the browser offers no way, or once installed', () => {
		expect(setup({ installable: false }).hint()).toBeNull();
		for (const m of mounted.splice(0)) void unmount(m);
		expect(setup({ installed: true }).hint()).toBeNull();
	});

	it('stays away for good once dismissed', () => {
		expect(setup({ dismissed: true }).hint()).toBeNull();
	});

	it('shows the Home Screen sentence and "Show the steps" on an iPhone', () => {
		const s = setup({ installable: false, platform: 'iPhone' });
		expect(s.hint()?.dataset['mode']).toBe('ios');
		expect(s.hint()?.textContent).toContain(H.text.ios);
		expect(s.q('install-hint-install')).toBeNull();
		s.q('install-hint-steps')?.click();
		flushSync();
		expect(s.app.openSettings).toHaveBeenCalledWith('set-install');
		expect(s.hint()).toBeNull();
		expect(s.map.get(INSTALL_HINT_KEY)).toBe('done');
	});

	it('appears when the browser keeps its prompt after the page has loaded', () => {
		const s = setup({ installable: false });
		expect(s.hint()).toBeNull();
		s.app.pwa.installable = true;
		flushSync();
		expect(s.hint()).not.toBeNull();
	});
});

describe('its buttons', () => {
	it('Install app calls the prompt inside the click, and ends the hint', () => {
		const s = setup();
		s.q('install-hint-install')?.click();
		expect(s.install).toHaveBeenCalledTimes(1);
		flushSync();
		expect(s.hint()).toBeNull();
		expect(s.map.get(INSTALL_HINT_KEY)).toBe('done');
	});

	it('Not now ends it for good, and the focus goes to the page, not to nothing', () => {
		const main = document.createElement('main');
		main.id = 'main';
		main.tabIndex = -1;
		document.body.append(main);
		const s = setup();
		const dismiss = s.q('install-hint-dismiss');
		dismiss?.focus();
		dismiss?.click();
		flushSync();
		expect(s.hint()).toBeNull();
		expect(s.map.get(INSTALL_HINT_KEY)).toBe('done');
		expect(document.activeElement).toBe(main);
	});
});
