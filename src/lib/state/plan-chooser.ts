// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the plan chooser (components/app/PlanChooser.svelte, T15) and the Sync panel offer for files,
 * and how each button reaches its picker (phase-4.md 4, 7.2, 11.1, 25).
 *
 * - **Capabilities, not browsers** (13.4). Folders in place need `showDirectoryPicker` (Chromium).
 *   "Import folder…" needs a directory input (`webkitdirectory`) and a device that can use it:
 *   Safari on an iPhone or iPad has the attribute and no folder to pick, so touch-first Apple
 *   devices are told apart (`appleTouch`; a platform check only because the property lies).
 *   "Open files…" and "Export plan files" are in every browser. "Open from GitHub…" and "Save to
 *   GitHub…" (T15) need no capability: they open the GitHub sheet (`AppState.githubAsk`, a state change
 *   in the tap; the sheet's chunk loads after it), and say there when the device is offline.
 * - **Pickers open in the tap.** A picker needs a user gesture, and iOS Safari counts one only while
 *   the tap's own task is running. `runFileAction` therefore calls the picker or clicks the hidden
 *   `<input type=file>` synchronously, with nothing awaited before it, and never from a `<select>`
 *   change. `AppState.warmFiles` has loaded the chunk behind `openFolder` and the other calls by
 *   then, so they too reach the picker without an `await` (`AppState.#files`).
 */
import type { Location } from '../storage/types';
import type { AppState } from './app.svelte';

/** The buttons that open, save and export files. */
export type FileAction =
	| 'open-folder'
	| 'open-files'
	| 'import-folder'
	| 'import-project'
	| 'open-github'
	| 'save-to'
	| 'save-to-github'
	| 'export';

export interface Capabilities {
	/** `showDirectoryPicker`: open a folder and save into it in place. */
	readonly folder: boolean;
	/** A directory input that works: import a whole folder as a copy. */
	readonly importFolder: boolean;
}

/** What `capabilities` reads, so that a test gives its own. */
export interface CapabilityEnv {
	readonly showDirectoryPicker?: unknown;
	/** Whether `<input>` has `webkitdirectory`. */
	readonly directoryInput: boolean;
	/** An iPhone or iPad (a touch-first Apple device), where the directory input does nothing. */
	readonly appleTouch: boolean;
}

/** The page's own environment. */
export function pageEnv(w: Window & typeof globalThis = window): CapabilityEnv {
	const nav = w.navigator;
	const apple =
		/iPhone|iPad|iPod/.test(nav.platform) ||
		(nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
	return {
		showDirectoryPicker: (w as { showDirectoryPicker?: unknown }).showDirectoryPicker,
		directoryInput: 'webkitdirectory' in w.document.createElement('input'),
		appleTouch: apple,
	};
}

export function capabilities(env: CapabilityEnv = pageEnv()): Capabilities {
	return {
		folder: typeof env.showDirectoryPicker === 'function',
		importFolder: env.directoryInput && !env.appleTouch,
	};
}

/**
 * Whether "Save to folder…" makes sense: where folders exist, for a plan that lives only in this
 * browser (a sample's copy too), in a tab that holds it. A plan already in a folder or on GitHub,
 * or open read-only, is not saved to a new place (`saveTo` refuses it). The Sync panel and the
 * chooser share this rule.
 */
export function canSaveTo(
	location: Location,
	readOnly: boolean,
	caps: Pick<Capabilities, 'folder'>,
): boolean {
	return caps.folder && location.kind === 'browser' && !readOnly;
}

/**
 * Whether "Save to GitHub…" makes sense: for a plan that lives only in this browser (a sample's copy
 * too), in a tab that holds it. GitHub needs no capability of the browser, only a connection (T15).
 */
export function canSaveToGitHub(location: Location, readOnly: boolean): boolean {
	return location.kind === 'browser' && !readOnly;
}

/** What the open plan decides about the file buttons. */
export interface PlanState {
	readonly location: Location;
	readonly readOnly: boolean;
}

/** The file buttons in the order the chooser lists them, those this browser can do for this plan. */
export function fileActions(caps: Capabilities, plan: PlanState): readonly FileAction[] {
	const out: FileAction[] = [];
	if (caps.folder) out.push('open-folder');
	out.push('open-files');
	if (caps.importFolder) out.push('import-folder');
	out.push('import-project');
	out.push('open-github');
	if (canSaveTo(plan.location, plan.readOnly, caps)) out.push('save-to');
	if (canSaveToGitHub(plan.location, plan.readOnly)) out.push('save-to-github');
	out.push('export');
	return out;
}

/** The hidden inputs the chooser keeps for "Open files…", "Import folder…" and "Import from Microsoft Project…". */
export interface Pickers {
	readonly files: Pick<HTMLInputElement, 'click'>;
	readonly folder: Pick<HTMLInputElement, 'click'>;
	readonly project: Pick<HTMLInputElement, 'click'>;
}

/** A Microsoft Project file by its name: its XML, or one that the import says how to save as XML. */
export const isProjectFile = (name: string): boolean => /\.(xml|mpp|mpt)$/i.test(name);

export type FilesApp = Pick<AppState, 'openFolder' | 'saveToFolder' | 'exportPlan' | 'githubAsk'>;

/**
 * Does `action`, starting its picker now: call it from the button's click handler and nothing else
 * first. Open folder, Save to… and Export go through the app (their pickers are called in the same
 * turn once the chunk is warm); the input pickers are clicked here.
 */
export function runFileAction(app: FilesApp, action: FileAction, pickers: Pickers): void {
	switch (action) {
		case 'open-folder':
			void app.openFolder();
			return;
		case 'open-files':
			pickers.files.click();
			return;
		case 'import-folder':
			pickers.folder.click();
			return;
		case 'import-project':
			pickers.project.click();
			return;
		case 'open-github':
			app.githubAsk = { mode: 'open' };
			return;
		case 'save-to':
			void app.saveToFolder();
			return;
		case 'save-to-github':
			app.githubAsk = { mode: 'save' };
			return;
		case 'export':
			void app.exportPlan();
			return;
	}
}
