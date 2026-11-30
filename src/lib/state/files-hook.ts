// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * A hook for end-to-end tests (T5, narrowed by T15): `/app?hooks=files` installs
 * `window.__mainspringFiles`, which calls the app's own open-folder, Save to… and export methods
 * (state/app-storage.ts) and reads where the plan lives. The chooser and the Sync panel have the
 * real controls for them (components/app/PlanChooser.svelte), and the specs press those wherever the
 * action is something a person does (the hidden file inputs are the chooser's own). The hook stays
 * for seeding a state, such as opening a folder the picker's stand-in gives, without a tap. It does
 * nothing a person could not do with the controls. Without the parameter nothing is installed, and
 * this module is never fetched.
 */
import type { SyncOutcome } from '../sync/types';
import type { Location } from '../storage/types';
import type { AppState } from './app.svelte';

export const FILES_HOOK_KEY = '__mainspringFiles';

export interface FilesHook {
	openFolder(): Promise<boolean>;
	/** Picks a folder, then Save to… it; null when the picker was closed (the outcome is also said). */
	saveToFolder(): Promise<SyncOutcome | null>;
	exportPlan(): Promise<void>;
	location(): Location;
}

type HookApp = Pick<AppState, 'openFolder' | 'saveToFolder' | 'exportPlan'> & {
	readonly planLocation: Location;
};

/** Installs the hook in `doc`'s window; returns the uninstall. */
export function installFilesHook(app: HookApp, doc: Document = document): () => void {
	const hook: FilesHook = {
		openFolder: () => app.openFolder(),
		saveToFolder: () => app.saveToFolder(),
		exportPlan: () => app.exportPlan(),
		location: () => app.planLocation,
	};
	const win = doc.defaultView as (Window & { [FILES_HOOK_KEY]?: FilesHook }) | null;
	if (win) win[FILES_HOOK_KEY] = hook;
	return () => {
		if (win && win[FILES_HOOK_KEY] === hook) delete win[FILES_HOOK_KEY];
	};
}
