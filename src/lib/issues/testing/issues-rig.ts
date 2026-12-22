// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The issues adapter's tests on the fake GitHub: a signed-in `octo` with a repository `octo/plans`, and
 * the adapter over that client's calls (storage/testing/github-rig.ts).
 */
import type { TokenRecord } from '../../../../tests/fakes/github';
import {
	githubRig,
	TOKEN,
	type GitHubRig,
	type RigOptions,
} from '../../storage/testing/github-rig';
import { createGitHubIssues } from '../github';
import type { IssueHost, IssueRef } from '../types';

export const REPO = 'octo/plans';
export const ref = (number: number): IssueRef => ({ host: 'github', repo: REPO, number });

export interface IssuesRig extends GitHubRig {
	readonly host: IssueHost;
	readonly account: string;
	/** Changes what the token may do from here on (a sign-in needs one that can write). */
	may(o: Partial<Pick<TokenRecord, 'contents' | 'issues'>>): void;
}

export async function issuesRig(
	o: RigOptions & { readonly public?: boolean } = {},
): Promise<IssuesRig> {
	const r = githubRig(o);
	r.gh.seedRepo({
		owner: 'octo',
		name: 'plans',
		private: !o.public,
		files: { 'a.tjp': 'x\n' },
	});
	const account = await r.signIn();
	const host = createGitHubIssues(r.client.api, r.loc(account));
	r.gh.clearRequests();
	r.slept.length = 0;
	const may: IssuesRig['may'] = (now) => void Object.assign(r.gh.tokens.get(TOKEN) ?? {}, now);
	return { ...r, host, account, may };
}

/** The endpoints asked, in order. */
export const asked = (r: GitHubRig): (string | null)[] => r.gh.requests.map((x) => x.endpoint);
