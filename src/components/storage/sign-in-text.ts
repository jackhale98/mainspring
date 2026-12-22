// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a sign-in problem says (phase-4.md 7.3, 10.1; T15): the sentence for each `SignInProblem` of
 * state/github-signin.svelte.ts, in the words of strings-github.ts. Never a token, a code or a detail.
 */
import type { SignInProblem } from '../../lib/state/github-signin.svelte';
import { githubStrings as G } from '../../lib/strings-github';

export function problemText(p: SignInProblem): string {
	const S = G.signIn;
	switch (p.kind) {
		case 'token':
			return p.problems.map((x) => G.tokenProblem(x)).join(' ');
		case 'failed':
			return G.failure(p.error);
		case 'other-account':
			return S.otherAccount(p.login);
		case 'denied':
			return S.device.denied;
		case 'expired':
			return S.device.expired;
		case 'lost':
			return S.choose.lost;
	}
}
