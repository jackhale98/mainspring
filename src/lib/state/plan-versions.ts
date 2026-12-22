// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Branches and past versions of a plan on GitHub (phase-4.md 44, T42): what the Sync panel's two
 * lists and the bar over a past version do. A lazy chunk (`AppState.versions`), handed what it needs of
 * the app as a `PlanFilesHost`, as plan-files.ts is.
 *
 * - **Another branch** (`switchBranch`) is another kept plan: the one kept for the branch opens as it was
 *   left, else the folder is read there (plan-files-github.ts). What was not committed stays with the
 *   plan that closes, so nothing is asked.
 * - **A new branch** (`newBranch`) starts at the commit the plan is based on, and what is not committed goes
 *   along: the open plan, its undo history and its base move to the branch (`keepAt`). The branch it
 *   came from is kept again as its base has it, so it is there offline too. It runs between syncs, with
 *   nothing queued, in conflict or merged and not committed (`SyncController.atRest`): those belong to
 *   the branch they were made on (`busy`).
 * - **A past version** (`openVersion`) is read at its commit and opened read only, unstored, over the plan it
 *   is of (`PastVersion.of`), which closes as for any other plan. It has the plan's preference key, so
 *   the views keep their settings and a reload opens the plan.
 * - **Bringing one back** (`bringBack`) opens the plan again and gives it the version's text as one undo
 *   step. A file the version lacks stays (the Text tab marks it "Not included"); one that the plan
 *   lacks is added, which is not part of the undo step (`applyTexts`). A version whose main file has
 *   another name, or with bytes that are not UTF-8, is only looked at: the first would leave the plan as it is, the
 *   second would write replacement characters.
 */
import { decodeSnapshot } from '../storage/codec';
import { githubClient } from '../storage/github/github-shared';
import type { BranchChoice } from '../storage/github/listing';
import { isBranchName } from '../storage/github/location';
import type { PlanVersion, VersionPage } from '../storage/github/versions';
import { planEntries } from '../storage/import';
import type { SyncBase } from '../storage/store-types';
import {
	isStorageFailure,
	storageError,
	type GitHubLocation,
	type StorageError,
	type WorkspaceId,
	type WorkspacePath,
} from '../storage/types';
import { applyTexts } from '../sync/apply';
import { versionStrings as V } from '../strings-versions';
import { asking, entryOf, errorOf, keepAt, type PlanFilesHost } from './plan-files';
import { openGitHubFolder, sameRepoFolder, whereOf } from './plan-files-github';
import { copyPlanPrefs } from './plan-keeper';

/** The past version that is open (`AppState.past`). */
export interface PastVersion {
	readonly version: PlanVersion;
	/** The plan it is a version of: its id here, its name and its main file. */
	readonly of: WorkspaceId;
	readonly label: string;
	readonly entry: WorkspacePath;
	readonly location: GitHubLocation;
	readonly files: ReadonlyMap<WorkspacePath, string>;
	/** Why it can only be looked at (module comment); null when it can be brought back. */
	readonly only: 'entry' | 'lossy' | null;
}

export type Done = { readonly kind: 'done' };
export type Failed = { readonly kind: 'failed'; readonly error: StorageError };
const DONE: Done = { kind: 'done' };
const failed = (error: StorageError): Failed => ({ kind: 'failed', error });

/** The plan the lists are about: the open one, or the one the open past version is of. */
interface Subject {
	readonly of: WorkspaceId;
	readonly label: string;
	readonly entry: WorkspacePath;
	readonly location: GitHubLocation;
}

function subject(h: PlanFilesHost): Subject | null {
	const past = h.past();
	if (past) return past;
	const cur = h.open();
	if (!cur || cur.storedId === null || cur.where.location.kind !== 'github') return null;
	return {
		of: cur.storedId,
		label: cur.label,
		entry: cur.ws.snapshot().entry,
		location: cur.where.location,
	};
}

/** What the branch list shows; `first` (the default branch) comes later, when GitHub says it. */
export interface Branches {
	readonly current: string;
	readonly items: readonly BranchChoice[];
	readonly main: Promise<string | null>;
}

const NO_PLAN = storageError('not-found', 'versions: no plan on GitHub is open');

