// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Signing in to GitHub, as the sign-in sheet holds it (phase-4.md 7.3, 10.1, 11.1, 18.2; T15): the
 * accounts signed in on this device, the GitHub App's device flow where the build has a relay
 * (`client.app`, T10; without one only the token is offered), "Use a token instead", and Sign out.
 * Runes, so that the component (components/storage/GitHubSignIn.svelte) only draws them and this is
 * tested without a page, against the fake GitHub. Part of the sheet's lazy chunk.
 *
 * - **The token** is typed into a field the component empties at once (`withToken` takes it as an
 *   argument and keeps it nowhere): it is never in this state, in a problem, in a log or in a
 *   message. It goes to `auth.signInWithToken`, which stores it in IndexedDB (or in memory for a
 *   session-only sign-in) and checks it with the write probe (token-sign-in.ts). What was wrong with
 *   it is data (`SignInProblem`), worded by strings-github.ts.
 * - **The device flow** shows the code from the relay, which the person enters at github.com/login/device,
 *   and polls until GitHub says yes, no or too late (device-flow.ts). It is cancelled by Cancel, by
 *   going back and by closing the sheet; a flow that ended (expired, denied, failed) offers a new code.
 * - **The web flow** (phase-4.md 45), where the relay holds the client secret (`web`): "Sign in with GitHub"
 *   leaves for GitHub's page (`begin`), and the app starts again when GitHub sends the person back
 *   (sign-in-return.ts); `finishWeb` then exchanges the code. Without it the button is the device flow,
 *   which stays as "Sign in with a code" for a browser that does not come back.
 * - **Over 400 lines:** the three ways to sign in share one state (busy, the problem, what is cancelled).
 * - **Reconnect** (`expect`): after a revoked or expired token the same account has to sign in again.
 *   A sign-in as another account is kept (it is valid) but does not reconnect the plan: it says so.
 * - **Offline** nothing here asks GitHub (`offline` problem from the client); the accounts are read
 *   from the device, so Sign out works.
 */
import type { StorageError } from '../storage/types';
import type { AccountInfo } from '../storage/store-types';
import type { GitHubClient } from '../storage/github/github-client';
import type { DeviceFlow, TokenProblem } from '../storage/github/auth';
import { keepPending, type PendingSignIn, type SignInReturn } from './sign-in-return';
import type { RepoChoice } from '../storage/github/listing';
import { isStorageFailure } from '../storage/types';

/** Why a sign-in did not work (strings-github.ts words each). Never holds a token. */
export type SignInProblem =
	| { readonly kind: 'token'; readonly problems: readonly TokenProblem[] }
	| { readonly kind: 'failed'; readonly error: StorageError }
	/** A valid sign-in, but not the account the plan was opened with (Reconnect). */
	| { readonly kind: 'other-account'; readonly login: string }
	| { readonly kind: 'denied' }
	| { readonly kind: 'expired' }
	/** The web flow's answer cannot be used in this browser (sign-in-return.ts), or came too late. */
	| { readonly kind: 'lost' };

/** Which screen of the sign-in is showing. */
export type SignInScreen = 'accounts' | 'choose' | 'device' | 'token' | 'web';

/** What the person sees of a device flow in progress. */
export interface DeviceView {
	/** The code to enter at `uri`. */
	readonly code: string;
	readonly uri: string;
	/** When the code stops working (ms since the epoch). */
	readonly expiresAt: number;
	readonly phase: 'starting' | 'waiting' | 'slow' | 'over';
}

/** An account as the list shows it. */
export interface AccountRow extends AccountInfo {
	/** The stored sign-in works without signing in again (auth.ts `usable`). */
	readonly usable: boolean;
}

