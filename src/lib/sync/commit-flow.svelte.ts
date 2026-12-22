// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the Commit sheet holds and does (phase-4.md 11.1, 18.9, 26; T14 part two): the draft, the
 * message, the step, the question and the problem, in runes, so that the component
 * (components/sync/CommitSheet.svelte) only draws them and this is tested without a page. Part of the
 * sheet's lazy chunk.
 *
 * - **It commits what it shows (review B1).** The draft is the controller's for one workspace
 *   version. While the sheet is open the workspace is watched: a field applied as the sheet opens, an
 *   undo, or a merge a sync applied makes the draft stale, and a new one is taken at once (the files,
 *   the check line and the generated message are then the new ones; a message the person edited is
 *   kept). At Commit the version is checked again and passed to `save` (`SaveOptions.version`), so that
 *   text which moved in between is shown, not committed.
 * - **It says what it cannot do** (L2): a tab that no longer holds the plan has no controller, and
 *   Commit does nothing but say why.
 */
import type { StorageError } from '../storage/types';
import type { TjpDiagnostic } from '../tjp/diagnostics-types';
import type { Workspace } from '../workspace/workspace';
import { commitStrings as C } from '../strings-commit';
import { closes, closingLines, withClosing } from './closes';
import { messageText } from './commit-message';
import { modeOf, nextOf, type CloseResult, type CommitMode } from './commit-view';
import type { CommitDraft, MergeReview, SyncController } from './types';

/** What the flow reads and writes of the app (`AppState` has all of it). */
export interface CommitApp {
	readonly sync: SyncController | null;
	readonly readOnly: boolean;
	commitOpen: boolean;
	/** The message to open with, kept while the person signs in on GitHub's page (`reconnect`). */
	commitText?: string | null;
	conflictOpen: boolean;
	/** A question the panel's accept got: shown first, then cleared (review M2). */
	commitAsk: CommitAsk | null;
	readonly workspace: Pick<Workspace, 'snapshot' | 'subscribe'> | null;
	readonly edits: { say(message: string): void } | null;
}

export interface CommitProblem {
	readonly text: string;
	readonly errors?: readonly TjpDiagnostic[];
	readonly reconnect?: boolean;
}

export interface CommitAsk {
	readonly errors: readonly TjpDiagnostic[];
	readonly lossy: readonly string[];
}

export class CommitFlow {
	readonly #app: CommitApp;
	draft = $state.raw<CommitDraft | null>(null);
	message = $state('');
	/** The person changed the message: a new draft keeps it. */
	edited = false;
	step = $state<'edit' | 'sending' | 'ask'>('edit');
	ask = $state.raw<CommitAsk | null>(null);
	problem = $state.raw<CommitProblem | null>(null);
	/** A review a commit answered with, until the controller's own is there. */
	answered = $state.raw<MergeReview | null>(null);
	/** The text changed while the sheet was open, so its draft was taken again. */
	renewed = $state(false);
	/** The question last shown for this draft: asked again, not answered by a press of Commit. */
	#asked: CommitAsk | null = null;
	/** The issues whose box was ticked here. */
	readonly #ticked = new Set<number>();
	#opened = 0;
	#loads = 0;
	#abort: AbortController | null = null;
	#off: (() => void) | null = null;

	constructor(app: CommitApp) {
		this.#app = app;
	}

	get review(): MergeReview | null {
		return this.#app.sync?.review ?? this.answered;
	}
	get mode(): CommitMode {
		return modeOf(this.draft, this.review);
	}
	get title(): string {
		return this.draft?.merge ? C.titleMerge : C.title;
	}
	/** This tab has no controller for the plan (another tab took it, or it was closed). */
	get gone(): boolean {
		return this.#app.sync === null || this.#app.readOnly;
	}
	get sending(): boolean {
		return this.step === 'sending';
	}
	get enabled(): boolean {
		const k = this.mode.kind;
		return !this.gone && !this.sending && (k === 'ready' || k === 'anyway' || k === 'review');
	}
	get checkLine(): string {
		const m = this.mode;
		switch (m.kind) {
			case 'checking':
				return C.check.checking;
			case 'nothing':
				return C.check.nothing;
			case 'blocked':
				return m.errors === 0 ? C.check.blockedUnknown : C.check.blocked(m.errors);
			case 'anyway':
				return m.errors === 0 ? C.check.unknown : C.check.errors(m.errors);
			default:
				return C.check.ok;
		}
	}
	get label(): string {
		const m = this.mode;
		if (this.sending) return C.buttons.sending;
		if (m.kind === 'anyway') return C.buttons.anyway;
		if (m.kind === 'review') return C.buttons.accept(m.warnings);
		return m.kind === 'ready' && m.merge ? C.buttons.merge : C.buttons.commit;
	}

	/** The sheet opened: a clean start, a draft for the text now, and a watch on the workspace. */
	start(): void {
		this.stop();
		this.draft = null;
		const kept = this.#app.commitText ?? '';
		this.#app.commitText = null;
		this.message = kept;
		// Only the lines of ticked boxes: the message itself was not touched.
		this.edited = kept !== '' && kept !== closingLines(kept);
		this.#ticked.clear();
		this.step = 'edit';
		this.ask = null;
		this.problem = null;
		this.answered = null;
		this.renewed = false;
		const asked = this.#app.commitAsk;
		this.#app.commitAsk = null;
		this.#asked = asked;
		if (asked) {
			this.ask = asked;
			this.step = 'ask';
		}
		this.#off = this.#app.workspace?.subscribe(() => this.#moved()) ?? null;
		void this.#load();
	}

