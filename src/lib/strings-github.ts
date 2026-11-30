// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of GitHub sign-in that the provider decides (phase-4.md 10.1, 11.2, 18.2): what a
 * pasted token cannot do, in plain words, naming the permissions to set on GitHub. Loaded with the
 * sign-in view (T15), never by a first load. The view's own copy (buttons, steps, the device code)
 * is T15's and goes here beside it.
 *
 * Notes for T15's copy (T8 review):
 * - A session-only sign-in ends when the page reloads or the tab closes (it is kept in memory
 *   only): say so where it is chosen, e.g. "You will sign in again after a reload".
 * - Choosing session-only for an account that is kept on this device removes the kept sign-in of
 *   that account (credentials.ts), so say that too.
 * - Signing in with a token writes an empty object, reachable from nothing, to one repository to
 *   check that the token may write (token-sign-in.ts): the help page (T25) and the token form say
 *   so in a line.
 * - GitHub may not let the page read which permission a refusal needed, nor a pasted token's
 *   expiry (endpoints.ts, contract notes T8): the words for a `permission` failure are generic
 *   ("This account cannot change this repository"), and an expiry is shown only when known.
 */
import type { TokenProblem } from './storage/github/auth';

/** "a/b", "a/b and c/d", "a/b, c/d and 3 more". */
function names(repos: readonly string[]): string {
	if (repos.length <= 1) return repos[0] ?? '';
	if (repos.length === 2) return `${repos[0]} and ${repos[1]}`;
	if (repos.length === 3) return `${repos[0]}, ${repos[1]} and ${repos[2]}`;
	return `${repos[0]}, ${repos[1]} and ${repos.length - 2} more`;
}

export const githubStrings = {
	/** What to choose when making a fine-grained token (10.1). */
	tokenPermissions:
		'Make a fine-grained token for the repository with your plan, with "Contents" set to "Read and write". GitHub adds "Metadata: Read-only" by itself.',
	/** One sentence per problem (auth.ts `TokenProblem`). */
	tokenProblem(p: TokenProblem): string {
		switch (p.kind) {
			case 'invalid':
				return 'GitHub did not accept this token. Check that it was copied whole and has not expired or been revoked.';
			case 'no-repositories':
				return 'This token cannot reach any repository. On GitHub, edit the token and choose the repository with your plan under "Repository access".';
			case 'read-only':
				return `This token can read ${names(p.repos)} but not change ${p.repos.length === 1 ? 'it' : 'them'}. On GitHub, edit the token and set "Contents" to "Read and write".`;
			case 'not-this-repository':
				return `This token was not given ${p.repo}. On GitHub, edit the token and add it under "Repository access".`;
		}
	},
};