export interface SignInDeps {
	readonly client: () => Promise<GitHubClient>;
	/** The sign-in succeeded: the account, and the repositories a token reached (none for the device flow). */
	readonly signedIn: (account: AccountInfo, repos: readonly RepoChoice[] | null) => void;
	/** Reconnect: only this account (its id) reconnects the plan; `repo` is `owner/name`. */
	readonly expect?: { readonly account: string; readonly repo: string };
	/** The web flow: what the sheet is for, to go on with it after GitHub, and how the page leaves. */
	readonly web?: {
		readonly ask: Pick<PendingSignIn, 'mode' | 'location' | 'why'>;
		/** Reconnect: the login to sign in as, when the device still knows it. */
		readonly login: () => string | null;
		/** Goes to GitHub's page once what autosave holds is stored; false when the person stays. */
		readonly leave: (url: string) => Promise<boolean>;
		/** The app's own page, as the GitHub App lists it, and what to come back to. */
		readonly page: () => { readonly uri: string } & Pick<PendingSignIn, 'back' | 'plan' | 'commit'>;
	};
}

export class SignInState {
	accounts = $state.raw<readonly AccountRow[]>([]);
	/** The accounts were read from the device. */
	loaded = $state(false);
	screen = $state<SignInScreen>('choose');
	/** Whether the device flow exists in this build (the relay is configured). */
	deviceFlow = $state(false);
	/** The web flow can be used (the relay holds the client secret); null until the relay answered. */
	web = $state<boolean | null>(null);
	keep = $state<'device' | 'session'>('device');
	busy = $state(false);
	problem = $state.raw<SignInProblem | null>(null);
	device = $state.raw<DeviceView | null>(null);
	/** Repositories a token reaches but can only read: said under the list, never blocking. */
	readOnlyRepos = $state.raw<readonly string[]>([]);
	/** The kind of the sign-in just removed by Sign out, for the note that names what is left on GitHub. */
	signedOut = $state<'app' | 'token' | null>(null);
	/** The device flow, or the token check, was ended by the person: nothing says it failed. */
	#abort: AbortController | null = null;
	#serial = 0;
	/** The page was sent to GitHub (`begin`). */
	#left = false;
	readonly #deps: SignInDeps;

	constructor(deps: SignInDeps) {
		this.#deps = deps;
	}

