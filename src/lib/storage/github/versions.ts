// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * A plan's past versions and new branches on GitHub (phase-4.md 44, T42; ADR-0019, amendment
 * 2026-12-22). Lazy, with the provider; every method rejects with `StorageFailure` (api.ts).
 *
 * - **Versions** (`list`) are the commits that touched the plan's folder, from a commit back, newest
 *   first, a page at a time. A version's files are read with the provider's `read(loc, signal, sha)`.
 * - **A new branch** (`createBranch`) points at a commit the repository has; no branch is moved. The
 *   name is looked up first: taken is `exists`. A 422 after that is a name that was taken meanwhile
 *   (`exists`), a refusal of GitHub's (`server`), or our own request sent twice because its first
 *   answer was lost: the branch is then at the commit asked for, and it is `made`.
 */
import { StorageFailure, storageError, type GitHubLocation } from '../types';
import type { GitHubApi } from './api';
import { branchRef } from './endpoints';
import { isSha } from './errors';

/** One commit that touched the plan's folder. */
export interface PlanVersion {
	readonly sha: string;
	/** The commit message, whole: its first line is the subject. */
	readonly message: string;
	readonly author: string | null;
	/** When it was made, ms since the epoch. */
	readonly at: number | null;
	readonly parents: readonly string[];
}

export interface VersionPage {
	readonly versions: readonly PlanVersion[];
	/** Older ones follow: ask for the next page. */
	readonly more: boolean;
}

export interface GitHubVersions {
	/** Page `page` (from 1) of the versions of `loc`'s folder, from commit `from` back. */
	list(loc: GitHubLocation, from: string, page: number, signal?: AbortSignal): Promise<VersionPage>;
	/** Makes `branch` at commit `at` in `loc`'s repository; `exists` when the name is taken. */
	createBranch(
		loc: GitHubLocation,
		branch: string,
		at: string,
		signal?: AbortSignal,
	): Promise<'made' | 'exists'>;
}

/** Versions per page. */
export const VERSIONS_PAGE = 30;

export function createGitHubVersions(api: GitHubApi): GitHubVersions {
	const base = (loc: GitHubLocation, signal?: AbortSignal) => ({
		who: { account: loc.account },
		params: { owner: loc.owner, repo: loc.repo },
		...(signal ? { signal } : {}),
	});
	const headOf = async (loc: GitHubLocation, branch: string, signal?: AbortSignal) => {
		const b = base(loc, signal);
		const r = await api.call('ref', {
			...b,
			params: { ...b.params, ref: branchRef(branch) },
			fresh: true,
			allow: [404],
		});
		return r.ok ? r.data.object.sha : null;
	};
	return {
		async list(loc, from, page, signal) {
			const r = await api.call('commits', {
				...base(loc, signal),
				query: {
					sha: from,
					...(loc.dir === '' ? {} : { path: loc.dir }),
					per_page: String(VERSIONS_PAGE),
					page: String(page),
				},
			});
			if (!r.ok) throw new StorageFailure(storageError('server', 'github: commits'));
			const versions = r.data.flatMap((c): PlanVersion[] => {
				if (!isSha(c?.sha) || typeof c.commit?.message !== 'string') return [];
				const at = Date.parse(c.commit.author?.date ?? '');
				return [
					{
						sha: c.sha,
						message: c.commit.message,
						author: c.commit.author?.name ?? null,
						at: Number.isNaN(at) ? null : at,
						parents: (c.parents ?? []).map((p) => p.sha).filter(isSha),
					},
				];
			});
			return { versions, more: r.data.length === VERSIONS_PAGE };
		},
		async createBranch(loc, branch, at, signal) {
			if ((await headOf(loc, branch, signal)) !== null) return 'exists';
			const r = await api.call('createRef', {
				...base(loc, signal),
				body: { ref: `refs/${branchRef(branch)}`, sha: at },
				allow: [422],
			});
			if (r.ok) return 'made';
			const now = await headOf(loc, branch, signal);
			if (now === null) throw new StorageFailure(storageError('server', 'github: createRef 422'));
			return now === at ? 'made' : 'exists';
		},
	};
}
