// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Over 400 lines: the pick is one state machine (repository, branch, folder, plan, save), and its
 * steps share the cancellation and offline handling; splitting it would spread that over files.
 *
 * Picking where a plan comes from or goes to on GitHub, as the sheet holds it (phase-4.md 7.3, 11.1,
 * 18.22; T15): the repository the account can write to, a branch (the default first), a folder and,
 * where a folder holds several `.tjp` files, which plan. Runes, so that the components
 * (components/storage/GitHub*.svelte) only draw it and this is tested without a page, against the
 * fake GitHub. Part of the sheet's lazy chunk.
 *
 * - **Repositories** are the app's installations' or the token's (listing.ts `repos`). One the
 *   account cannot write, or an archived one, is listed with its reason and cannot be picked
 *   (`rowOf`): `canWrite` is GitHub's hint, and a token's real permission was probed when it signed
 *   in (token-sign-in.ts), which also names the repositories it can only read (`readOnly`). A write
 *   that GitHub then refuses is `permission`, said in words.
 * - **Branches** list the default first. **Folders** are those of the branch that hold a `.tjp` file
 *   (`planFolders`); Open lists them to pick from, Save lists them to say which are taken (a folder
 *   with a plan file anywhere under it takes no new plan: `taken`; `saveToGitHub` checks it again
 *   with GitHub). A folder can also be typed (`folderOf`: no `..`, empty segment or `.git`), and a
 *   listing that fails (too large, rate-limited) leaves the field usable.
 * - **Open** reads the folder (plan-files-github.ts): one `.tjp` opens, several ask which
 *   (`question`; kept per location, 18.22), none is `no-plan`, where "New plan here" makes a plan
 *   and saves it there. **Save** refuses a folder with plan files (`exists`) and an empty
 *   repository (`not-found` at the head: the Git Data API cannot make a first commit).
 * - Every call is guarded by a serial, so an answer for a repository or branch the person has left
 *   is dropped; `dispose` ends what is in flight. Nothing here holds a token.
 */
import type { GitHubClient } from '../storage/github/github-client';
import { folderOf, locationProblem } from '../storage/github/location';
import type { BranchChoice, PlanFolder, RepoChoice } from '../storage/github/listing';
import {
	isStorageFailure,
	type GitHubLocation,
	type Location,
	type StorageError,
	type WorkspacePath,
} from '../storage/types';
import type { SyncOutcome } from '../sync/types';
import { foldPath } from '../workspace/paths';
import { deviceZone, isoDate } from '../tjp/new-plan-defaults';
import { newPlanProblem, type NewPlanSpec } from '../tjp/new-plan';
import type { ChoosePlan, PlanQuestion } from './plan-files';
import type { GitHubOpen } from './plan-files-github';

/** A list as the sheet shows it. */
export type Load<T> =
	| { readonly state: 'idle' }
	| { readonly state: 'loading' }
	| { readonly state: 'ready'; readonly items: readonly T[] }
	| { readonly state: 'error'; readonly error: StorageError };

export const IDLE = { state: 'idle' } as const;
export const LOADING = { state: 'loading' } as const;

/** What went wrong with opening or saving, for the place step to say (strings-github.ts). */
export type PickProblem =
	| { readonly kind: 'error'; readonly error: StorageError }
	/** Save: the folder already holds plan files. */
	| { readonly kind: 'exists'; readonly files: readonly string[] }
	/** Open: the folder holds no `.tjp` file ("New plan here"). */
	| { readonly kind: 'no-plan' }
	/** The repository has no commit, so nothing can be opened or saved. */
	| { readonly kind: 'empty' }
	/** The sign-in is gone (a token revoked meanwhile): the person signs in again. */
	| { readonly kind: 'signed-out' }
	/** The account cannot reach this repository (T15 review N4): another repository or account. */
	| { readonly kind: 'denied' }
	/** "New plan here" made the plan, but saving it did not work. */
	| { readonly kind: 'new-plan'; readonly error: StorageError | null };

/** The repository's row: pickable, or why not. */
export type RepoRow = 'ok' | 'archived' | 'read-only';

/** "Which plan?" waiting for an answer. */
export interface PlanAsk extends PlanQuestion {
	readonly answer: (p: WorkspacePath | null) => void;
}

/** What the picking needs of the app (`AppState` has all of it). */
export interface PickApp {
	readonly planLabel: string;
	openGitHub(
		loc: GitHubLocation,
		o: { readonly choose: ChoosePlan; readonly report: (r: GitHubOpen) => void },
	): Promise<boolean>;
	saveTo(target: Location): Promise<SyncOutcome>;
	openNewPlan(spec: NewPlanSpec): Promise<boolean>;
}

export interface PickDeps {
	readonly client: () => Promise<GitHubClient>;
	readonly app: PickApp;
	readonly mode: 'open' | 'save';
	/** The account picked (its id). */
	readonly account: () => string;
	/** How an open or a save ended: `true` when the plan is where it should be. */
	readonly done: (ok: boolean, loc: GitHubLocation) => void;
}

