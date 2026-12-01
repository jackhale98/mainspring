// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * A hook for end-to-end tests (T7): `/app?hooks=sync` installs `window.__mainspringSync`, which
 * drives the open plan's sync controller as T14's Commit sheet and Sync panel and T16's conflict
 * view will: sign in with a token and open a repository folder (T15's views are not built yet),
 * commit, sync, choose in a conflict, accept a review, and read the status, the conflict, the review
 * and the text. Edits go through the app's edit dispatcher, as the inspector's fields do. Nothing
 * here does what a person could not do with those views. Without the parameter nothing is
 * installed, and this module is never fetched.
 */
import type { EngineMessage, ScheduleResult } from '../../engine/protocol';
import type { AppState } from '../state/app.svelte';
import { githubClient } from '../storage/github/github-shared';
import type { GitHubLocation } from '../storage/types';
import type { EditIntent } from '../tjp/edit/types';
import type { Controller } from './controller.svelte';
import type { Resolution, SaveOptions, SyncOutcome, SyncStatus } from './types';

export const SYNC_HOOK_KEY = '__mainspringSync';

/** A conflict as the hook gives it (plain data). */
export interface HookConflict {
	readonly id: string;
	readonly file: string;
	readonly subject: unknown;
	readonly base: string | null;
	readonly ours: string | null;
	readonly theirs: string | null;
}

export interface SyncHook {
	signInWithToken(token: string): Promise<string | null>;
	openGitHub(loc: GitHubLocation): Promise<boolean>;
	/** Whether the open plan has its controller (it loads lazily). */
	ready(): boolean;
	status(): SyncStatus | null;
	/** Every status the controller showed since the hook was asked (`watch`). */
	statuses(): readonly string[];
	watch(): void;
	save(o?: SaveOptions): Promise<SyncOutcome | null>;
	sync(): Promise<SyncOutcome | null>;
	resolve(r: readonly Resolution[]): Promise<SyncOutcome | null>;
	conflicts(): readonly HookConflict[] | null;
	review(): {
		messages: Array<{ id: string; severity: string; line: number | null }>;
		blocks: boolean;
	} | null;
	queue(): readonly string[];
	draft(): Promise<{ subject: string; body: string; merge: boolean; ok: boolean } | null>;
	edit(intent: EditIntent): Promise<string>;
	/** Replaces the first `find` in `file` as typing in the editor would; false when not there. */
	replaceText(file: string, find: string, insert: string): boolean;
	/** Adds a file as "New file…" does (T27); the workspace's answer: `added`, `exists`, or a problem. */
	addFile(path: string, text: string): string;
	texts(): Record<string, string>;
	/** The runner's check of the text now: what a commit would write, and its result. */
	checked(): Promise<{
		version: number;
		ok: boolean;
		errors: Array<{ id: string; file: string | null; line: number | null }>;
		messages: EngineMessage[];
		tasks: ScheduleResult['tasks'];
		files: Record<string, string>;
	} | null>;
}

const kindOf = (s: SyncStatus): string =>
	s.kind === 'working' ? `working:${s.what}` : s.kind === 'queued' ? `queued:${s.why}` : s.kind;

/** Installs the hook in `doc`'s window; returns the uninstall. */
export function installSyncHook(app: AppState, doc: Document = document): () => void {
	let seen: string[] = [];
	let off: (() => void) | null = null;
	const c = () => app.sync;
	const hook: SyncHook = {
		async signInWithToken(token) {
			const r = await githubClient().auth.signInWithToken(token, { keep: 'device' });
			return r.status === 'signed-in' ? r.account.account : null;
		},
		openGitHub: (loc) => app.openGitHub(loc),
		ready: () => (c()?.location.kind ?? 'browser') !== 'browser',
		status: () => c()?.status ?? null,
		statuses: () => seen,
		watch() {
			off?.();
			seen = [];
			const ctl = c() as Partial<Controller> | null;
			off =
				ctl?.onStatus?.((s) => {
					const k = kindOf(s);
					if (seen.at(-1) !== k) seen.push(k);
				}) ?? null;
		},
		save: async (o) => (await c()?.save(o)) ?? null,
		sync: async () => (await c()?.sync()) ?? null,
		resolve: async (r) => (await c()?.resolve(r)) ?? null,
		conflicts: () =>
			c()?.conflict?.merge.conflicts.map((x) => ({
				id: x.id,
				file: x.file,
				subject: x.subject,
				base: x.base,
				ours: x.ours,
				theirs: x.theirs,
			})) ?? null,
		review() {
			const r = c()?.review;
			return r
				? {
						blocks: r.blocks,
						messages: r.messages.map((m) => ({
							id: m.messageId,
							severity: m.severity,
							line: m.line,
						})),
					}
				: null;
		},
		queue: () => c()?.queue.map((w) => w.message ?? '') ?? [],
		async draft() {
			const d = await c()?.draft();
			return d ? { ...d.message, merge: d.merge, ok: d.ok } : null;
		},
		async edit(intent) {
			const e = app.edits;
			if (!e) return 'no-dispatcher';
			const o = await e.dispatch(intent, { label: { text: 'Sync test edit', approx: false } });
			return o.status === 'refused' || o.status === 'noop'
				? `${o.status}: ${o.reason}: ${o.message}`
				: o.status;
		},
		replaceText(file, find, insert) {
			const ws = app.workspace;
			if (!ws?.snapshot().files.has(file)) return false;
			const state = ws.state(file);
			const at = state.doc.toString().indexOf(find);
			if (at < 0) return false;
			const tr = state.update({
				changes: { from: at, to: at + find.length, insert },
				userEvent: 'input.type',
			});
			ws.commit(file, tr, 'typing');
			return true;
		},
		addFile: (path, text) => app.workspace?.addFile(path, text) ?? 'no-workspace',
		texts: () => app.workspace?.texts() ?? {},
		async checked() {
			const ch = await app.checkNow();
			if (!ch) return null;
			const r = ch.record?.result;
			return {
				version: ch.version,
				ok: ch.ok,
				errors: ch.errors.map((e) => ({ id: e.messageId, file: e.file, line: e.line })),
				messages: r?.messages ?? [],
				tasks: r?.tasks ?? [],
				files: Object.fromEntries([...ch.snapshot.files].map(([p, f]) => [p, f.text.toString()])),
			};
		},
	};
	const win = doc.defaultView as (Window & { [SYNC_HOOK_KEY]?: SyncHook }) | null;
	if (win) win[SYNC_HOOK_KEY] = hook;
	return () => {
		off?.();
		if (win && win[SYNC_HOOK_KEY] === hook) delete win[SYNC_HOOK_KEY];
	};
}
