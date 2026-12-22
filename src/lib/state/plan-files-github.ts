// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * "Open from GitHub" and "Save to GitHub…" (phase-4.md 7.3, 18.22; T15), the GitHub half of
 * plan-files.ts, fetched from it when first used. The sign-in and repository views
 * (components/storage/GitHubSheet.svelte) pick the location; this reads or writes it.
 *
 * - **Open** (`openGitHubFolder`). A repository folder kept here already opens as it was kept: that
 *   is how "which plan?" is remembered per location (18.22). Otherwise its plan files are read (the
 *   GitHub client loads then); with several `.tjp` files `choose` asks which; the plan is stored at
 *   once with the repository folder as its location and what was read as its sync base. Nothing is
 *   written. It answers how it ended (`GitHubOpen`), so the view can offer "New plan here" for a
 *   folder with no plan and word a failure itself; `openGitHub` is the same as a yes or no, which
 *   says what went wrong in the toasts' line unless a `report` takes it.
 * - **Save to GitHub…** (`saveToGitHub`). A plan only in this browser (a sample's copy, a new plan)
 *   is written into a folder of a repository as one commit, never into a folder that already holds a
 *   plan file in any case (`exists`, naming them; nothing is written) and never over a file. The
 *   commit is based on the one head the folder was checked at (and only creates: `createOnly`), so a
 *   push in between is `moved` and the folder is checked again (up to three times); folders that differ
 *   only by case count (`planNames`). An empty repository
 *   cannot take a first commit through the Git Data API (`not-found`), which the view says. Then the
 *   plan lives there: stored anew with GitHub as its location and what was written as its base
 *   (`keepAt`), the browser copy removed, the workspace and its history kept open. Files that had
 *   bytes that are not UTF-8 are named first (18.11), as for a folder.
 * - The location is checked (`locationProblem`) before anything is requested.
 */
import { decodeSnapshot, encodeFiles } from '../storage/codec';
import { locationProblem } from '../storage/github/location';
import type { GitHubProvider } from '../storage/github/provider';
import { planEntries } from '../storage/import';
import type { StoredPlan, SyncBase } from '../storage/store-types';
import {
	storageError,
	type GitHubLocation,
	type Location,
	type StorageError,
	type WorkspacePath,
} from '../storage/types';
import type { SyncOutcome } from '../sync/types';
import { githubStrings as G } from '../strings-github';
import { storageStrings } from '../strings-storage';
import { caseClash } from '../storage/folder';
import {
	asking,
	entryOf,
	errorOf,
	keepAt,
	lossyOf,
	sentence,
	type ChoosePlan,
	type PlanFilesHost,
} from './plan-files';

const S = storageStrings.files;

/** How "Open from GitHub" ended (module comment). */
export type GitHubOpen =
	| { readonly kind: 'opened' }
	/** The question was cancelled, or the person kept the plan that was open. */
	| { readonly kind: 'cancelled' }
	/** The folder holds no `.tjp` file: the view offers "New plan here". */
	| { readonly kind: 'no-plan' }
	| { readonly kind: 'failed'; readonly error: StorageError };

/** Whether a kept plan's place is this repository folder, on this branch, for this account. */
export const sameRepoFolder = (a: Location, b: GitHubLocation): boolean =>
	a.kind === 'github' &&
	a.account === b.account &&
	a.owner.toLowerCase() === b.owner.toLowerCase() &&
	a.repo.toLowerCase() === b.repo.toLowerCase() &&
	a.branch === b.branch &&
	a.dir === b.dir;

/** "owner/repo/dir" as a plan's name: the repository, and the folder when it is not the root. */
export const whereOf = (loc: Pick<GitHubLocation, 'repo' | 'dir'>): string =>
	loc.dir === '' ? loc.repo : `${loc.repo}/${loc.dir}`;

/**
 * Opens a repository folder (module comment). `still`, asked after the read: whether it may still open
 * over what is open now.
 */
export async function openGitHubFolder(
	h: PlanFilesHost,
	loc: GitHubLocation,
	choose: ChoosePlan = asking(h),
	still: () => boolean = () => true,
): Promise<GitHubOpen> {
	if (locationProblem(loc) !== null) {
		return { kind: 'failed', error: storageError('not-found', 'open-github: bad location') };
	}
	const kept = await h
		.keeper()
		.then((k) => k.plans())
		.catch((): readonly StoredPlan[] => []);
	const known = kept.find((s) => sameRepoFolder(s.location, loc));
	if (known) return (await h.openStored(known.id)) ? { kind: 'opened' } : { kind: 'cancelled' };
	let base: ReturnType<typeof decodeSnapshot>;
	try {
		const { githubClient } = await import('../storage/github/github-shared');
		base = decodeSnapshot(await githubClient().provider.read(loc));
	} catch (e) {
		return { kind: 'failed', error: errorOf(e) };
	}
	if (!still()) return { kind: 'cancelled' };
	const plans = planEntries(base.files.keys());
	if (plans.length === 0) return { kind: 'no-plan' };
	const where = whereOf(loc);
	const entry = await entryOf(plans, where, choose);
	if (entry === null || !(await h.leave())) return { kind: 'cancelled' };
	const name = plans.length > 1 ? `${where}: ${entry}` : where;
	const made = await h.make(
		{ name, label: name, from: { opened: true } },
		{ entry, files: Object.fromEntries(base.files) },
		{ location: loc, base: { ...base, kept: new Set(), summary: null } },
	);
	return made ? { kind: 'opened' } : { kind: 'cancelled' };
}

/** `openGitHubFolder` as a yes or no; what went wrong goes to `report`, or into the toasts' line. */
export async function openGitHub(
	h: PlanFilesHost,
	loc: GitHubLocation,
	choose: ChoosePlan = asking(h),
	report?: (r: GitHubOpen) => void,
): Promise<boolean> {
	const r = await openGitHubFolder(h, loc, choose);
	if (report) report(r);
	else if (r.kind === 'no-plan') h.say(S.noPlan, true);
	else if (r.kind === 'failed') h.say(sentence(r.error), true);
	return r.kind === 'opened';
}

const failed = (error: StorageError): SyncOutcome => ({ kind: 'failed', error });
/** How many times a branch that moved is looked at again before the save gives up. */
const ATTEMPTS = 3;

/** Save to GitHub… (module comment; app-storage.ts `saveTo`). */
export async function saveToGitHub(h: PlanFilesHost, target: GitHubLocation): Promise<SyncOutcome> {
	if (locationProblem(target) !== null) {
		return failed(storageError('unsupported', 'save-to: bad location'));
	}
	const asked = h.open();
	if (!asked) return { kind: 'cancelled' };
	if (asked.readOnly) return failed(storageError('not-owner', 'save-to: read-only'));
	if (asked.where.location.kind !== 'browser') {
		return failed(storageError('unsupported', 'save-to: already at a provider'));
	}
	const clash = caseClash(Object.keys(asked.ws.texts()).sort());
	if (clash) {
		h.say(G.sameNameSave(...clash), true);
		return { kind: 'cancelled' };
	}
	const lossy = lossyOf(asked, asked.ws.texts());
	if (lossy.length > 0 && !(await h.lossy(lossy, 'save'))) return { kind: 'cancelled' };
	await h.flush();
	// After the flush: a sample's first change may just have stored its copy.
	const cur = h.open();
	if (!cur || cur.ws !== asked.ws) return { kind: 'cancelled' };
	let provider: GitHubProvider;
	try {
		provider = (await import('../storage/github/github-shared')).githubClient().provider;
	} catch (e) {
		return failed(errorOf(e));
	}
	const access = await provider.access(target);
	if (access !== 'granted') return { kind: 'needs-access', access };
	const texts = cur.ws.texts();
	const bytes = encodeFiles(new Map(Object.entries(texts)));
	for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
		// One head: the folder is checked at this commit and the write is based on it, so a push in
		// between makes the write `moved` (the branch update is a fast-forward from the base) and the
		// next attempt checks again; `createOnly` also refuses a path the base has (T15 review B1).
		let head: string | null;
		let there: WorkspacePath[];
		try {
			head = await provider.head(target);
			if (head === null) return failed(storageError('not-found', 'save-to: no branch'));
			there = await provider.planNames(target, undefined, head);
		} catch (e) {
			return failed(errorOf(e));
		}
		if (there.length > 0) return { kind: 'exists', files: there };
		const r = await provider.write(target, {
			base: head,
			files: bytes,
			message: G.addCommit(whereOf(target)),
			createOnly: true,
		});
		if (r.status === 'failed') return failed(r.error);
		if (r.status === 'moved') continue;
		const synced: SyncBase = {
			revision: r.revision,
			files: new Map(Object.entries(texts)),
			lossy: new Set(),
			kept: new Set(),
			summary: null,
		};
		const kept = await keepAt(h, cur, target, whereOf(target), synced);
		return kept ?? { kind: 'synced', revision: r.revision, pulled: false, pushed: bytes.size };
	}
	return failed(storageError('server', 'save-to: the branch kept moving'));
}

/** What a finished Save to GitHub… says, or null when the view says it (a failure it words itself). */
export function saveToGitHubSentence(o: SyncOutcome, target: GitHubLocation): string | null {
	if (o.kind === 'synced')
		return G.savedTo(`${target.owner}/${target.repo}`, target.branch, target.dir);
	return null;
}
