// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What "Open from GitHub" picks from (phase-4.md 7.3, 11.1, 18.22): the repositories an account
 * reaches (the app's installations and their repositories, or a token's repositories), a
 * repository's branches, and the folders of a branch that hold a `.tjp` file. Lazy, with the
 * provider. Every method rejects with `StorageFailure` (api.ts).
 *
 * - **Repositories.** With the GitHub App: every installation (one per account that installed
 *   it), then each one's repositories. With a token: `GET /user/repos`, which lists only what the
 *   token was given. `canWrite` is GitHub's `permissions.push` when it says, else null: a hint
 *   only, likely the user's role rather than a fine-grained token's Contents permission (sign-in
 *   decides with a probe, token-sign-in.ts; verify on the real GitHub at T10).
 * - **An installation's account** is its `login`, or its `slug` where GitHub sends no login (an
 *   enterprise installation; schemas.ts, contract notes T8).
 * - **Plan folders.** The branch head's whole tree (`recursive=1`); a listing GitHub truncated is
 *   walked again a folder at a time, each subfolder with `recursive=1`, so a big repository still
 *   lists every plan folder. A folder whose own entries are truncated (over 100,000), or a walk past
 *   `MAX_TREE_CALLS` requests, is `too-large`. A plan folder is the folder of a `.tjp` file (7.4);
 *   `plans` are its `.tjp` names, which "which plan?" asks about (18.22). An empty repository has
 *   none; a branch that is not there is `not-found`.
 */
import { dirname, basename, isProjectFile, isWorkspacePath } from '../../workspace/paths';
import type { CredentialStore } from '../store-types';
import { StorageFailure, storageError } from '../types';
import type { GitHubApi, Who } from './api';
import { branchRef } from './endpoints';
import { isSha } from './errors';

export interface RepoChoice {
	readonly owner: string;
	readonly name: string;
	/** `owner/name`. */
	readonly fullName: string;
	readonly defaultBranch: string;
	readonly private: boolean;
	/**
	 * GitHub's `permissions.push`, a hint (module comment): false means the account cannot write;
	 * true may still be a token that can only read. Null when GitHub did not say.
	 */
	readonly canWrite: boolean | null;
	/** Archived: read-only for everyone, whatever `canWrite` says. */
	readonly archived: boolean;
}

export interface InstallationChoice {
	readonly id: number;
	/** The account that installed the app (module comment). */
	readonly account: string;
	readonly selection: 'all' | 'selected';
	readonly permissions: Readonly<Record<string, string>>;
}

export interface BranchChoice {
	readonly name: string;
	readonly sha: string;
}

export interface PlanFolder {
	/** '' for the repository's root, else a workspace path. */
	readonly dir: string;
	/** The `.tjp` files directly in it, sorted. */
	readonly plans: readonly string[];
}

export interface GitHubListing {
	installations(account: string, signal?: AbortSignal): Promise<InstallationChoice[]>;
	installationRepos(account: string, id: number, signal?: AbortSignal): Promise<RepoChoice[]>;
	userRepos(account: string, signal?: AbortSignal): Promise<RepoChoice[]>;
	/** The app's repositories over every installation, or a token's; sorted by full name. */
	repos(account: string, signal?: AbortSignal): Promise<RepoChoice[]>;
	branches(
		account: string,
		owner: string,
		repo: string,
		signal?: AbortSignal,
	): Promise<BranchChoice[]>;
	planFolders(
		account: string,
		owner: string,
		repo: string,
		branch: string,
		signal?: AbortSignal,
	): Promise<PlanFolder[]>;
}

/** The most tree requests one listing makes (module comment). */
export const MAX_TREE_CALLS = 200;

const rec = (v: unknown): Record<string, unknown> | null =>
	typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** A repository of a list as a choice; null for one that lacks what a choice needs. */
export function repoChoice(v: unknown): RepoChoice | null {
	const r = rec(v);
	const owner = rec(r?.['owner'])?.['login'];
	const name = r?.['name'];
	const branch = r?.['default_branch'];
	if (typeof owner !== 'string' || typeof name !== 'string' || typeof branch !== 'string')
		return null;
	const push = rec(r?.['permissions'])?.['push'];
	return {
		owner,
		name,
		fullName: `${owner}/${name}`,
		defaultBranch: branch,
		private: r?.['private'] === true,
		canWrite: typeof push === 'boolean' ? push : null,
		archived: r?.['archived'] === true,
	};
}

function installationChoice(v: unknown): InstallationChoice | null {
	const i = rec(v);
	const id = i?.['id'];
	const acc = rec(i?.['account']);
	const login = acc?.['login'] ?? acc?.['slug'] ?? acc?.['name'];
	if (typeof id !== 'number' || typeof login !== 'string') return null;
	const perms: Record<string, string> = {};
	for (const [k, p] of Object.entries(rec(i?.['permissions']) ?? {})) {
		if (typeof p === 'string') perms[k] = p;
	}
	return {
		id,
		account: login,
		selection: i?.['repository_selection'] === 'selected' ? 'selected' : 'all',
		permissions: perms,
	};
}

const byName = (a: RepoChoice, b: RepoChoice): number =>
	a.fullName.toLowerCase().localeCompare(b.fullName.toLowerCase());

function keep<T>(xs: readonly (T | null)[]): T[] {
	return xs.filter((x): x is T => x !== null);
}

