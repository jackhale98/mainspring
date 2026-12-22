// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The GitHub provider (phase-4.md 7.3, 7.4, 8.1; types.ts `StorageProvider` and endpoints.ts are
 * the spec): a folder (`dir`) of one branch of a repository, read and committed through the REST
 * Git Data API from the page. Lazy. The objects are read by objects.ts.
 *
 * - **head**: the branch's `ref`, sent with `If-None-Match` from the last ETag held for that
 *   location, past the HTTP cache (GitHub's `max-age=60` would hide a new head). A 304 is the head
 *   held. The SHA is read from a 200 too, so a browser that turns the 304 into a 200 with the same
 *   body (Playwright's WebKit) gives the same answer. A branch that is not there, or an empty
 *   repository (409, errors.ts), is null.
 * - **read**: the files of one commit, so the snapshot is consistent: the commit, its tree walked
 *   to `dir` a level at a time, then `dir`'s tree with `recursive=1` (a truncated one is
 *   `too-large`). Plan files are the regular files (not links or submodules) whose path is a
 *   workspace path ending in `.tjp` or `.tji`, in any subfolder, so every include is there (7.4).
 *   Sizes are checked against `PLAN_LIMITS` from the tree before any content is fetched. Each blob
 *   is fetched once per SHA (at most four at a time), decoded from base64 as bytes, and must have
 *   the tree's size and its own git id: what is returned is exactly what is stored. A branch or a
 *   folder that is not there is `not-found`.
 * - **write** (one commit, never forced, never deleting): each file's git blob id is computed
 *   here; a file whose bytes are already the base's is neither uploaded nor in the tree, so the
 *   new tree differs from the base's only where bytes changed. Changed and added files become
 *   blobs (their returned id must be the one computed), one tree on the base commit's tree (every
 *   other file kept; a file keeps its mode, a new one is `100644`; no entry is ever removed), one
 *   commit with `parents` (default `[base]`), then `updateRef` with `force: false`. A 422 there is
 *   `moved` when the branch is now elsewhere than `base`, with the commit made (a later write may
 *   name it in `parents`: queued commits chain through it, 18.10), unless the head is that same
 *   write landed already (its tree on the same parents: an earlier attempt whose answer was lost,
 *   T7), which is `written` at the head; otherwise `server`. A base
 *   commit GitHub no longer has (the branch was rewritten) is `moved` with no commit. Nothing is
 *   written without a message. A write whose files are all unchanged, without `parents`, makes no
 *   commit and is `written` at `base`. The plan as it would be after the write is checked against
 *   the limits first (`too-large`). Refused before anything is uploaded, rather than left to GitHub:
 *   a written path that is not a regular file at `base` (a link, a submodule, a folder) and one
 *   with a folder that is a file there (`server`), and a `dir` that is a file (`not-found`, as
 *   `read` answers).
 * - **access** answers from the stored credential (auth.ts `usable`) and from what this instance
 *   learned (a repository that refused it is `denied`); **requestAccess** refreshes the token and
 *   asks GitHub for the repository's branches (one item): 404 or 403 is `denied`, a final 401
 *   `signed-out`; offline, it answers as `access` does.
 */
import { foldPath, isWorkspacePath } from '../../workspace/paths';
import {
	isPlanFile,
	isStorageFailure,
	planLimitProblem,
	storageError,
	type Access,
	type GitHubLocation,
	type RemoteSnapshot,
	type StorageErrorKind,
	type StorageProvider,
	type WorkspacePath,
	type WriteRequest,
	type WriteResult,
} from '../types';
import type { GitHubApi, Who } from './api';
import type { GitHubAuth } from './auth';
import { bytesToBase64, gitBlobSha } from './bytes';
import { branchRef } from './endpoints';
import { isSha } from './errors';
import { isFileEntry, type Entry } from './listing';
import {
	BLOB_TIMEOUT_MS,
	createGitObjects,
	fail,
	pool,
	type CommitInfo,
	type GitObjects,
} from './objects';
import type { GitTreeWrite } from './schemas';