const byDefaultFirst =
	(first: string) =>
	(a: BranchChoice, b: BranchChoice): number =>
		a.name === first ? -1 : b.name === first ? 1 : a.name.localeCompare(b.name);

/** A folder name for a new plan: the plan's name as a path segment (letters, digits and dashes). */
export function suggestFolder(label: string): string {
	const s = label
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/\((copy|new)\)/g, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
	return s.slice(0, 60);
}

/** A repository's row (module comment). */
export function rowOf(r: RepoChoice, readOnly: ReadonlySet<string> = new Set()): RepoRow {
	if (r.archived) return 'archived';
	if (r.canWrite === false || readOnly.has(r.fullName)) return 'read-only';
	return 'ok';
}

/**
 * Whether a folder holds plan files, itself or in a folder below it (`dir` '' is the root); letter case
 * is not told apart, as on macOS and Windows (T15 review L3).
 */
export function isTaken(dir: string, folders: readonly PlanFolder[]): boolean {
	const d = foldPath(dir);
	return folders.some((f) => {
		const x = foldPath(f.dir);
		return d === '' || x === d || x.startsWith(`${d}/`);
	});
}

export class PickState {
	repos = $state.raw<Load<RepoChoice>>(IDLE);
	filter = $state('');
	repo = $state.raw<RepoChoice | null>(null);
	branches = $state.raw<Load<BranchChoice>>(IDLE);
	branch = $state('');
	folders = $state.raw<Load<PlanFolder>>(IDLE);
	dirText = $state('');
	working = $state<'opening' | 'saving' | null>(null);
	problem = $state.raw<PickProblem | null>(null);
	question = $state.raw<PlanAsk | null>(null);
	/** Repositories a token reaches but can only read (sign-in found them). */
	readOnly = $state.raw<ReadonlySet<string>>(new Set());
	readonly #deps: PickDeps;
	#serial = 0;
	#abort = new AbortController();

	constructor(deps: PickDeps) {
		this.#deps = deps;
	}

	get mode(): 'open' | 'save' {
		return this.#deps.mode;
	}

	/** The repositories that match the filter, in the order listed. */
	readonly shown = $derived.by(() => {
		const all = this.repos.state === 'ready' ? this.repos.items : [];
		const q = this.filter.trim().toLowerCase();
		return q === '' ? all : all.filter((r) => r.fullName.toLowerCase().includes(q));
	});

	/** The folder typed or picked: its path, or why it cannot be used. */
	readonly dir = $derived(folderOf(this.dirText));

	/** Save: the folder already holds plan files, by the listing (the save asks GitHub too). */
	readonly taken = $derived(
		this.mode === 'save' && this.dir.ok && this.folders.state === 'ready'
			? isTaken(this.dir.dir, this.folders.items)
			: false,
	);

	/** The location now picked, or null while something is missing or wrong. */
	get location(): GitHubLocation | null {
		const r = this.repo;
		if (!r || this.branch === '' || !this.dir.ok) return null;
		const loc: GitHubLocation = {
			kind: 'github',
			account: this.#deps.account(),
			owner: r.owner,
			repo: r.name,
			branch: this.branch,
			dir: this.dir.dir,
		};
		return locationProblem(loc) === null ? loc : null;
	}

	/** Knows the repositories a token sign-in already listed. */
	seed(repos: readonly RepoChoice[], readOnly: readonly string[]): void {
		this.readOnly = new Set(readOnly);
		this.repos = { state: 'ready', items: [...repos].sort(byName) };
	}