/** The repository's branches, the open one first, then by name. */
export async function branches(h: PlanFilesHost, signal?: AbortSignal): Promise<Branches> {
	const s = subject(h);
	if (!s) return Promise.reject(Object.assign(new Error(NO_PLAN.detail), { error: NO_PLAN }));
	const { account, owner, repo, branch } = s.location;
	const { listing } = githubClient();
	const items = await listing.branches(account, owner, repo, signal);
	const name = `${owner}/${repo}`.toLowerCase();
	return {
		current: branch,
		items: [...items].sort((a, b) =>
			a.name === branch ? -1 : b.name === branch ? 1 : a.name.localeCompare(b.name),
		),
		main: listing.repos(account, signal).then(
			(all) => all.find((r) => r.fullName.toLowerCase() === name)?.defaultBranch ?? null,
			() => null,
		),
	};
}

/** Opens the plan on `branch` (module comment). `no-plan`: the folder is not there, or has none. */
export async function switchBranch(
	h: PlanFilesHost,
	branch: string,
): Promise<Done | Failed | { readonly kind: 'no-plan' } | { readonly kind: 'cancelled' }> {
	const s = subject(h);
	if (!s) return failed(NO_PLAN);
	if (branch === s.location.branch) {
		if (h.past()) await h.openStored(s.of);
		return DONE;
	}
	const ask = asking(h);
	const r = await openGitHubFolder(h, { ...s.location, branch }, (q) =>
		// The same plan as here, where the branch has it too (18.22).
		q.plans.includes(s.entry) ? Promise.resolve(s.entry) : ask(q),
	);
	if (r.kind === 'opened') return DONE;
	if (r.kind === 'failed' && r.error.kind === 'not-found') return { kind: 'no-plan' };
	return r;
}

/** Why a new branch cannot have this name; null when it can (GitHub may still have it: `exists`). */
export function branchProblem(name: string, current: string): 'empty' | 'name' | 'exists' | null {
	if (name === '') return 'empty';
	if (name === current) return 'exists';
	return isBranchName(name) ? null : 'name';
}

/** Makes `name` where the plan is based and moves the open plan there (module comment). */
export async function newBranch(
	h: PlanFilesHost,
	name: string,
): Promise<Done | Failed | { readonly kind: 'exists' } | { readonly kind: 'busy' }> {
	const s = subject(h);
	const sync = h.sync();
	if (!s || !sync?.atRest || h.past()) return failed(NO_PLAN);
	const to: GitHubLocation = { ...s.location, branch: name };
	return (
		(await sync.atRest(async (base) => {
			try {
				const kept = await (await h.keeper()).plans();
				const plan = kept.find((p) => p.id === s.of)?.name ?? s.label;
				if (kept.some((p) => sameRepoFolder(p.location, to))) return { kind: 'exists' as const };
				const made = await githubClient().versions.createBranch(s.location, name, base.revision);
				if (made === 'exists') return { kind: 'exists' as const };
				return await moveTo(h, { ...s, label: plan }, to, base);
			} catch (e) {
				return failed(errorOf(e));
			}
		})) ?? { kind: 'busy' }
	);
}

async function moveTo(
	h: PlanFilesHost,
	s: Subject,
	to: GitHubLocation,
	base: SyncBase,
): Promise<Done | Failed> {
	const cur = h.open();
	if (!cur || cur.storedId !== s.of) return failed(NO_PLAN);
	const key = h.key();
	const bad = await keepAt(h, cur, to, s.label, base);
	if (bad) return bad.kind === 'failed' ? bad : failed(NO_PLAN);
	// The branch it left, as its last commit here has it. Without it, it is read again when asked for.
	if (base.files.has(s.entry)) {
		await h
			.keeper()
			.then((k) =>
				k.create(
					{ name: s.label, label: s.label, from: { opened: true } },
					{ entry: s.entry, files: Object.fromEntries(base.files) },
					{ location: s.location, base },
				),
			)
			.then((o) => {
				copyPlanPrefs(h.prefs(), key, o.key);
				o.stored?.lock?.release();
			})
			.catch(() => undefined);
	}
	return DONE;
}

/** Page `page` (from 1) of the plan's versions; `from` is the newest one, once it is known. */
export async function versions(
	h: PlanFilesHost,
	page: number,
	from: string | null,
	signal?: AbortSignal,
): Promise<VersionPage> {
	const s = subject(h);
	if (!s) return { versions: [], more: false };
	return githubClient().versions.list(s.location, from ?? s.location.branch, page, signal);
}

