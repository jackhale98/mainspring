// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Reading a GitHub location's git objects for the provider (provider.ts; phase-4.md 7.3, 7.4;
 * endpoints.ts "Only `dir`" and "Conditional head"), with what may be kept in memory: commits,
 * trees and blob bytes are immutable by SHA, so a pull after a pull fetches only what changed
 * (blobs up to `cacheBytes`, least recently used first out), and each branch head's ETag is kept
 * for the next conditional `ref`. Keys carry the account, so one account never reads what another
 * fetched. No plan text is kept as text.
 */
import { StorageFailure, storageError, type GitHubLocation, type StorageErrorKind } from '../types';
import type { GitHubApi, Who } from './api';
import { base64ToBytes, gitBlobSha } from './bytes';
import { branchRef } from './endpoints';
import { entryOf, type Entry } from './listing';

export interface CommitInfo {
	readonly tree: string;
	/** The parents' SHAs, in order (T7: a write that landed already is told by them). */
	readonly parents: readonly string[];
	readonly author: string | null;
	/** The author date, ms since the epoch. */
	readonly at: number | null;
}

export interface TreeListing {
	readonly truncated: boolean;
	readonly entries: readonly Entry[];
}

export const fail = (kind: StorageErrorKind, detail: string): StorageFailure =>
	new StorageFailure(storageError(kind, detail));

