// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * A hook for end-to-end tests (T8): `/app?hooks=github` installs `window.__mainspringGitHub`, which
 * drives the GitHub provider and its sign-in from the page as T15's sign-in and repository views
 * and T7's sync will: sign in with a token (kept in IndexedDB), read a plan folder, commit. Text
 * crosses as UTF-8 through the codec. It does nothing a person could not do with those views, and
 * it has no relay of its own: the device flow is there only in a build configured with one
 * (config.ts). Without the parameter nothing is installed, and this module is never fetched.
 */
import { decodePlanFile, encodePlanFile } from '../codec';
import type { AccountInfo } from '../store-types';
import type { Access, GitHubLocation, WriteResult } from '../types';
import type { TokenSignIn } from './auth';
import type { GitHubClient } from './github-client';
import { githubClient } from './github-shared';
import type { PlanFolder } from './listing';

export const GITHUB_HOOK_KEY = '__mainspringGitHub';

export interface HookSnapshot {
	readonly revision: string;
	readonly files: Readonly<Record<string, string>>;
	readonly author: string | null;
	readonly at: number | null;
}

export interface GitHubHook {
	/** Whether the device flow could start in this build. */
	readonly deviceFlow: boolean;
	signInWithToken(token: string, keep?: 'device' | 'session'): Promise<TokenSignIn>;
	accounts(): Promise<readonly AccountInfo[]>;
	signOut(account: string): Promise<void>;
	access(loc: GitHubLocation): Promise<Access>;
	requestAccess(loc: GitHubLocation): Promise<Access>;
	head(loc: GitHubLocation): Promise<string | null>;
	read(loc: GitHubLocation): Promise<HookSnapshot>;
	write(
		loc: GitHubLocation,
		base: string,
		files: Readonly<Record<string, string>>,
		message: string,
	): Promise<WriteResult>;
	planFolders(account: string, owner: string, repo: string, branch: string): Promise<PlanFolder[]>;
}

/** Installs the hook in `doc`'s window; returns the uninstall. */
export function installGitHubHook(
	doc: Document = document,
	gh: GitHubClient = githubClient(),
): () => void {
	const hook: GitHubHook = {
		deviceFlow: gh.auth.deviceFlow,
		signInWithToken: (token, keep = 'device') => gh.auth.signInWithToken(token, { keep }),
		accounts: () => gh.auth.accounts(),
		signOut: (account) => gh.auth.signOut(account),
		access: (loc) => gh.provider.access(loc),
		requestAccess: (loc) => gh.provider.requestAccess(loc),
		head: (loc) => gh.provider.head(loc),
		async read(loc) {
			const s = await gh.provider.read(loc);
			const files: Record<string, string> = {};
			for (const [p, b] of s.files) files[p] = decodePlanFile(b).text;
			return { revision: s.revision, files, author: s.author, at: s.at };
		},
		write: (loc, base, files, message) =>
			gh.provider.write(loc, {
				base,
				files: new Map(Object.entries(files).map(([p, t]) => [p, encodePlanFile(t)])),
				message,
			}),
		planFolders: (account, owner, repo, branch) =>
			gh.listing.planFolders(account, owner, repo, branch),
	};
	const win = doc.defaultView as (Window & { [GITHUB_HOOK_KEY]?: GitHubHook }) | null;
	if (win) win[GITHUB_HOOK_KEY] = hook;
	return () => {
		if (win && win[GITHUB_HOOK_KEY] === hook) delete win[GITHUB_HOOK_KEY];
	};
}