/** Opens a past version over its plan (module comment). */
export async function openVersion(
	h: PlanFilesHost,
	version: PlanVersion,
): Promise<Done | Failed | { readonly kind: 'no-plan' } | { readonly kind: 'cancelled' }> {
	const s = subject(h);
	if (!s) return failed(NO_PLAN);
	let read: ReturnType<typeof decodeSnapshot>;
	try {
		read = decodeSnapshot(await githubClient().provider.read(s.location, undefined, version.sha));
	} catch (e) {
		// A commit that deleted the folder touched it too.
		const error = errorOf(e);
		return error.kind === 'not-found' ? { kind: 'no-plan' } : failed(error);
	}
	const plans = planEntries(read.files.keys());
	if (plans.length === 0) return { kind: 'no-plan' };
	const has = read.files.has(s.entry);
	const entry = has ? s.entry : await entryOf(plans, whereOf(s.location), asking(h));
	if (entry === null || !(await h.leave())) return { kind: 'cancelled' };
	const past: PastVersion = {
		version,
		of: s.of,
		label: s.label,
		entry: s.entry,
		location: s.location,
		files: read.files,
		only: !has ? 'entry' : read.lossy.size > 0 ? 'lossy' : null,
	};
	return (await h.show(past, entry)) ? DONE : { kind: 'cancelled' };
}

/** The files a version changed, against the commit before it: before and after, as TextDiff takes them. */
export async function versionChanges(
	past: PastVersion,
	signal?: AbortSignal,
): Promise<ReadonlyMap<WorkspacePath, readonly [string | null, string | null]>> {
	const parent = past.version.parents[0];
	let before: ReadonlyMap<WorkspacePath, string> = new Map();
	if (parent !== undefined) {
		try {
			const { provider } = githubClient();
			before = decodeSnapshot(await provider.read(past.location, signal, parent)).files;
		} catch (e) {
			// The version that made the folder: every file is new.
			if (!isStorageFailure(e) || e.error.kind !== 'not-found') throw e;
		}
	}
	const out = new Map<WorkspacePath, readonly [string | null, string | null]>();
	for (const p of [...new Set([...before.keys(), ...past.files.keys()])].sort()) {
		const pair = [before.get(p) ?? null, past.files.get(p) ?? null] as const;
		if (pair[0] !== pair[1]) out.set(p, pair);
	}
	return out;
}

/** The first line of a version's message. */
export const subjectOf = (v: Pick<PlanVersion, 'message'>): string =>
	v.message.split('\n', 1)[0]?.trim() || V.noMessage;

/** Who made a version and when, as its row says it. */
export const metaOf = (v: Pick<PlanVersion, 'author' | 'at'>, locale?: string): string =>
	V.meta(
		v.author,
		v.at === null
			? null
			: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(v.at),
	);

/** The day of a version, for its bar, which has one line for it. */
export const dayOf = (v: Pick<PlanVersion, 'at'>, locale?: string): string =>
	v.at === null
		? ''
		: new Intl.DateTimeFormat(locale, {
				month: 'short',
				day: 'numeric',
				// The year only when it is another one: the bar is one row on a phone.
				...(new Date(v.at).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
			}).format(v.at);

/** Back to the plan; false when it could not be opened here (another tab has it: read only). */
export async function backToPlan(h: PlanFilesHost): Promise<boolean> {
	const past = h.past();
	return past !== null && h.openStored(past.of);
}

/** Opens the plan again with the version's text, as one undo step (module comment). */
export async function bringBack(h: PlanFilesHost): Promise<boolean> {
	const past = h.past();
	if (!past || past.only !== null || !(await h.openStored(past.of))) return false;
	const cur = h.open();
	if (!cur || cur.storedId !== past.of || cur.readOnly) return false;
	const name = subjectOf(past.version);
	const r = applyTexts(cur.ws, cur.ws.snapshot(), past.files, V.undoLabel(name));
	h.say(
		r.kind === 'applied'
			? V.brought(name)
			: r.kind === 'clash'
				? V.clash(r.paths)
				: r.kind === 'unchanged'
					? V.same
					: V.failed.default,
		true,
	);
	return r.kind === 'applied' || r.kind === 'unchanged';
}