export interface GitHubProvider extends StorageProvider<GitHubLocation> {
	/** `at` reads the folder at that commit instead of the branch's head (a past version, T42). */
	read(loc: GitHubLocation, signal?: AbortSignal, at?: string): Promise<RemoteSnapshot>;
	/**
	 * Every file under `dir` whose name ends in `.tjp` or `.tji` in any case, sorted: "Save to
	 * GitHub…" writes only into a folder without them (7.3). A folder that is not there has none.
	 * `at` is the commit to look at (default the head), so a check and the write after it share a
	 * base (`WriteRequest.createOnly`; T15 review B1). Folders that differ from `dir` only by case
	 * count too, named from the repository root (L3). Rejects as `read` does.
	 */
	planNames(loc: GitHubLocation, signal?: AbortSignal, at?: string): Promise<WorkspacePath[]>;
}

export interface ProviderOptions {
	readonly api: GitHubApi;
	readonly auth: Pick<GitHubAuth, 'usable' | 'token'>;
	/** Blob bytes kept in memory (objects.ts); default 16 MiB. */
	readonly cacheBytes?: number;
}

const failed = (kind: StorageErrorKind, detail: string): WriteResult => ({
	status: 'failed',
	error: storageError(kind, detail),
});
const repoPath = (dir: string, p: string): string => (dir === '' ? p : `${dir}/${p}`);
const byPath = <T>([a]: [string, T], [b]: [string, T]): number => (a < b ? -1 : a > b ? 1 : 0);
/** Whether a folder on the way to `path` is something else than a folder at the base. */
function folderIsFile(path: string, base: ReadonlyMap<string, Entry>): boolean {
	const parts = path.split('/');
	for (let i = 1; i < parts.length; i++) {
		const e = base.get(parts.slice(0, i).join('/'));
		if (e && e.type !== 'tree') return true;
	}
	return false;
}

const planEntry = (e: Entry): boolean =>
	isFileEntry(e) && isWorkspacePath(e.path) && isPlanFile(e.path);

interface Upload {
	readonly path: string;
	readonly bytes: Uint8Array;
	readonly sha: string;
	readonly mode: '100644' | '100755';
}

/** Whether a path is a plan file, in any case of its suffix. */
const isPlanName = (path: string): boolean => /\.tj[pi]$/i.test(path);

/**
 * The plan files `loc.dir` holds at the tree `root`, sorted, and those of every folder that differs
 * from it only by case, in it or in a folder on its way (`Plans/` beside `plans/`: the two are one
 * folder on a case-insensitive checkout, T15 review L3). Names are relative to `loc.dir` for the
 * folder itself and relative to the repository for the others. Empty when the folder is not there.
 */
async function planNamesAt(
	git: GitObjects,
	loc: GitHubLocation,
	root: string,
	signal?: AbortSignal,
): Promise<WorkspacePath[]> {
	let level: { sha: string; path: string }[] = [{ sha: root, path: '' }];
	for (const seg of loc.dir === '' ? [] : loc.dir.split('/')) {
		const next: { sha: string; path: string }[] = [];
		for (const c of level) {
			const t = await git.tree(loc, c.sha, false, signal);
			for (const e of t.entries) {
				if (e.type === 'tree' && foldPath(e.path) === foldPath(seg)) {
					next.push({ sha: e.sha, path: c.path === '' ? e.path : `${c.path}/${e.path}` });
				} else if (t.truncated) throw fail('too-large', 'github: tree truncated');
			}
		}
		level = next;
	}
	const out: string[] = [];
	for (const c of level) {
		for (const e of await git.files(loc, c.sha, signal)) {
			if (e.type === 'blob' && isPlanName(e.path))
				out.push(c.path === loc.dir ? e.path : `${c.path}/${e.path}`);
		}
	}
	return out.sort();
}

