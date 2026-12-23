// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the conflict view does (phase-4.md 8.3; T16): the choices so far, Apply and what it came to,
 * Later, "Download both versions". `ConflictView.svelte` draws it; `conflict-view.ts` is the pure
 * part (groups, picks, the text of Edit…).
 *
 * - **A view of the text now.** Opening it asks the controller for the merge again from the text as
 *   it is (`resolve(…, { apply: false })`), so what the groups show is what the editor holds, also
 *   after editing went on while the conflict waited. That call stores the choices and applies
 *   nothing. Choices are kept by conflict id (tjp/merge/types.ts "Stable ids"): where a conflict's
 *   region changed, its id did and the choice is dropped, never applied to text it did not see.
 * - **Apply** hands every choice to the controller's `resolve`, which computes the merge again from
 *   the current text, applies the resolved text as one undo step and waits for the engine
 *   (sync/types.ts). The text of a resolved file is `resolve()`'s in the merge module and nowhere
 *   else; this flow never builds it.
 * - **Later** keeps your text, the queue and the stored conflict, and stores the choices made so
 *   far without applying them (`apply: false`). They are also kept for the next time the view opens
 *   in this page, whether or not the store took them.
 */
import type { AppState } from '../state/app.svelte';
import { relativeTime } from '../state/history-lines';
import { conflictStrings as S, type Place } from '../strings-conflict';
import type { MergeConflict } from '../tjp/merge/types';
import {
	EMPTY_DRAFTS,
	doneSentence,
	groupsOf,
	headerOf,
	nextOf,
	remainingOf,
	resolutionsOf,
	shapeOf,
	withEdit,
	withPick,
	withStored,
	type Done,
	type Drafts,
	type Pick,
} from './conflict-view';
import { traitsOf } from './traits';
import type { ConflictState, SyncController, SyncOutcome } from './types';

/** What the view says apart from the groups. */
export type Note =
	| { readonly kind: 'again'; readonly conflicts: number }
	| { readonly kind: 'failed' | 'offline' | 'gone' };

/** Drafts kept across closing and opening in this page, by plan controller. */
const kept = new WeakMap<SyncController, Drafts>();

/** What the flow needs besides the app (tests give their own). */
export interface FlowDeps {
	readonly now?: () => number;
	readonly phone?: () => boolean;
	/** A folder's Save (save-key.ts `saveFolder`). */
	readonly saveFolder?: (app: AppState) => Promise<SyncOutcome | null>;
}

const coarse = (): boolean => globalThis.matchMedia?.('(pointer: coarse)').matches ?? false;

export class ConflictFlow {
	readonly #app: AppState;
	readonly #deps: FlowDeps;
	drafts = $state.raw<Drafts>(EMPTY_DRAFTS);
	step = $state<'choose' | 'applying' | 'done'>('choose');
	done = $state.raw<Done | null>(null);
	note = $state.raw<Note | null>(null);
	/** The merge of the text now has been asked for since the view opened. */
	fresh = $state(false);
	downloading = $state(false);
	/** What the last download or save said, for the status line under the foot. */
	said = $state('');
	/** A folder's Save that did not finish, on the result: what to say, and whether Reconnect helps. */
	problem = $state.raw<{ readonly text: string; readonly reconnect: boolean } | null>(null);
	#token = 0;
	#exporter: Promise<typeof import('../storage/export-files')> | null = null;

	constructor(app: AppState, deps: FlowDeps = {}) {
		this.#app = app;
		this.#deps = deps;
	}

	get ctl(): SyncController | null {
		return this.#app.sync;
	}

	get state(): ConflictState | null {
		return this.ctl?.conflict ?? null;
	}

	get place(): Place {
		return this.ctl?.location.kind === 'folder' ? 'folder' : 'github';
	}

	get conflicts(): readonly MergeConflict[] {
		return this.state?.merge.conflicts ?? [];
	}

	readonly groups = $derived(groupsOf(this.conflicts));
	readonly remaining = $derived(remainingOf(this.conflicts, this.drafts));
	/** Where each attribute's region is in the merged file (Edit… line ends and comments). */
	readonly shapes = $derived(
		new Map(
			this.conflicts
				.filter((c) => c.subject.kind === 'attribute')
				.map((c) => [c.id, shapeOf(this.state?.merge.files ?? new Map(), c)] as const),
		),
	);
	/** Every conflict has a choice (a merge with none is complete: applying takes the other side in). */
	readonly complete = $derived(this.state !== null && this.remaining.length === 0);

