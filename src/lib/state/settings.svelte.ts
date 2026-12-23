// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the Settings sheet holds and does (phase-4.md 9.2, 9.4, 11.1, 18.6, 18.21; T17), as runes so
 * that the component (components/storage/SettingsSheet.svelte) only draws it and this is tested
 * without a page. Part of the sheet's lazy chunk. The sections' facts are `app.pwa`'s (T11) and the
 * accounts are T15's `SignInState`, which the sheet makes; this is the rest:
 *
 * - **Storage.** `usage` is `navigator.storage.estimate()` read each time the sheet opens (`load`): `undefined`
 *   while it is read, null where the browser cannot say. `persisted` is read again from the browser
 *   then too, since the page's own read comes late (after the first schedule).
 * - **Install.** `install()` calls the browser's prompt in the same task as the tap: nothing is
 *   awaited before it (the prompt needs the gesture). The prompt is spent by it, so a dismissal is
 *   said (`installNote`) and nothing else is offered until the browser gives a new one.
 * - **Text editor.** `editorSize` is the editor's text size (editor-size.ts); a change shows at once.
 * - **Folder plans.** `autoSave` is the "Save to the folder automatically" preference (18.6): off
 *   until it is turned on; turning it on or off acts on the open plan at once (`setAutoSave`).
 */
import type { AppPwa } from '../app/pwa.svelte';
import { dismissHint } from '../app/settings-view';
import type { SyncController } from '../sync/types';
import { applyEditorSize, readEditorSize, writeEditorSize, type EditorSize } from './editor-size';
import { readFolderAutoSave, writeFolderAutoSave } from './folder-autosave';

/** What the state reads of the app. */
export interface SettingsHost {
	readonly pwa: Pick<AppPwa, 'install' | 'prefs' | 'persisted'>;
	/** Bytes used and available; default `navigator.storage.estimate()`. */
	readonly estimate?: () => Promise<{ usage: number; quota: number } | null>;
	/** The open plan's controller, when it has one. */
	readonly sync: () =>
		(Pick<SyncController, 'setAutoSave'> & Partial<Pick<SyncController, 'location'>>) | null;
	/** The open editor, when there is one. */
	readonly editor?: () => { requestMeasure(): void } | null;
	/** The browser's persistence answer; default `navigator.storage.persisted()`. */
	readonly persisted?: () => Promise<boolean | null>;
}

export type InstallNote = '' | 'dismissed' | 'unavailable';

async function browserPersisted(): Promise<boolean | null> {
	try {
		return (await globalThis.navigator.storage.persisted()) ?? null;
	} catch {
		return null;
	}
}

async function browserEstimate(): Promise<{ usage: number; quota: number } | null> {
	try {
		const e = await globalThis.navigator.storage.estimate();
		return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
	} catch {
		return null;
	}
}

export class SettingsState {
	/** Bytes used and available; undefined while read, null where the browser cannot say. */
	usage = $state.raw<{ readonly usage: number; readonly quota: number } | null | undefined>(
		undefined,
	);
	persisted = $state<boolean | null>(null);
	/** What came of the last "Install app" (the prompt is spent either way). */
	installNote = $state<InstallNote>('');
	installing = $state(false);
	autoSave = $state(false);
	editorSize = $state<EditorSize>('standard');
	readonly #host: SettingsHost;
	#serial = 0;

	constructor(host: SettingsHost) {
		this.#host = host;
		this.persisted = host.pwa.persisted;
		this.autoSave = readFolderAutoSave(host.pwa.prefs);
		this.editorSize = readEditorSize(host.pwa.prefs);
	}

	/** Keeps the editor's text size and shows it; an open editor measures itself again. */
	setEditorSize(size: EditorSize): void {
		this.editorSize = size;
		writeEditorSize(this.#host.pwa.prefs, size);
		applyEditorSize(size);
		this.#host.editor?.()?.requestMeasure();
	}

	/** The sheet opened: usage, quota and the persistence answer, as they are now. */
	async load(): Promise<void> {
		const serial = ++this.#serial;
		this.installNote = '';
		this.autoSave = readFolderAutoSave(this.#host.pwa.prefs);
		this.persisted = this.#host.pwa.persisted;
		const [usage, persisted] = await Promise.all([
			(this.#host.estimate ?? browserEstimate)(),
			(this.#host.persisted ?? browserPersisted)(),
		]);
		if (serial !== this.#serial) return;
		this.usage = usage;
		if (persisted !== null) this.persisted = persisted;
	}

	/** Shows the browser's install prompt; call it from the tap, with nothing awaited before it. */
	install(): Promise<void> {
		if (this.installing) return Promise.resolve();
		this.installing = true;
		this.installNote = '';
		let asked: ReturnType<SettingsHost['pwa']['install']>;
		try {
			asked = this.#host.pwa.install();
		} catch {
			asked = Promise.resolve('unavailable');
		}
		return asked
			.then(
				(outcome) => {
					// Asked once is enough: the hint stays away from now on.
					if (outcome !== 'unavailable') dismissHint(this.#host.pwa.prefs);
					this.installNote = outcome === 'accepted' ? '' : outcome;
				},
				() => {
					this.installNote = 'unavailable';
				},
			)
			.finally(() => {
				this.installing = false;
			});
	}

	/** "Save to the folder automatically": kept as the preference, and applied to the open plan now. */
	setAutoSave(on: boolean): void {
		this.autoSave = on;
		writeFolderAutoSave(this.#host.pwa.prefs, on);
		const sync = this.#host.sync();
		// A plan in OneDrive or Dropbox has a switch of its own.
		if ((sync?.location?.kind ?? 'folder') === 'folder') sync?.setAutoSave?.(on);
	}
}
