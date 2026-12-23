// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The settings that belong to this browser and not to the plan (T17; ADR-0025 #5), as one object for
 * the two places that draw them: Settings on a desktop and a tablet, and a phone's sheet. It says which
 * parts exist here, in the order a person needs them, and each one's value in a few words:
 *
 * - **Offline**, only where a service worker can run: ready, getting ready or not yet (`app.pwa`).
 * - **Text editor**: the text size (T29), with a line of the plan's text at that size.
 * - **Storage**: whether the browser keeps it, usage over quota, and a line on what is kept where.
 * - **Install**: "Install app" (Chromium) or the Add to Home Screen steps (iOS); nothing once installed.
 * - **Updates**: the version, "Check for updates" and Reload (which stores what autosave holds first).
 * - **Folder plans**, only where folders exist: "Save to the folder automatically", off by default.
 * - **GitHub**: the accounts signed in on this device (T15's `SignInState`), each with Sign out.
 */
import { formatBytes, installMode, offlineState, persistKey } from '../../lib/app/settings-view';
import type { AppState } from '../../lib/state/app.svelte';
import { editorSizes } from '../../lib/state/editor-size';
import { SignInState } from '../../lib/state/github-signin.svelte';
import { capabilities, pageEnv } from '../../lib/state/plan-chooser';
import { SettingsState } from '../../lib/state/settings.svelte';
import type { AppUpdates } from '../../lib/state/updates.svelte';
import { strings } from '../../lib/strings';
import { settingsStrings as S } from '../../lib/strings-settings';

export type BrowserPartId =
	'offline' | 'editor' | 'storage' | 'install' | 'updates' | 'folder' | 'github';

export class BrowserSettings {
	readonly #app: AppState;
	readonly updates: AppUpdates | undefined;
	readonly state: SettingsState;
	readonly sign: SignInState;
	readonly sizes = editorSizes(matchMedia('(pointer: coarse)').matches);
	readonly #folders = capabilities().folder;
	readonly #apple = pageEnv().appleTouch;

	constructor(app: AppState, updates?: AppUpdates) {
		this.#app = app;
		this.updates = updates;
		this.state = new SettingsState({
			pwa: app.pwa,
			sync: () => app.sync,
			editor: () => app.editor,
		});
		this.sign = new SignInState({
			client: () => import('../../lib/storage/github/github-shared').then((m) => m.githubClient()),
			// Signing in is the GitHub sheet's: this list only reads and signs out.
			signedIn: () => undefined,
		});
	}

	get offline() {
		return offlineState(this.#app.pwa);
	}
	get mode() {
		return installMode(this.#app.pwa, this.#apple);
	}
	get persist() {
		return persistKey(this.state.persisted);
	}
	get updateText(): string {
		const u = this.updates;
		if (u === undefined) return '';
		if (u.checking) return strings.update.checking;
		return u.status === 'available'
			? strings.update.available
			: u.status === 'current'
				? strings.update.current
				: '';
	}
	get parts(): BrowserPartId[] {
		const all: Array<[BrowserPartId, boolean]> = [
			['offline', Boolean(this.offline)],
			['editor', true],
			['storage', true],
			['install', this.mode !== 'none' || this.state.installNote !== ''],
			['updates', this.updates !== undefined],
			['folder', this.#folders],
			['github', true],
		];
		return all.filter(([, on]) => on).map(([id]) => id);
	}

	/** A part's value in a few words, for its row; empty where there is nothing to say yet. */
	value(part: BrowserPartId): string {
		switch (part) {
			case 'offline':
				return this.offline ? S.short.offline[this.offline] : '';
			case 'editor':
				return S.editor.sizes[this.state.editorSize];
			case 'storage':
				return this.state.usage ? S.short.used(formatBytes(this.state.usage.usage)) : '';
			case 'install':
				return '';
			case 'updates':
				return this.updateText;
			case 'folder':
				return this.state.autoSave ? S.short.auto : S.short.byHand;
			case 'github':
				if (!this.sign.loaded) return '';
				return this.sign.accounts.map((a) => a.login).join(', ') || S.short.noAccount;
		}
	}

	/** It opened: the numbers as the browser says them now, and the accounts as the device holds them. */
	load(): void {
		void this.state.load();
		void this.sign.load();
	}
	/** Reload: what autosave holds is stored first, then it asks only if changes would be lost (ADR-0012). */
	reload(): void {
		void this.#app.flush().then(() => this.updates?.reloadAsking(this.#app.reloadQuestion));
	}
	dispose(): void {
		this.sign.dispose();
	}
}