/** Runs `f` over `items`, at most `n` at once; starts no new one after a failure. */
export async function pool<T>(
	items: readonly T[],
	n: number,
	f: (t: T) => Promise<void>,
): Promise<void> {
	let next = 0;
	let stopped = false;
	const run = async (): Promise<void> => {
		while (!stopped && next < items.length) {
			const t = items[next++] as T;
			try {
				await f(t);
			} catch (e) {
				stopped = true;
				throw e;
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
}

/** A `Map` that forgets its least recently used entries past `max` (a count, or a weight). */
export class Lru<V> {
	private readonly map = new Map<string, V>();
	private total = 0;
	constructor(
		private readonly max: number,
		private readonly weight: (v: V) => number = () => 1,
	) {}
	get(k: string): V | undefined {
		const v = this.map.get(k);
		if (v !== undefined) {
			this.map.delete(k);
			this.map.set(k, v);
		}
		return v;
	}
	set(k: string, v: V): void {
		const old = this.map.get(k);
		if (old !== undefined) {
			this.total -= this.weight(old);
			this.map.delete(k);
		}
		if (this.weight(v) > this.max) return;
		this.map.set(k, v);
		this.total += this.weight(v);
		for (const [key, val] of this.map) {
			if (this.total <= this.max) break;
			this.map.delete(key);
			this.total -= this.weight(val);
		}
	}
}

export interface GitObjects {
	/** The branch head's commit SHA, conditionally (module comment); null when there is none. */
	head(loc: GitHubLocation, signal?: AbortSignal): Promise<string | null>;
	/** Records the head a write moved the branch to (its ETag is not known). */
	moved(loc: GitHubLocation, sha: string): void;
	commit(loc: GitHubLocation, sha: string, signal?: AbortSignal): Promise<CommitInfo>;
	tree(
		loc: GitHubLocation,
		sha: string,
		recursive: boolean,
		signal?: AbortSignal,
	): Promise<TreeListing>;
	/**
	 * `loc.dir`'s tree SHA under the root tree `root`, a level at a time; null when absent. Rejects
	 * with `not-found` ("the folder is a file") when a part of it is a file, a link or a submodule.
	 */
	dir(loc: GitHubLocation, root: string, signal?: AbortSignal): Promise<string | null>;
	/** Every entry under a folder's tree (recursive); `too-large` when GitHub truncated it. */
	files(loc: GitHubLocation, dir: string | null, signal?: AbortSignal): Promise<readonly Entry[]>;
	/** A blob's bytes (a copy: the cache keeps its own), checked against the entry's size and git id. */
	blob(loc: GitHubLocation, e: Entry, signal?: AbortSignal): Promise<Uint8Array>;
	/** Keeps the bytes of a blob this page wrote. */
	keep(loc: GitHubLocation, sha: string, bytes: Uint8Array): void;
	repoKey(loc: GitHubLocation): string;
}

const who = (loc: GitHubLocation): Who => ({ account: loc.account });
const params = (loc: GitHubLocation) => ({ owner: loc.owner, repo: loc.repo });
const opt = (signal?: AbortSignal) => (signal ? { signal } : {});
/** Blobs (up to 2 MiB, PLAN_LIMITS) may take longer than metadata on a slow link. */
export const BLOB_TIMEOUT_MS = 120_000;

export function createGitObjects(api: GitHubApi, cacheBytes = 16 * 1024 * 1024): GitObjects {
	const heads = new Map<string, { readonly etag: string | null; readonly sha: string }>();
	const commits = new Lru<CommitInfo>(256);
	const trees = new Lru<TreeListing>(64);
	const blobs = new Lru<Uint8Array>(cacheBytes, (b) => b.length);

	const repoKey = (loc: GitHubLocation): string =>
		`${loc.account}\n${loc.owner.toLowerCase()}/${loc.repo.toLowerCase()}`;
	const headKey = (loc: GitHubLocation): string => `${repoKey(loc)}\n${loc.branch}`;

	const tree: GitObjects['tree'] = async (loc, sha, recursive, signal) => {
		const key = `${repoKey(loc)}@${sha}${recursive ? '/r' : ''}`;
		const hit = trees.get(key);
		if (hit) return hit;
		const r = await api.call('tree', {
			who: who(loc),
			params: { ...params(loc), tree_sha: sha },
			...(recursive ? { query: { recursive: '1' } } : {}),
			...opt(signal),
		});
		if (!r.ok) throw fail('server', 'github: tree');
		const entries: Entry[] = [];
		for (const raw of r.data.tree) {
			const e = entryOf(raw, '');
			if (!e) throw fail('server', 'github: tree answered without the fields it needs');
			entries.push(e);
		}
		const t = { truncated: r.data.truncated, entries };
		trees.set(key, t);
		return t;
	};

	return {
		repoKey,
		async head(loc, signal) {
			const key = headKey(loc);
			const prev = heads.get(key);
			const r = await api.call('ref', {
				who: who(loc),
				params: { ...params(loc), ref: branchRef(loc.branch) },
				etag: prev?.etag ?? null,
				fresh: true,
				allow: [304, 404, 409],
				...opt(signal),
			});
			if (r.status === 304 && prev) return prev.sha;
			if (!r.ok) {
				heads.delete(key);
				if (r.status === 304) throw fail('server', 'github: ref 304 without a head held');
				return null;
			}
			const sha = r.data.object.sha;
			heads.set(key, { etag: r.headers.get('etag'), sha });
			return sha;
		},
		moved(loc, sha) {
			heads.set(headKey(loc), { etag: null, sha });
		},
		async commit(loc, sha, signal) {
			const key = `${repoKey(loc)}@${sha}`;
			const hit = commits.get(key);
			if (hit) return hit;
			const r = await api.call('commit', {
				who: who(loc),
				params: { ...params(loc), commit_sha: sha },
				...opt(signal),
			});
			if (!r.ok) throw fail('server', 'github: commit');
			const name = r.data.author?.name;
			const at = Date.parse(r.data.author?.date ?? '');
			const info: CommitInfo = {
				tree: r.data.tree.sha,
				parents: r.data.parents.map((p) => p.sha),
				author: typeof name === 'string' ? name : null,
				at: Number.isNaN(at) ? null : at,
			};
			commits.set(key, info);
			return info;
		},
		tree,
		async dir(loc, root, signal) {
			let cur = root;
			for (const seg of loc.dir === '' ? [] : loc.dir.split('/')) {
				const t = await tree(loc, cur, false, signal);
				const e = t.entries.find((x) => x.path === seg);
				if (!e) {
					if (t.truncated) throw fail('too-large', 'github: tree truncated');
					return null;
				}
				// Refused here, not left to GitHub: nothing is uploaded for a folder that cannot be.
				if (e.type !== 'tree') throw fail('not-found', 'github: the folder is a file');
				cur = e.sha;
			}
			return cur;
		},
		async files(loc, dir, signal) {
			if (dir === null) return [];
			const t = await tree(loc, dir, true, signal);
			if (t.truncated) throw fail('too-large', 'github: tree truncated');
			return t.entries;
		},
		async blob(loc, e, signal) {
			const key = `${repoKey(loc)}@${e.sha}`;
			const hit = blobs.get(key);
			if (hit) return hit.slice();
			const r = await api.call('blob', {
				who: who(loc),
				params: { ...params(loc), file_sha: e.sha },
				timeoutMs: BLOB_TIMEOUT_MS,
				...opt(signal),
			});
			if (!r.ok) throw fail('server', 'github: blob');
			const bytes = r.data.encoding === 'base64' ? base64ToBytes(r.data.content) : null;
			if (!bytes) throw fail('server', 'github: blob not in base64');
			if (bytes.length !== e.size || (await gitBlobSha(bytes)) !== e.sha) {
				throw fail('server', 'github: blob does not match its id');
			}
			blobs.set(key, bytes.slice());
			return bytes;
		},
		keep(loc, sha, bytes) {
			blobs.set(`${repoKey(loc)}@${sha}`, bytes.slice());
		},
	};
}