export function createGitHubProvider(o: ProviderOptions): GitHubProvider {
	const { api, auth } = o;
	const git = createGitObjects(api, o.cacheBytes);
	const denied = new Set<string>();
	const who = (loc: GitHubLocation): Who => ({ account: loc.account });
	const params = (loc: GitHubLocation) => ({ owner: loc.owner, repo: loc.repo });
	const opt = (signal?: AbortSignal) => (signal ? { signal } : {});

	async function read(
		loc: GitHubLocation,
		signal?: AbortSignal,
		at?: string,
	): Promise<RemoteSnapshot> {
		const sha = at ?? (await git.head(loc, signal));
		if (sha === null) throw fail('not-found', 'github: no such branch');
		const c = await git.commit(loc, sha, signal);
		const dir = await git.dir(loc, c.tree, signal);
		if (dir === null) throw fail('not-found', 'github: no such folder');
		const plan = (await git.files(loc, dir, signal)).filter(planEntry);
		if (plan.some((e) => e.size === null))
			throw fail('server', 'github: tree entry without a size');
		const problem = planLimitProblem(plan.map((e) => e.size ?? 0));
		if (problem) throw fail('too-large', `github: past the ${problem} limit`);
		const unique = new Map(plan.map((e) => [e.sha, e]));
		const bytes = new Map<string, Uint8Array>();
		await pool([...unique.values()], 4, async (e) => {
			bytes.set(e.sha, await git.blob(loc, e, signal));
		});
		// Two files with the same bytes get an array each, so neither changes the other's.
		const files = new Map<WorkspacePath, Uint8Array>();
		const given = new Set<Uint8Array>();
		for (const [path, e] of plan.map((x) => [x.path, x] as [string, Entry]).sort(byPath)) {
			let b = bytes.get(e.sha) as Uint8Array;
			if (given.has(b)) b = b.slice();
			given.add(b);
			files.set(path, b);
		}
		return { revision: sha, files, author: c.author, at: c.at, parents: c.parents };
	}

	/** The blobs a write uploads: the files whose bytes differ from the base's (module comment). */
	async function uploads(
		req: WriteRequest,
		base: ReadonlyMap<string, Entry>,
	): Promise<Upload[] | WriteResult> {
		const out: Upload[] = [];
		for (const [path, bytes] of [...req.files].sort(byPath)) {
			const b = base.get(path);
			if (b && !isFileEntry(b)) return failed('server', 'github: a written path is not a file');
			const sha = await gitBlobSha(bytes);
			if (b?.sha === sha) continue; // unchanged: not uploaded, not in the tree
			out.push({ path, bytes, sha, mode: b?.mode === '100755' ? '100755' : '100644' });
		}
		return out;
	}

	async function writeOnce(
		loc: GitHubLocation,
		req: WriteRequest,
		signal?: AbortSignal,
	): Promise<WriteResult> {
		if (req.message === null || req.message.trim() === '') {
			return failed('server', 'github: a commit needs a message');
		}
		for (const p of req.files.keys()) {
			if (!isWorkspacePath(p) || !isPlanFile(p)) return failed('server', 'github: not a plan file');
		}
		if (!isSha(req.base)) return failed('server', 'github: the base is not a commit');
		if (req.parents !== undefined && (req.parents.length === 0 || !req.parents.every(isSha))) {
			return failed('server', 'github: the parents are not commits');
		}
		if (req.files.size === 0 && req.parents === undefined) {
			return { status: 'written', revision: req.base };
		}
		let c: CommitInfo;
		try {
			c = await git.commit(loc, req.base, signal);
		} catch (e) {
			if (!isStorageFailure(e) || e.error.kind !== 'not-found') throw e;
			const now = await git.head(loc, signal); // the base is gone: the branch was rewritten
			if (now === null) return failed('not-found', 'github: no such branch');
			// Still the head, yet not found: nothing a pull would change.
			if (now === req.base) return { status: 'failed', error: e.error };
			return { status: 'moved', head: now, commit: null };
		}
		const entries = await git.files(loc, await git.dir(loc, c.tree, signal), signal);
		const sizes = new Map<string, number>();
		for (const e of entries) if (planEntry(e)) sizes.set(e.path, e.size ?? 0);
		for (const [p, b] of req.files) sizes.set(p, b.length);
		const problem = planLimitProblem(sizes.values());
		if (problem) return failed('too-large', `github: past the ${problem} limit`);

		const byPath = new Map(entries.map((e) => [e.path, e]));
		if (req.createOnly && [...req.files.keys()].some((p) => byPath.has(p))) {
			return failed('server', 'github: a written path is already at the base');
		}
		if ([...req.files.keys()].some((p) => folderIsFile(p, byPath))) {
			return failed('server', 'github: a folder of a written path is a file');
		}
		const todo = await uploads(req, byPath);
		if (!Array.isArray(todo)) return todo;
		if (todo.length === 0 && req.parents === undefined) {
			return { status: 'written', revision: req.base };
		}
		await pool(todo, 4, async (t) => {
			const r = await api.call('createBlob', {
				who: who(loc),
				params: params(loc),
				body: { content: bytesToBase64(t.bytes), encoding: 'base64' },
				timeoutMs: BLOB_TIMEOUT_MS,
				...opt(signal),
			});
			if (!r.ok || r.data.sha !== t.sha)
				throw fail('server', 'github: blob stored under another id');
			git.keep(loc, t.sha, t.bytes);
		});
		let tree = c.tree;
		if (todo.length > 0) {
			const entriesOut: GitTreeWrite[] = todo.map((t) => ({
				path: repoPath(loc.dir, t.path),
				mode: t.mode,
				type: 'blob',
				sha: t.sha,
			}));
			const t = await api.call('createTree', {
				who: who(loc),
				params: params(loc),
				body: { base_tree: c.tree, tree: entriesOut },
				...opt(signal),
			});
			if (!t.ok) throw fail('server', 'github: createTree');
			tree = t.data.sha;
		}
		const made = await api.call('createCommit', {
			who: who(loc),
			params: params(loc),
			body: { message: req.message, tree, parents: req.parents ?? [req.base] },
			...opt(signal),
		});
		if (!made.ok) throw fail('server', 'github: createCommit');
		const commit = made.data.sha;
		const update = await api.call('updateRef', {
			who: who(loc),
			params: { ...params(loc), ref: branchRef(loc.branch) },
			body: { sha: commit, force: false },
			allow: [422],
			...opt(signal),
		});
		if (update.ok) {
			git.moved(loc, commit);
			return { status: 'written', revision: commit };
		}
		const now = await git.head(loc, signal);
		if (now === null) return failed('not-found', 'github: no such branch');
		if (now === commit) return { status: 'written', revision: commit };
		if (now !== req.base) {
			// The same write landed already (T7, H2): an earlier attempt whose answer was lost made
			// the head, with this tree on these parents. It is written there, not moved.
			const h = await git.commit(loc, now, signal).catch(() => null);
			const parents = req.parents ?? [req.base];
			const same =
				h !== null &&
				h.tree === tree &&
				h.parents.length === parents.length &&
				h.parents.every((p, i) => p === parents[i]);
			if (same) {
				git.moved(loc, now);
				return { status: 'written', revision: now };
			}
			return { status: 'moved', head: now, commit };
		}
		return failed('server', 'github: updateRef 422');
	}

	async function access(loc: GitHubLocation): Promise<Access> {
		try {
			if (!(await auth.usable(loc.account))) return 'signed-out';
		} catch {
			return 'signed-out';
		}
		return denied.has(git.repoKey(loc)) ? 'denied' : 'granted';
	}

	async function requestAccess(loc: GitHubLocation): Promise<Access> {
		const key = git.repoKey(loc);
		try {
			if ((await auth.token(loc.account)) === null) return 'signed-out';
			const r = await api.call('branches', {
				who: who(loc),
				params: params(loc),
				query: { per_page: '1' },
				allow: [404],
			});
			if (r.ok) denied.delete(key);
			else denied.add(key);
			return r.ok ? 'granted' : 'denied';
		} catch (e) {
			if (isStorageFailure(e) && e.error.kind === 'auth') return 'signed-out';
			if (isStorageFailure(e) && e.error.kind === 'permission') {
				denied.add(key);
				return 'denied';
			}
			return access(loc);
		}
	}

	return {
		kind: 'github',
		access,
		requestAccess,
		head: (loc, signal) => git.head(loc, signal),
		read,
		async write(loc, req, signal) {
			try {
				return await writeOnce(loc, req, signal);
			} catch (e) {
				if (signal?.aborted) throw signal.reason;
				if (isStorageFailure(e)) return { status: 'failed', error: e.error };
				throw e;
			}
		},
		async planNames(loc, signal, at) {
			const sha = at ?? (await git.head(loc, signal));
			if (sha === null) throw fail('not-found', 'github: no such branch');
			const c = await git.commit(loc, sha, signal);
			return planNamesAt(git, loc, c.tree, signal);
		},
	};
}
