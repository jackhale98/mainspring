// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The GitHub sheet's one flow (phase-4.md 7.3, 11.1, 18.22, 29; T15): sign in (github-signin.svelte.ts),
 * pick a repository, a branch and a folder (github-pick.svelte.ts), and open or save there; or, for
 * Reconnect, sign in again as the account the plan was opened with. The steps are derived from what
 * has been done, so the person can go back to any of them:
 *
 *   sign-in  ->  repos  ->  place  ->  working  (->  plan, when the folder holds several plans)
 *
 * - **Modes.** `open` and `save` go through all of them. `reconnect` is the sign-in alone: when the
 *   plan's account signs in, the controller that asked (sync/controller.svelte.ts `reconnect`) is
 *   told (`GitHubAsk.done(true)`) and goes on with its own sync.
 * - **Closing** answers the ask (`done(false)` unless the work was done) and ends what is in flight.
 * - **Offline** is `online()` false: the sheet says so at the top and the lists load again when the
 *   connection returns (`retry`); nothing here refuses to start, since the client answers `offline`.
 */
import type { GitHubClient } from '../storage/github/github-client';
import type { AccountInfo } from '../storage/store-types';
import type { GitHubLocation } from '../storage/types';
import { githubStrings as G } from '../strings-github';
import { PickState, type PickApp } from './github-pick.svelte';
import { SignInState, type SignInDeps } from './github-signin.svelte';
import type { GitHubAsk } from './github-ask';

export type FlowStep = 'sign-in' | 'repos' | 'place' | 'working' | 'plan';

export interface FlowDeps {
	readonly app: PickApp & { readonly edits: { say(message: string): void } | null };
	readonly client: () => Promise<GitHubClient>;
	/** Leaving for GitHub's sign-in page (github-signin.svelte.ts `SignInDeps.web`). */
	readonly web?: Pick<NonNullable<SignInDeps['web']>, 'leave' | 'page'>;
}

export class GitHubFlow {
	readonly mode: GitHubAsk['mode'];
	readonly sign: SignInState;
	readonly pick: PickState;
	/** Reconnect: the login of the account that must sign in again, when the device still knows it. */
	reconnectLogin = $state<string | null>(null);
	/** The account picked or signed in. */
	account = $state.raw<AccountInfo | null>(null);
	readonly #ask: GitHubAsk;
	readonly #deps: FlowDeps;
	#finished = false;

	constructor(ask: GitHubAsk, deps: FlowDeps, onclose: () => void) {
		this.#ask = ask;
		this.#deps = deps;
		this.mode = ask.mode;
		this.#onclose = onclose;
		const loc = ask.location;
		this.sign = new SignInState({
			client: deps.client,
			signedIn: (a, repos) => this.#signedIn(a, repos),
			...(ask.mode === 'reconnect' && loc
				? { expect: { account: loc.account, repo: `${loc.owner}/${loc.repo}` } }
				: {}),
			...(deps.web
				? {
						web: {
							...deps.web,
							ask: { mode: ask.mode, location: loc ?? null, ...(ask.why ? { why: ask.why } : {}) },
							login: () => this.reconnectLogin,
						},
					}
				: {}),
		});
		this.pick = new PickState({
			client: deps.client,
			app: deps.app,
			mode: ask.mode === 'save' ? 'save' : 'open',
			account: () => this.account?.account ?? '',
			done: (ok, loc) => this.#picked(ok, loc),
		});
	}

	readonly #onclose: () => void;

	/** The repository Reconnect is for, `owner/name`. */
	get reconnectRepo(): string | null {
		const l = this.#ask.location;
		return this.mode === 'reconnect' && l ? `${l.owner}/${l.repo}` : null;
	}

	/** Why Reconnect was asked: signed out, or the account cannot reach the repository. */
	get why(): 'signed-out' | 'denied' {
		return this.#ask.why ?? 'signed-out';
	}

	readonly step = $derived.by<FlowStep>(() => {
		if (this.account === null) return 'sign-in';
		if (this.pick.question) return 'plan';
		if (this.pick.working) return 'working';
		return this.pick.repo === null ? 'repos' : 'place';
	});

	async start(): Promise<void> {
		const l = this.#ask.location;
		if (this.mode === 'reconnect' && l) {
			try {
				const all = await (await this.#deps.client()).store.accounts();
				this.reconnectLogin = all.find((a) => a.account === l.account)?.login ?? null;
			} catch {
				this.reconnectLogin = null;
			}
		}
		await (this.#ask.returned ? this.sign.finishWeb(this.#ask.returned) : this.sign.load());
	}

	/** Continue as an account that is signed in already. */
	use(a: AccountInfo): void {
		this.#signedIn(a, null);
	}

	/** Back to the account list (a different account, or a sign-in that has gone). */
	changeAccount(): void {
		this.pick.leaveRepo();
		this.pick.dispose();
		this.account = null;
		this.pick.repos = { state: 'idle' };
		void this.sign.load();
	}

	/** Back one step. */
	back(): void {
		if (this.step === 'place') this.pick.leaveRepo();
		else if (this.step === 'repos') this.changeAccount();
		else if (this.step === 'sign-in') this.sign.back();
		else if (this.step === 'plan') this.pick.answer(null);
	}

	/** The connection is back: what failed for lack of it loads again. */
	retryOffline(): void {
		const off = (e: { readonly kind: string }): boolean => e.kind === 'offline';
		const { repos, branches, folders, repo } = this.pick;
		if (repos.state === 'error' && off(repos.error)) void this.pick.loadRepos();
		else if (repo && branches.state === 'error' && off(branches.error))
			void this.pick.chooseRepo(repo);
		else if (repo && folders.state === 'error' && off(folders.error)) void this.pick.retryFolders();
		else if (this.pick.problem?.kind === 'error' && off(this.pick.problem.error))
			this.pick.clearProblem();
	}

	/** The sign-in is gone while picking: sign in again, and say so. */
	signedOut(): void {
		this.changeAccount();
		this.sign.problem = {
			kind: 'failed',
			error: { kind: 'auth', retryAfterMs: null, detail: 'github' },
		};
	}

	/** Closes the sheet (Cancel, Escape, the close button), answering the ask. */
	close(): void {
		this.finish(false);
	}

	finish(ok: boolean): void {
		if (this.#finished) return;
		this.#finished = true;
		this.sign.dispose();
		this.pick.dispose();
		this.#ask.done?.(ok);
		this.#onclose();
	}

	#signedIn(a: AccountInfo, repos: Parameters<PickState['seed']>[0] | null): void {
		this.account = a;
		if (this.mode === 'reconnect') {
			this.finish(true);
			return;
		}
		if (repos) this.pick.seed(repos, this.sign.readOnlyRepos);
		else void this.pick.loadRepos();
	}

	#picked(ok: boolean, loc: GitHubLocation): void {
		if (!ok) return;
		const where = `${loc.owner}/${loc.repo}`;
		this.#deps.app.edits?.say(
			this.mode === 'save'
				? G.savedTo(where, loc.branch, loc.dir)
				: G.opened(where, loc.branch, loc.dir),
		);
		this.finish(true);
	}
}