	/** Reads the accounts and the build's sign-in options; the first screen follows from them. */
	async load(): Promise<void> {
		const serial = ++this.#serial;
		let rows: AccountRow[] = [];
		try {
			const gh = await this.#deps.client();
			this.deviceFlow = gh.auth.deviceFlow;
			if (this.deviceFlow && this.web === null) void this.#askWays(gh);
			rows = await Promise.all(
				(await gh.store.accounts()).map(async (a) => ({
					...a,
					usable: await gh.auth.usable(a.account),
				})),
			);
		} catch (e) {
			if (serial === this.#serial) this.problem = failure(e);
		}
		if (serial !== this.#serial) return;
		this.accounts = this.#deps.expect ? [] : rows;
		this.loaded = true;
		this.screen = this.accounts.length > 0 ? 'accounts' : this.first();
	}

	async #askWays(gh: GitHubClient): Promise<boolean> {
		const web = this.#deps.web !== undefined && (await gh.auth.webFlow());
		// "No" is not kept: the relay may just not have answered (offline).
		this.web = web || null;
		return web;
	}

	/** "Sign in with GitHub": GitHub's page where the relay can finish it, else a code. */
	async begin(): Promise<void> {
		const w = this.#deps.web;
		if (this.busy) return;
		this.busy = true;
		// Reconnect: GitHub would sign in the browser's own account again, unless it asks which.
		const wrong = this.problem?.kind === 'other-account';
		this.problem = null;
		const serial = this.#serial;
		try {
			const gh = await this.#deps.client();
			if (w && (this.web === true || (await this.#askWays(gh)))) {
				const { uri, ...rest } = w.page();
				const login = w.login();
				const s = await gh.auth.startWebFlow({
					redirectUri: uri,
					login,
					choose: this.accounts.length > 0 || wrong || (!!this.#deps.expect && login === null),
				});
				if (serial !== this.#serial) return;
				const kept = keepPending({
					...w.ask,
					...rest,
					state: s.state,
					verifier: s.verifier,
					redirectUri: uri,
					keep: this.keep,
					at: Date.now(),
				});
				if (kept) {
					// Gone to GitHub: the button stays busy until the page goes.
					this.#left = await w.leave(s.url);
					if (!this.#left) this.busy = false;
					return;
				}
			}
		} catch (e) {
			if (serial === this.#serial) {
				this.problem = failure(e);
				this.busy = false;
			}
			return;
		}
		if (serial !== this.#serial) return;
		this.busy = false;
		await this.beginDevice();
	}

	/** The person is here again without GitHub's answer (the browser's Back): the button works again. */
	cameBack(): void {
		if (!this.#left) return;
		this.#left = false;
		this.busy = false;
	}

	/** Back from GitHub's page: exchanges the code, or says why it cannot. */
	async finishWeb(r: SignInReturn): Promise<void> {
		await this.load();
		this.keep = r.pending?.keep ?? 'device';
		if (r.kind !== 'code') {
			this.screen = this.first();
			this.problem = { kind: r.kind === 'denied' ? 'denied' : 'lost' };
			return;
		}
		this.screen = 'web';
		const serial = this.#serial;
		const ask = new AbortController();
		this.#abort = ask;
		try {
			const gh = await this.#deps.client();
			const { verifier, redirectUri, keep } = r.pending;
			const out = await gh.auth.finishWebFlow({
				code: r.code,
				verifier,
				redirectUri,
				keep,
				signal: ask.signal,
			});
			if (serial !== this.#serial || ask.signal.aborted) return;
			if (out.status === 'signed-in') this.#done(out.account, null);
			else if (out.status === 'expired') this.problem = { kind: 'lost' };
			else this.problem = { kind: 'failed', error: out.error };
		} catch (e) {
			if (serial === this.#serial && !ask.signal.aborted) this.problem = failure(e);
		} finally {
			if (this.#abort === ask) this.#abort = null;
			if (this.screen === 'web' && this.problem) this.screen = this.first();
		}
	}

	/** The first sign-in screen when there is no account to continue as. */
	first(): SignInScreen {
		return this.deviceFlow ? 'choose' : 'token';
	}

	/** The screen before this one, or null when there is none. */
	get before(): SignInScreen | null {
		switch (this.screen) {
			case 'accounts':
			case 'web':
				return null;
			case 'choose':
				return this.accounts.length > 0 ? 'accounts' : null;
			case 'device':
				return 'choose';
			case 'token':
				return this.deviceFlow ? 'choose' : this.accounts.length > 0 ? 'accounts' : null;
		}
	}

	/** Whether Back goes somewhere. */
	get canBack(): boolean {
		return this.before !== null;
	}

	/** Back from the device flow or the token form. */
	back(): void {
		const to = this.before;
		if (to === null) return;
		this.stopDevice();
		this.problem = null;
		this.screen = to;
	}

	showToken(): void {
		// Also ends a sign-in still asking the relay: it must not take the page away from the form.
		this.stopDevice();
		this.problem = null;
		this.screen = 'token';
	}

	showAnother(): void {
		this.problem = null;
		this.screen = this.first();
	}

	/**
	 * Signs in with a token. The text is not kept: the caller has emptied its field before asking.
	 * Resolves when the answer is in; the result is on `problem` or goes to `signedIn`.
	 */
	async withToken(token: string): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		this.problem = null;
		const serial = this.#serial;
		const ask = new AbortController();
		this.#abort = ask;
		try {
			const gh = await this.#deps.client();
			const e = this.#deps.expect;
			const r = await gh.auth.signInWithToken(token, {
				keep: this.keep,
				signal: ask.signal,
				...(e ? { repo: e.repo } : {}),
			});
			if (serial !== this.#serial || ask.signal.aborted) return;
			if (r.status === 'refused') this.problem = { kind: 'token', problems: r.problems };
			else if (r.status === 'failed') this.problem = { kind: 'failed', error: r.error };
			else {
				this.readOnlyRepos = r.problems.flatMap((p) => (p.kind === 'read-only' ? p.repos : []));
				this.#done(r.account, r.repos);
			}
		} catch (e) {
			if (serial === this.#serial && !ask.signal.aborted) this.problem = failure(e);
		} finally {
			if (this.#abort === ask) this.#abort = null;
			if (serial === this.#serial) this.busy = false;
		}
	}

	/** Asks the relay for a code and waits for the person to approve it on GitHub. */
	async beginDevice(): Promise<void> {
		if (this.busy) return;
		this.stopDevice();
		this.busy = true;
		this.problem = null;
		this.screen = 'device';
		const serial = this.#serial;
		const ask = new AbortController();
		this.#abort = ask;
		this.device = null;
		try {
			const gh = await this.#deps.client();
			const flow: DeviceFlow = await gh.auth.startDeviceFlow(ask.signal);
			if (serial !== this.#serial || ask.signal.aborted) return;
			this.device = {
				code: flow.userCode,
				uri: flow.verificationUri,
				expiresAt: flow.expiresAt,
				phase: 'waiting',
			};
			this.busy = false;
			const out = await flow.wait({
				keep: this.keep,
				signal: ask.signal,
				onState: (s) => {
					if (this.device && serial === this.#serial) {
						this.device = { ...this.device, phase: s === 'slow-down' ? 'slow' : 'waiting' };
					}
				},
			});
			if (serial !== this.#serial || ask.signal.aborted) return;
			switch (out.status) {
				case 'signed-in':
					this.#done(out.account, null);
					return;
				case 'expired':
					this.problem = { kind: 'expired' };
					break;
				case 'denied':
					this.problem = { kind: 'denied' };
					break;
				case 'failed':
					this.problem = { kind: 'failed', error: out.error };
					break;
			}
			if (this.device) this.device = { ...this.device, phase: 'over' };
		} catch (e) {
			if (serial === this.#serial && !ask.signal.aborted) {
				this.problem = failure(e);
				this.device = null;
				this.screen = 'choose';
			}
		} finally {
			if (this.#abort === ask) this.#abort = null;
			if (serial === this.#serial) this.busy = false;
		}
	}

	/** Ends a device flow that is waiting (Cancel, Back, the sheet closing). */
	stopDevice(): void {
		this.#abort?.abort();
		this.#abort = null;
		this.#serial++;
		this.device = null;
		this.busy = false;
	}

	/** Deletes the account's sign-in from this device. */
	async signOut(account: string): Promise<void> {
		try {
			const gh = await this.#deps.client();
			const kind = this.accounts.find((a) => a.account === account)?.kind ?? null;
			await gh.auth.signOut(account);
			this.signedOut = kind;
			this.accounts = this.accounts.filter((a) => a.account !== account);
			if (this.accounts.length === 0 && this.screen === 'accounts') this.screen = this.first();
		} catch (e) {
			this.problem = failure(e);
		}
	}

	dispose(): void {
		this.stopDevice();
	}

	#done(account: AccountInfo, repos: readonly RepoChoice[] | null): void {
		const e = this.#deps.expect;
		if (e && account.account !== e.account) {
			this.problem = { kind: 'other-account', login: account.login };
			if (this.screen === 'device') this.screen = 'choose';
			return;
		}
		this.problem = null;
		this.#deps.signedIn(account, repos);
	}
}

/** A thrown failure as a problem; anything that is not a storage failure is a server failure. */
function failure(e: unknown): SignInProblem {
	if (isStorageFailure(e)) return { kind: 'failed', error: e.error };
	return { kind: 'failed', error: { kind: 'server', retryAfterMs: null, detail: 'sign-in' } };
}