	async loadRepos(): Promise<void> {
		const serial = ++this.#serial;
		this.repos = LOADING;
		try {
			const gh = await this.#deps.client();
			const items = await gh.listing.repos(this.#deps.account(), this.#abort.signal);
			if (serial === this.#serial) this.repos = { state: 'ready', items };
		} catch (e) {
			if (serial === this.#serial) this.repos = { state: 'error', error: errorOf(e) };
		}
	}

	/** Picks a repository: its branches and folders load, the default branch picked. */
	async chooseRepo(r: RepoChoice): Promise<void> {
		if (rowOf(r, this.readOnly) !== 'ok') return;
		const serial = ++this.#serial;
		this.repo = r;
		this.branch = r.defaultBranch;
		this.problem = null;
		this.branches = LOADING;
		this.folders = LOADING;
		this.dirText = this.mode === 'save' ? suggestFolder(this.#deps.app.planLabel) : '';
		let gh: GitHubClient;
		try {
			gh = await this.#deps.client();
			const list = await gh.listing.branches(
				this.#deps.account(),
				r.owner,
				r.name,
				this.#abort.signal,
			);
			if (serial !== this.#serial) return;
			if (list.length === 0) {
				this.branches = { state: 'ready', items: [] };
				this.folders = IDLE;
				this.problem = { kind: 'empty' };
				return;
			}
			const items = list.some((b) => b.name === r.defaultBranch)
				? list
				: [{ name: r.defaultBranch, sha: '' }, ...list];
			this.branches = { state: 'ready', items: [...items].sort(byDefaultFirst(r.defaultBranch)) };
		} catch (e) {
			if (serial === this.#serial) {
				this.branches = { state: 'error', error: errorOf(e) };
				this.folders = IDLE;
			}
			return;
		}
		await this.#loadFolders(serial, gh);
	}

	async chooseBranch(name: string): Promise<void> {
		const r = this.repo;
		if (!r || name === this.branch) return;
		const serial = ++this.#serial;
		this.branch = name;
		this.problem = null;
		this.folders = LOADING;
		await this.#loadFolders(serial, await this.#deps.client());
	}

	/** Loads the folders again (after an error). */
	async retryFolders(): Promise<void> {
		const serial = ++this.#serial;
		this.folders = LOADING;
		await this.#loadFolders(serial, await this.#deps.client());
	}

	async #loadFolders(serial: number, gh: GitHubClient): Promise<void> {
		const r = this.repo;
		if (!r) return;
		try {
			const items = await gh.listing.planFolders(
				this.#deps.account(),
				r.owner,
				r.name,
				this.branch,
				this.#abort.signal,
			);
			if (serial === this.#serial) this.folders = { state: 'ready', items };
		} catch (e) {
			if (serial === this.#serial) this.folders = { state: 'error', error: errorOf(e) };
		}
	}

	/** Leaves the repository for the list again. */
	leaveRepo(): void {
		this.#serial++;
		this.repo = null;
		this.branches = IDLE;
		this.folders = IDLE;
		this.problem = null;
		this.dirText = '';
	}

	/** Opens the folder picked (the plan's own question, if it holds several, is `question`). */
	async open(): Promise<void> {
		const loc = this.location;
		if (!loc || this.working) return;
		this.working = 'opening';
		this.problem = null;
		let outcome: GitHubOpen | null = null;
		const ok = await this.#deps.app.openGitHub(loc, {
			choose: (q) => this.#ask(q),
			report: (r) => (outcome = r),
		});
		this.working = null;
		this.question = null;
		if (ok) return this.#deps.done(true, loc);
		const o = outcome as GitHubOpen | null;
		if (o?.kind === 'no-plan') this.problem = { kind: 'no-plan' };
		// A folder that is not there yet holds no plan either: the repository and branch were listed.
		else if (o?.kind === 'failed') {
			this.problem = o.error.kind === 'not-found' ? { kind: 'no-plan' } : problemOf(o.error);
		}
	}

	/** Saves the open plan into the folder picked. */
	async save(): Promise<void> {
		const loc = this.location;
		if (!loc || this.working || this.taken) return;
		this.working = 'saving';
		this.problem = null;
		const o = await this.#deps.app.saveTo(loc);
		this.working = null;
		switch (o.kind) {
			case 'synced':
				return this.#deps.done(true, loc);
			case 'exists':
				this.problem = { kind: 'exists', files: o.files };
				return;
			case 'needs-access':
				this.problem = o.access === 'denied' ? { kind: 'denied' } : { kind: 'signed-out' };
				return;
			case 'failed':
				this.problem = problemOf(o.error);
				return;
			default:
				return; // cancelled (a question was declined): the sheet stays as it was
		}
	}

	/** "New plan here": a new plan, saved into the folder that had none. */
	async newPlanHere(): Promise<void> {
		const loc = this.location;
		if (!loc || this.working) return;
		this.working = 'saving';
		this.problem = null;
		const last = loc.dir === '' ? loc.repo : (loc.dir.split('/').pop() ?? loc.repo);
		const base = { start: isoDate(new Date()), timezone: deviceZone() };
		const spec: NewPlanSpec = { ...base, name: last };
		const made = await this.#deps.app.openNewPlan(
			newPlanProblem(spec) === null ? spec : { ...base, name: 'New plan' },
		);
		if (!made) {
			this.working = null;
			return;
		}
		const o = await this.#deps.app.saveTo(loc);
		this.working = null;
		if (o.kind === 'synced') return this.#deps.done(true, loc);
		this.problem = {
			kind: 'new-plan',
			error: o.kind === 'failed' ? o.error : null,
		};
	}

	/** The answer to "which plan?" (null: cancel). */
	answer(p: WorkspacePath | null): void {
		this.question?.answer(p);
	}

	/** Leaves the folder step's problem (the person picked another folder). */
	clearProblem(): void {
		this.problem = null;
	}

	dispose(): void {
		this.#serial++;
		this.#abort.abort();
		this.#abort = new AbortController();
		this.question?.answer(null);
	}

	#ask(q: PlanQuestion): Promise<WorkspacePath | null> {
		return new Promise((resolve) => {
			this.question = {
				...q,
				answer: (p) => {
					this.question = null;
					resolve(p);
				},
			};
		});
	}
}

const byName = (a: RepoChoice, b: RepoChoice): number =>
	a.fullName.toLowerCase().localeCompare(b.fullName.toLowerCase());

const errorOf = (e: unknown): StorageError =>
	isStorageFailure(e) ? e.error : { kind: 'server', retryAfterMs: null, detail: 'github-pick' };

/** A failure as a problem: a sign-in that is gone sends the person to sign in again. */
function problemOf(error: StorageError): PickProblem {
	return error.kind === 'auth' ? { kind: 'signed-out' } : { kind: 'error', error };
}