	get header(): string {
		const s = this.state;
		if (!s) return '';
		if (this.conflicts.length === 0) return S.noneLeft;
		const at = s.theirs.at;
		const ago = at === null ? null : relativeTime(at, (this.#deps.now ?? Date.now)());
		return headerOf(this.place, this.conflicts.length, s.theirs, ago);
	}

	/** The view opens: the choices made before come back, and the merge is asked for again. */
	start(): void {
		const ctl = this.ctl;
		const mine = ++this.#token;
		this.step = 'choose';
		this.done = null;
		this.note = null;
		this.said = '';
		this.problem = null;
		this.fresh = false;
		if (!ctl) return;
		this.drafts = withStored(kept.get(ctl) ?? EMPTY_DRAFTS, ctl.conflict?.choices ?? []);
		// The chunk of Download is fetched now, so that the tap that asks for it can share a file.
		this.#exporter ??= import('../storage/export-files');
		if (!ctl.conflict) {
			this.note = { kind: 'gone' };
			this.fresh = true;
			return;
		}
		void ctl
			.resolve(resolutionsOf(this.conflicts, this.drafts, this.shapes), { apply: false })
			.then((o) => {
				if (mine !== this.#token) return;
				this.fresh = true;
				if (o.kind === 'cancelled') return;
				const s = this.state;
				if (!s) {
					this.note = { kind: 'gone' };
					return;
				}
				this.drafts = withStored(this.drafts, s.choices);
			});
	}

	/** The view is gone for now (closed or unmounted): what was chosen is kept. */
	stop(): void {
		this.#token++;
		const ctl = this.ctl;
		if (ctl) kept.set(ctl, this.drafts);
	}

	pick(c: MergeConflict, p: Pick): void {
		this.drafts = withPick(this.drafts, c, p);
		this.note = null;
	}

	type(c: MergeConflict, text: string): void {
		this.drafts = withEdit(this.drafts, c, text);
		this.note = null;
	}

	/** Later (and every other way of closing before Apply): the choices are stored, nothing applied. */
	later(): void {
		const ctl = this.ctl;
		if (this.step === 'choose' && ctl && this.state) {
			kept.set(ctl, this.drafts);
			const r = resolutionsOf(this.conflicts, this.drafts, this.shapes);
			if (r.length > 0) void ctl.resolve(r, { apply: false });
		}
		this.#app.conflictOpen = false;
	}

	/** "Show mine in the text": the editor at the conflict's place in your text; the view waits (Later). */
	showInText(c: MergeConflict): void {
		const at = c.atOurs;
		if (!at) return;
		this.#app.shell?.showInText(at);
		this.later();
	}

	/** Closes after Apply: nothing is kept but the merge. */
	close(): void {
		this.#app.conflictOpen = false;
	}

	/** Apply (module comment). The caller has checked `complete`. */
	async apply(): Promise<void> {
		const ctl = this.ctl;
		if (!ctl || this.step === 'applying') return;
		const mine = this.#token;
		this.step = 'applying';
		this.note = null;
		const o = await ctl.resolve(resolutionsOf(this.conflicts, this.drafts, this.shapes));
		// The view was closed while it applied: the merge is in the text all the same, so say how it went.
		const closed = mine !== this.#token;
		const next = nextOf(o);
		if (next.kind === 'done') {
			kept.delete(ctl);
			if (closed) {
				const text = doneSentence(next.done, this.place);
				const blocked = next.done.kind === 'blocked';
				this.#app.edits?.say(blocked ? `${text} ${S.done.blockedNext}` : text, blocked);
				return;
			}
			this.drafts = EMPTY_DRAFTS;
			this.done = next.done;
			this.step = 'done';
			return;
		}
		if (closed) return;
		switch (next.kind) {
			case 'again':
				this.step = 'choose';
				this.drafts = withStored(this.drafts, this.state?.choices ?? []);
				this.note = { kind: 'again', conflicts: next.conflicts };
				return;
			case 'note':
				this.step = 'choose';
				this.note = { kind: next.note };
				return;
			case 'close':
				this.#app.conflictOpen = false;
				return;
		}
	}

	/** After a merge that schedules: GitHub's Commit sheet, or a folder's Save. */
	async commit(): Promise<void> {
		const ctl = this.ctl;
		if (!ctl) return;
		if (traitsOf(ctl.location.kind).commits) {
			this.#app.conflictOpen = false;
			this.#app.commitOpen = true;
			return;
		}
		const save = this.#deps.saveFolder ?? (await import('./save-key')).saveFolder;
		this.problem = null;
		const o = await save(this.#app);
		if (o === null) return;
		if (o.kind === 'synced') {
			this.#app.edits?.say(S.done.saved);
			this.#app.conflictOpen = false;
		} else if (o.kind === 'queued') {
			// OneDrive and Dropbox: it goes by itself, and the status says that it waits.
			this.#app.conflictOpen = false;
		} else if (o.kind === 'conflict') {
			// The folder moved again before the write: a new conflict, with choices to make.
			this.step = 'choose';
			this.done = null;
			this.drafts = withStored(EMPTY_DRAFTS, this.state?.choices ?? []);
			this.note = { kind: 'again', conflicts: o.conflicts };
		} else if (o.kind === 'needs-access') {
			this.problem = { text: S.problem.access, reconnect: true };
		} else {
			this.problem = { text: S.problem.failed, reconnect: false };
		}
	}

	/** Reconnect to the folder, inside the tap (its permission needs the gesture). */
	async reconnect(): Promise<void> {
		const o = await this.ctl?.reconnect();
		this.problem = o?.kind === 'needs-access' ? { text: S.problem.access, reconnect: true } : null;
	}

	/** Download both versions: yours and theirs as one .zip (storage/export-files.ts). */
	async download(): Promise<void> {
		const s = this.state;
		const app = this.#app;
		if (!s || this.downloading) return;
		this.downloading = true;
		try {
			const m = await (this.#exporter ??= import('../storage/export-files'));
			const ours = new Map(Object.entries(app.workspace?.texts() ?? {}));
			const r = await m.downloadBothVersions(
				{ name: app.planLabel, ours, theirs: s.theirs.files },
				{ phone: (this.#deps.phone ?? coarse)() },
			);
			// A shared file says so itself, in the share sheet.
			this.said = r.delivery === 'downloaded' ? S.download.downloaded(r.name) : '';
		} catch (e) {
			console.error('download both versions failed', e);
			this.said = S.download.failed;
		} finally {
			this.downloading = false;
		}
	}
}
