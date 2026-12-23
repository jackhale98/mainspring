// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the Sync panel says and offers for a state (phase-4.md 11.1; T14): pure, so that it is
 * tested without a page, and the panel (components/sync/SyncPanelBody.svelte) only draws it. Part
 * of the panel's lazy chunk.
 *
 * T14 part two added the provider actions to `PanelAction` and `actionsOf`: Save (a folder), Commit
 * (GitHub, which opens the Commit sheet), Sync, Reconnect, Resolve (T16's view) and Accept (a merge
 * with new warnings, phase-4.md 26), and the rows of the queue, the sentences that name the
 * provider and the note a tap leaves. The buttons are SyncPanelBody.svelte's.
 */
import type { PendingWrite } from '../storage/store-types';
import type { Access, Location, StorageErrorKind } from '../storage/types';
import { canSaveTo, canSaveToGitHub, type Capabilities } from '../state/plan-chooser';
import { strings } from '../strings';
import { cloudStrings } from '../strings-cloud';
import { syncStrings } from '../strings-sync';
import type { Shown } from './shown';
import { savesItself, traitsOf } from './traits';
import type { SyncOutcome } from './types';

const T = syncStrings.state;

/**
 * The buttons the panel can offer; `copy-text` and `open-here` are T4's (plan-actions.ts). The rest
 * are the provider's (T14 part two), in the order the panel draws them, the first being primary:
 * `reconnect` (access), `resolve` (the conflict view, T16), `accept-review` (one tap, 26), `save`
 * (a folder), `commit` (GitHub: the Commit sheet) and `sync`.
 */
export type PanelAction =
	| 'copy-text'
	| 'open-here'
	| 'reconnect'
	| 'resolve'
	| 'accept-review'
	| 'save'
	| 'commit'
	| 'sync';

/** The place kinds that have a provider (not this browser). */
export type PlaceKind = Location['kind'];

/** The location line (strings.ts `sync.location`, 11.2). */
export function locationLine(loc: Location): string {
	const L = strings.sync.location;
	switch (loc.kind) {
		case 'browser':
			return L.browser;
		case 'folder':
			return L.folder(loc.name);
		case 'github':
			return L.github(loc.owner, loc.repo, loc.branch, loc.dir);
		case 'onedrive':
		case 'dropbox':
			return cloudStrings.location(cloudStrings.service[loc.kind], loc.name);
	}
}

/**
 * How the plan reaches its place (the Saving row): a folder when the person presses Save or, with
 * "Save to the folder automatically" on (18.6, the location's `autoSave`), a moment after each
 * change; GitHub when the person commits; the cloud by itself (ADR-0028 #6). Null for a plan only in this browser, which keeps itself.
 */
export function savingLine(loc: Location): string | null {
	switch (loc.kind) {
		case 'browser':
			return null;
		case 'folder':
			return loc.autoSave === true
				? syncStrings.savingHow.folderAuto
				: syncStrings.savingHow.folder;
		case 'github':
			return syncStrings.savingHow.github;
		case 'onedrive':
		case 'dropbox':
			return savesItself(loc) ? cloudStrings.saving.auto : cloudStrings.saving.manual;
	}
}

/** What the state means, in one plain sentence; `place` says which provider the words name. */
export function sentenceOf(
	s: Shown,
	place: PlaceKind = 'github',
	now: number = Date.now(),
): string {
	switch (s.kind) {
		case 'sample':
			return T.sample;
		case 'browser-only':
			return T.browserOnly;
		case 'saved':
			return T.saved;
		case 'changes':
			return T.changes(s.files);
		case 'working':
			return T.working[s.what];
		case 'queued':
			if (s.why === 'offline') return T.queued.offline(s.writes);
			if (s.why === 'retrying' && s.retryAt !== null && s.retryAt > now) {
				return T.queued.retryingAt(formatTime(s.retryAt));
			}
			return T.queued[s.why];
		case 'conflict':
			return place === 'folder' ? T.conflict.folder : T.conflict.github;
		case 'blocked':
			return T.blocked;
		case 'review':
			return T.review(s.warnings);
		case 'needs-access':
			return T.access[s.access];
		case 'failed':
			if (s.where === 'provider') return failedSentence(s.error.kind);
			return s.error.kind === 'quota' || s.error.kind === 'not-owner'
				? T.failedStore[s.error.kind]
				: T.failedStore.default;
		case 'past':
			return T.past;
		case 'read-only':
			return T.readOnly;
	}
}

/** Why a provider failed, in a sentence: the kinds worth saying, else the general one. */
export function failedSentence(kind: StorageErrorKind): string {
	const k = T.failedKind as Readonly<Record<string, string>>;
	return k[kind] ?? T.failedProvider;
}

/**
 * When the plan was last kept, for the states that have a time: a browser-only plan's last autosave
 * (`at` null before the first), a saved plan's save. Null for the other states: the row is not drawn.
 */
export function keptOf(s: Shown): { readonly at: number | null } | null {
	if (s.kind === 'browser-only') return { at: s.savedAt };
	if (s.kind === 'saved') return { at: s.at };
	return null;
}

/** The time as a person reads it: the time alone for today, else the date too. */
export function formatKept(at: number, now: number, locale?: string): string {
	const same = new Date(at).toDateString() === new Date(now).toDateString();
	return new Intl.DateTimeFormat(locale, {
		timeStyle: 'short',
		...(same ? {} : { dateStyle: 'medium' }),
	}).format(at);
}