/** A tree entry as the provider and the listing read it (its path from the tree listed). */
export interface Entry {
	readonly path: string;
	readonly mode: string;
	readonly type: string;
	readonly sha: string;
	readonly size: number | null;
}

/** One entry of a tree listing, its path under `prefix`; null for one that lacks a field. */
export function entryOf(v: unknown, prefix: string): Entry | null {
	const e = rec(v);
	const path = e?.['path'];
	const sha = e?.['sha'];
	if (typeof path !== 'string' || !isSha(sha) || typeof e?.['mode'] !== 'string') return null;
	const size = e['size'];
	return {
		path: prefix + path,
		mode: e['mode'],
		type: typeof e['type'] === 'string' ? e['type'] : '',
		sha,
		size: typeof size === 'number' ? size : null,
	};
}

/** A regular file (not a link, a submodule or a folder). */
export const isFileEntry = (e: { readonly type: string; readonly mode: string }): boolean =>
	e.type === 'blob' && (e.mode === '100644' || e.mode === '100755');

/**
 * Every entry under tree `sha`, by path from it, walking subtrees when GitHub truncates a
 * recursive listing (module comment). Rejects with `too-large` past `MAX_TREE_CALLS`.
 */
export async function walkTree(
	api: GitHubApi,
	who: Who,
	owner: string,
	repo: string,
	sha: string,
	signal?: AbortSignal,
): Promise<Entry[]> {
	let calls = 0;
	const tree = async (t: string, recursive: boolean) => {
		if (++calls > MAX_TREE_CALLS) {
			throw new StorageFailure(storageError('too-large', 'github: tree walk'));
		}
		const r = await api.call('tree', {
			who,
			params: { owner, repo, tree_sha: t },
			...(recursive ? { query: { recursive: '1' } } : {}),
			...(signal ? { signal } : {}),
		});
		if (!r.ok) throw new StorageFailure(storageError('server', 'github: tree'));
		return r.data;
	};
	const walk = async (t: string, prefix: string): Promise<Entry[]> => {
		const all = await tree(t, true);
		if (!all.truncated) return keep(all.tree.map((e) => entryOf(e, prefix)));
		const top = await tree(t, false);
		if (top.truncated)
			throw new StorageFailure(storageError('too-large', 'github: tree truncated'));
		const out: Entry[] = [];
		for (const raw of top.tree) {
			const e = entryOf(raw, prefix);
			if (!e) continue;
			out.push(e);
			if (e.type === 'tree') out.push(...(await walk(e.sha, `${e.path}/`)));
		}
		return out;
	};
	return walk(sha, '');
}

export function createGitHubListing(
	api: GitHubApi,
	store: Pick<CredentialStore, 'get'>,
): GitHubListing {
	const who = (account: string): Who => ({ account });
	const opt = (signal?: AbortSignal) => (signal ? { signal } : {});

	const installations: GitHubListing['installations'] = async (account, signal) =>
		keep(
			await api.list('installations', { who: who(account), params: {}, ...opt(signal) }, (d) =>
				d.installations.map(installationChoice),
			),
		);
	const installationRepos: GitHubListing['installationRepos'] = async (account, id, signal) =>
		keep(
			await api.list(
				'installationRepos',
				{ who: who(account), params: { installation_id: String(id) }, ...opt(signal) },
				(d) => d.repositories.map(repoChoice),
			),
		).sort(byName);
	const userRepos: GitHubListing['userRepos'] = async (account, signal) =>
		keep(
			await api.list('userRepos', { who: who(account), params: {}, ...opt(signal) }, (d) =>
				d.map(repoChoice),
			),
		).sort(byName);

	return {
		installations,
		installationRepos,
		userRepos,
		async repos(account, signal) {
			const c = await store.get(account);
			if (!c) throw new StorageFailure(storageError('auth', 'github: signed out'));
			if (c.kind === 'token') return userRepos(account, signal);
			const seen = new Map<string, RepoChoice>();
			for (const i of await installations(account, signal)) {
				for (const r of await installationRepos(account, i.id, signal)) {
					seen.set(r.fullName.toLowerCase(), r);
				}
			}
			return [...seen.values()].sort(byName);
		},
		async branches(account, owner, repo, signal) {
			return keep(
				await api.list(
					'branches',
					{ who: who(account), params: { owner, repo }, ...opt(signal) },
					(d) =>
						d.map((b) =>
							typeof b.name === 'string' && isSha(b.commit?.sha)
								? { name: b.name, sha: b.commit.sha }
								: null,
						),
				),
			);
		},
		async planFolders(account, owner, repo, branch, signal) {
			const head = await api.call('ref', {
				who: who(account),
				params: { owner, repo, ref: branchRef(branch) },
				fresh: true,
				allow: [409],
				...opt(signal),
			});
			if (!head.ok) return []; // 409: an empty repository has no plan.
			const entries = await walkTree(api, who(account), owner, repo, head.data.object.sha, signal);
			const folders = new Map<string, string[]>();
			for (const e of entries) {
				if (!isFileEntry(e) || !isWorkspacePath(e.path) || !isProjectFile(e.path)) continue;
				const dir = dirname(e.path);
				folders.set(dir, [...(folders.get(dir) ?? []), basename(e.path)]);
			}
			return [...folders]
				.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
				.map(([dir, plans]) => ({ dir, plans: plans.sort() }));
		},
	};
}
