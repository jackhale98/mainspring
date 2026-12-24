// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The sync controller of a stored plan at a provider, made for the app (state/app.svelte.ts): the
 * lazy chunk's entry. The provider is the page's one (folder-shared.ts, github/shared.ts), fetched
 * with its own chunk only for a plan that lives there.
 */
import { readCloudAutoSave } from '../state/cloud-autosave';
import { readFolderAutoSave } from '../state/folder-autosave';
import type { GitHubAsk } from '../state/github-ask';
import type { PrefStorage } from '../state/storage';
import type { StoredSync } from '../state/plan-keeper';
import type { LocalStore } from '../storage/store-types';
import {
	StorageFailure,
	storageError,
	type ProviderLocation,
	type StorageProvider,
	type WorkspaceId,
	type WorkspacePath,
} from '../storage/types';
import type { ZoneOffsets } from '../tjp/values';
import type { WorkspaceHistory } from '../workspace/history';
import type { ScheduleRunner } from '../workspace/run-types';
import type { Workspace } from '../workspace/workspace';
import type { CloudParts } from './cloud';
import { Controller } from './controller.svelte';

export interface AttachOptions {
	readonly id: WorkspaceId;
	readonly location: ProviderLocation;
	readonly workspace: Workspace;
	readonly history: WorkspaceHistory;
	readonly runner: ScheduleRunner;
	readonly store: LocalStore;
	readonly flush: () => Promise<boolean>;
	readonly stored: StoredSync;
	readonly lossy: ReadonlySet<WorkspacePath>;
	readonly zones?: ZoneOffsets;
	/**
	 * Where the preferences are: a folder plan starts with "Save to the folder automatically" as it
	 * is there (18.6, T17), one in OneDrive or Dropbox with its own switch (state/cloud-autosave.ts).
	 */
	readonly prefs?: PrefStorage | null;
	/** Shows the GitHub sheet to sign in again (state/github-ask.ts), when Reconnect finds the sign-in gone. */
	readonly signIn?: (ask: GitHubAsk) => void;
}

/** The page's provider for `loc`'s kind. */
export async function providerOf(
	loc: ProviderLocation,
): Promise<StorageProvider<ProviderLocation>> {
	if (loc.kind === 'github') {
		const m = await import('../storage/github/github-shared');
		return m.githubClient().provider as StorageProvider<ProviderLocation>;
	}
	// OneDrive and Dropbox get theirs in T36 and T37; until then no plan can be there.
	if (loc.kind !== 'folder')
		throw new StorageFailure(storageError('unsupported', `no provider: ${loc.kind}`));
	const m = await import('../storage/folder-shared');
	return m.folderProvider() as StorageProvider<ProviderLocation>;
}

/**
 * The location with its switch as the preference says (18.6, ADR-0028 #6; a stored plan's own `autoSave`
 * is not read), and the flows of OneDrive and Dropbox from their own chunk.
 */
export async function placeOf(
	o: Pick<AttachOptions, 'location' | 'prefs'>,
): Promise<{ readonly loc: ProviderLocation; readonly cloud?: CloudParts }> {
	const prefs = o.prefs ?? null;
	const loc = o.location;
	switch (loc.kind) {
		case 'github':
			return { loc };
		case 'folder':
			return { loc: { ...loc, autoSave: readFolderAutoSave(prefs) } };
		default: {
			const { cloudParts } = await import('./cloud');
			return { loc: { ...loc, autoSave: readCloudAutoSave(prefs) }, cloud: cloudParts };
		}
	}
}

export async function attachSync(o: AttachOptions): Promise<Controller> {
	const { loc, cloud } = await placeOf(o);
	return new Controller({
		id: o.id,
		location: loc,
		...(cloud ? { cloud } : {}),
		workspace: o.workspace,
		history: o.history,
		runner: o.runner,
		store: o.store,
		provider: await providerOf(o.location),
		flush: o.flush,
		base: o.stored.base,
		queue: o.stored.queue,
		conflict: o.stored.conflict,
		lossy: o.lossy,
		...(o.zones ? { zones: o.zones } : {}),
		...(o.signIn ? { signIn: o.signIn } : {}),
	});
}