	/** The sheet closed. */
	stop(): void {
		this.#opened++;
		this.#abort?.abort();
		this.#abort = null;
		this.#off?.();
		this.#off = null;
	}

	/** "Back" in the question: the ordinary view again (Commit asks again). */
	back(): void {
		this.step = 'edit';
	}

	/** The person typed in the message box. */
	edit(): void {
		this.edited = true;
	}

	/** Whether the commit closes issue `n`: what the message says, also when the person typed it. */
	closes(n: number): boolean {
		return closes(this.message, n);
	}
	/** The box of an issue: a line of the message, so that it is seen and can be changed there. */
	close(n: number, on: boolean): void {
		this.message = withClosing(this.message, n, on);
		if (on) this.#ticked.add(n);
		else this.#ticked.delete(n);
	}

	#version(): number | null {
		return this.#app.workspace?.snapshot().version ?? null;
	}

	/** The workspace changed: a draft for an older version is replaced. */
	#moved(): void {
		const d = this.draft;
		if (!d || this.step === 'sending') return;
		if (this.#version() !== d.version) void this.#load(true);
	}

	async #load(again = false): Promise<void> {
		const c = this.#app.sync;
		this.#abort?.abort();
		const abort = new AbortController();
		this.#abort = abort;
		const mine = ++this.#loads;
		if (again) {
			this.renewed = true;
			this.#asked = null;
		}
		this.draft = null;
		if (!c) return;
		const d = await c.draft(abort.signal);
		if (abort.signal.aborted || mine !== this.#loads) return;
		// Null: the controller went (a lock lost, a plan closed); `gone` says so.
		if (d === null) return;
		this.draft = d;
		if (!this.edited) {
			// The boxes ticked for the draft before this one stay ticked.
			const ticked = d.closable.filter((c) => closes(this.message, c.number));
			const text = d.files.length === 0 && !d.merge ? '' : messageText(d.message);
			this.message = ticked.reduce((m, c) => withClosing(m, c.number, true), text);
		} else {
			// A box that is no longer there takes its line along; what was typed stays.
			for (const n of [...this.#ticked].filter((n) => !d.closable.some((c) => c.number === n)))
				this.close(n, false);
		}
		// More typing during the check: once more, for the text now.
		if (this.#version() !== null && this.#version() !== d.version) await this.#load(true);
	}

	#close(r?: CloseResult): void {
		this.#app.commitOpen = false;
		if (r === undefined) return;
		const D = C.done;
		const text =
			r === 'committed'
				? D.committed
				: r === 'nothing'
					? D.nothing
					: r === 'merged'
						? D.merged
						: D.queued[r.slice('queued-'.length) as keyof typeof D.queued];
		this.#app.edits?.say(text);
	}

	/** Commit (or, answered a question, Commit anyway): the controller's save, then what it came to. */
	async send(anyway: boolean, answered = false): Promise<void> {
		const c = this.#app.sync;
		const d = this.draft;
		if (!c || !d || this.step === 'sending' || this.gone) return;
		// A question was shown and left with Back: Commit asks it again; only its own answer sends.
		if (this.#asked && !answered) {
			this.ask = this.#asked;
			this.step = 'ask';
			return;
		}
		if (this.#version() !== d.version) return this.#load(true);
		const mine = this.#opened;
		const shown = this.mode;
		this.step = 'sending';
		this.problem = null;
		const text = this.message.trim() === '' ? undefined : this.message;
		const o = await c.save({
			...(text === undefined ? {} : { message: text }),
			...(anyway ? { anyway: true } : {}),
			version: d.version,
		});
		if (mine !== this.#opened || !this.#app.commitOpen) return;
		const next = nextOf(o, { mode: shown, version: d.version }, anyway);
		this.step = 'edit';
		switch (next.kind) {
			case 'close':
				this.#close(next.result);
				return;
			case 'again':
				return this.send(true, true);
			case 'changed':
				return this.#load(true);
			case 'ask':
				this.ask = { errors: next.errors, lossy: next.lossy };
				this.#asked = this.ask;
				this.step = 'ask';
				return;
			case 'blocked':
				this.problem = {
					text:
						next.errors.length === 0 ? C.check.blockedUnknown : C.check.blocked(next.errors.length),
					errors: next.errors,
				};
				return;
			case 'review':
				this.answered = next.review;
				return;
			case 'conflict':
				this.#close();
				this.#app.conflictOpen = true;
				return;
			case 'access':
				// Reconnect for `denied` too: the GitHub sheet signs in again as the plan's own account once
				// it has access (T15; only that account reconnects, section 31).
				this.problem = { text: C.problem.access[next.access], reconnect: true };
				return;
			case 'failed':
				this.problem = { text: failedText(next.error) };
				return;
		}
	}

	/** Reconnect, inside the tap (a folder's permission needs it). */
	async reconnect(): Promise<void> {
		const c = this.#app.sync;
		if (!c || this.sending) return;
		this.step = 'sending';
		// Signing in may leave this page: the message goes along (state/sign-in-return.ts).
		this.#app.commitText = this.edited ? this.message : closingLines(this.message);
		const o = await c.reconnect();
		this.#app.commitText = null;
		this.step = 'edit';
		this.problem =
			o.kind === 'needs-access' ? { text: C.problem.access[o.access], reconnect: true } : null;
	}
}

function failedText(e: StorageError): string {
	return C.problem.failed[e.kind];
}
