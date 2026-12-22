// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Coming back from GitHub's sign-in page (phase-4.md 45; storage/github/web-flow.ts): what this tab
 * keeps while the person is there, and the first thing the app does when GitHub sends them back. In the
 * first load, so it is small; the exchange is the GitHub sheet's (lazy).
 *
 * - **Kept in `sessionStorage`:** the state and the verifier of one sign-in (neither is a token, and both
 *   are worthless once used), what the sheet was asked to do and the address the person left. It is
 *   removed as it is read, so an answer works once, and it is too old after `MAX_AGE_MS`.
 * - **The address bar.** GitHub's `code` and `state` are taken out of the address before anything else
 *   runs, so they are in no history entry, no reload and no referrer.
 * - **An answer that is not ours** (another `state`, or nothing kept here: the page came back in another
 *   browser) carries no code on: the sheet says so and offers to try again.
 * - **The same plan.** The app opens the plan the person left, not the one opened last (another tab's);
 *   saving and Reconnect go on only with that plan (`resumeSignIn`).
 */
import type { GitHubLocation } from '../storage/types';
import type { GitHubAsk } from './github-ask';

const KEY = 'mainspring:github-sign-in';
/** GitHub's code lasts 10 minutes; signing in there with a second factor may take a few before it. */
export const MAX_AGE_MS = 30 * 60_000;

export interface PendingSignIn {
	readonly state: string;
	readonly verifier: string;
	readonly redirectUri: string;
	readonly keep: 'device' | 'session';
	readonly mode: 'open' | 'save' | 'reconnect';
	/** Reconnect: the plan's location. */
	readonly location: GitHubLocation | null;
	/** Reconnect: signed out, or shut out of the repository. */
	readonly why?: 'signed-out' | 'denied';
	/** The plan that was open (its key): another tab may have opened another one since. */
	readonly plan: string;
	/** Reconnect from the Commit sheet: the message typed there (`''`: none), to open it again with. */
	readonly commit?: string;
	/** The query of the address to go back to (`''` or `?…`). */
	readonly back: string;
	readonly at: number;
}

export type SignInReturn =
	| { readonly kind: 'code'; readonly code: string; readonly pending: PendingSignIn }
	| { readonly kind: 'denied'; readonly pending: PendingSignIn }
	/** GitHub's answer cannot be used here (module comment); what was asked, when that is known. */
	| { readonly kind: 'lost'; readonly pending: PendingSignIn | null };

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Keeps the sign-in; false when this browser keeps nothing (then the code has to be used). */
export function keepPending(p: PendingSignIn, store: () => Store = () => sessionStorage): boolean {
	try {
		store().setItem(KEY, JSON.stringify(p));
		return true;
	} catch {
		return false;
	}
}

function take(store: () => Store): PendingSignIn | null {
	try {
		const s = store();
		const text = s.getItem(KEY);
		s.removeItem(KEY);
		return text === null ? null : (JSON.parse(text) as PendingSignIn);
	} catch {
		return null;
	}
}

export interface ReturnEnv {
	readonly url: string;
	/** Replaces the address shown (`history.replaceState`). */
	readonly replace: (url: string) => void;
	readonly store?: () => Store;
	readonly now?: () => number;
}

/** What GitHub sent the person back with, taken out of the address; null for an ordinary start. */
export function takeSignInReturn(e: ReturnEnv): SignInReturn | null {
	const u = new URL(e.url);
	const q = u.searchParams;
	const code = q.get('code');
	const error = q.get('error');
	if (q.get('state') === null || (code === null && error === null)) return null;
	const kept = take(e.store ?? (() => sessionStorage));
	const age = kept ? (e.now ?? Date.now)() - kept.at : 0;
	e.replace(u.pathname + (kept?.back ?? '') + u.hash);
	if (!kept || kept.state !== q.get('state') || age < 0 || age > MAX_AGE_MS)
		return { kind: 'lost', pending: kept };
	if (code) return { kind: 'code', code, pending: kept };
	return { kind: error === 'access_denied' ? 'denied' : 'lost', pending: kept };
}

/** What `resumeSignIn` needs of the app. */
export interface ResumeApp {
	readonly planKey: string;
	readonly sync: { reconnect(signIn?: boolean): Promise<unknown> } | null;
	githubAsk: GitHubAsk | null;
	commitOpen: boolean;
	commitText: string | null;
}

/**
 * The GitHub sheet goes on where it was, once a plan is open. False when saving or Reconnect was about a
 * plan that is not the one open now: neither may touch another plan.
 */
export function resumeSignIn(app: ResumeApp, returned: SignInReturn): boolean {
	const p = returned.pending;
	const mode = p?.mode ?? 'open';
	if (p && mode !== 'open' && p.plan !== app.planKey) return false;
	app.githubAsk = {
		mode,
		...(p?.location ? { location: p.location } : {}),
		...(p?.why ? { why: p.why } : {}),
		returned,
		// Reconnect: the plan's sync found no sign-in when it started, and asks for access again, once.
		done: (ok) => {
			if (mode !== 'reconnect') return;
			void (async () => {
				if (ok) await app.sync?.reconnect(false);
				if (p?.commit === undefined || p.plan !== app.planKey) return;
				app.commitText = p.commit;
				app.commitOpen = true;
			})();
		},
	};
	return true;
}