/** The time alone, as a person reads the clock. */
export function formatTime(at: number, locale?: string): string {
	return new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(at);
}

/**
 * The actions the state offers. Changes this tab could not keep can be copied out as text; a tab
 * that does not hold the plan can take it ("Open here instead", which asks first when it holds
 * changes the store refused); `readOnly` is separate because a refused tab is both, and it has no
 * provider actions (its controller is disposed, nothing is written or synced from it).
 *
 * For a plan at a provider (`place` a folder or GitHub, T14 part two), in the order of
 * `PanelAction`: Reconnect where access is needed, Resolve in a conflict, Accept for a merge with
 * new warnings, Save (a folder) or Commit (GitHub) where there may be something to send, and Sync
 * (a folder: check it for changes) always but while a conflict, a blocked merge or a review waits
 * for the person. Nothing while it works: the panel keeps the buttons it had, disabled.
 */
export function actionsOf(
	s: Shown,
	readOnly: boolean,
	place: PlaceKind = 'browser',
): readonly PanelAction[] {
	const out: PanelAction[] = [];
	if (s.kind === 'failed' && s.where === 'store') out.push('copy-text');
	if (readOnly && s.kind !== 'past') out.push('open-here');
	if (readOnly || place === 'browser') return out;
	const github = traitsOf(place).commits;
	switch (s.kind) {
		case 'needs-access':
			out.push('reconnect');
			break;
		case 'conflict':
			out.push('resolve');
			break;
		case 'review':
			out.push('accept-review', 'sync');
			break;
		case 'blocked':
			out.push('sync');
			break;
		case 'queued':
			if (s.why === 'needs-access') out.push('reconnect');
			out.push(...(github ? (['commit', 'sync'] as const) : (['save', 'sync'] as const)));
			break;
		case 'changes':
		case 'failed':
			if (s.kind === 'failed' && s.where === 'store') break;
			out.push(github ? 'commit' : 'save', 'sync');
			break;
		case 'saved':
			out.push('sync');
			break;
		case 'working':
		case 'browser-only':
		case 'sample':
		case 'past':
		case 'read-only':
			break;
	}
	return out;
}

/** The label of `reconnect`: what the place needs. */
export function reconnectLabel(access: Access): string {
	return syncStrings.actions.reconnect[access];
}

/** One queued commit as the panel lists it. */
export interface QueueRow {
	readonly id: string;
	/** The commit's first line. */
	readonly subject: string;
	/** "10:42 · 2 files". */
	readonly meta: string;
}

/** The queue as rows, oldest first (the order it goes out in). */
export function queueRows(
	queue: readonly Pick<PendingWrite, 'id' | 'createdAt' | 'message' | 'changed'>[],
	now: number = Date.now(),
	locale?: string,
): readonly QueueRow[] {
	return queue.map((w) => ({
		id: w.id,
		subject: (w.message ?? '').split('\n', 1)[0]?.trim() || syncStrings.queue.heading,
		meta: syncStrings.queue.meta(formatKept(w.createdAt, now, locale), w.changed.size),
	}));
}

/**
 * What a tap on Save, Sync or Reconnect leaves as a note under the buttons; null when the state
 * already says it (a conflict, a failure, a wait: the sentence above and the status).
 */
export function resultNote(
	o: SyncOutcome,
	place: PlaceKind,
	tap: 'save' | 'sync' | 'reconnect',
): string | null {
	const R = syncStrings.result;
	switch (o.kind) {
		case 'synced':
			if (tap === 'save')
				return traitsOf(place).commits
					? o.pushed > 0
						? R.committed
						: R.upToDate
					: o.pushed > 0
						? R.saved
						: R.upToDate;
			if (tap === 'reconnect') return R.reconnected;
			return o.pulled ? R.pulled : o.pushed > 0 ? R.committed : R.upToDate;
		case 'queued':
			return R.queued[o.why];
		case 'merged':
			return R.merged;
		case 'conflict':
			return R.conflict;
		case 'needs-access':
			return tap === 'reconnect' ? R.stillNeedsAccess : null;
		case 'changed':
			return null;
		case 'failed':
			return R.failed;
		case 'browser-only':
		case 'blocked':
		case 'review':
		case 'confirm':
		case 'exists':
		case 'cancelled':
			return null;
	}
}

/** The file buttons of the panel (T15): Export for every plan, Save to… for one only in this browser. */
export type PanelFileAction = 'save-to' | 'save-to-github' | 'export';

/**
 * Where the plan can go from here: "Save to folder…" where folders exist and the plan lives only in
 * this browser (a sample's copy too), a tab that holds the plan; "Save to GitHub…" for the same plan
 * in any browser (T15); "Export plan files" always, even read-only (it only reads). Their pickers open from the button's own click (plan-chooser.ts).
 */
export function fileActionsOf(
	loc: Location,
	readOnly: boolean,
	caps: Pick<Capabilities, 'folder'>,
): readonly PanelFileAction[] {
	const out: PanelFileAction[] = [];
	if (canSaveTo(loc, readOnly, caps)) out.push('save-to');
	if (canSaveToGitHub(loc, readOnly)) out.push('save-to-github');
	out.push('export');
	return out;
}
