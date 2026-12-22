// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Small tasks from the git host's issues (phase-5.md 5.2, ADR-0021): what the views need of a host, with
 * one adapter per host (github.ts). It is apart from `StorageProvider`, since a plan in a folder could
 * use issues too. Nothing here touches the plan's text or its schedule.
 *
 * ## Contract
 *
 * - **Failures** reject with the storage layer's `StorageFailure`; an aborted call rejects with
 *   `signal.reason`. Nothing is queued: a change needs a connection.
 * - **Status** (ADR-0021 #7). A host knows open and closed. In between is an open issue with a label that
 *   means "in progress" (`isInProgress`), put on and taken off by `update`. Closed is `done` whatever
 *   its labels say. No other label is read, shown or changed.
 * - **`create` is sent once** and never retried: the host may have made the issue before its answer was
 *   lost. `update` may be repeated safely.
 * - **The answer decides.** `create` and `update` give the issue as the host has it now. GitHub drops an
 *   assignee without a word when it does not allow one: `dropped` compares the answer with what was asked.
 * - **Text is untrusted.** Titles, bodies and logins are plain text, never HTML.
 */
import type { BoardColumn } from '../work/types';

/** What names an issue, on any host. `repo` is `owner/name`. */
export interface IssueRef {
	readonly host: IssueHostId;
	readonly repo: string;
	readonly number: number;
}
export type IssueHostId = 'github';

export interface HostPerson {
	readonly login: string;
}

/** The board's columns: open, open with the label, closed. */
export type IssueStatus = BoardColumn;

export interface Issue {
	readonly ref: IssueRef;
	readonly url: string;
	readonly title: string;
	readonly body: string;
	readonly status: IssueStatus;
	readonly assignees: readonly HostPerson[];
	/** ISO 8601. */
	readonly updatedAt: string;
}

export interface IssueHostCaps {
	readonly assignees: 'many' | 'one' | 'none';
	readonly closesFromCommit: boolean;
}

export interface IssueQuery {
	readonly open: boolean;
	/** From an earlier page's `next`. */
	readonly cursor?: string;
}
export interface IssuePage {
	/** The last changed first. Pull requests are never among them. */
	readonly items: readonly Issue[];
	readonly next: string | null;
}

export interface NewIssue {
	readonly title: string;
	readonly body?: string;
	readonly assignees?: readonly string[];
}
export interface IssuePatch {
	readonly title?: string;
	/** A text for an issue without one. If it has one by now, that stays, and the answer has it. */
	readonly body?: string;
	readonly status?: IssueStatus;
	/** Who is put on and who is taken off; anyone else on the issue stays. */
	readonly assign?: readonly string[];
	readonly unassign?: readonly string[];
}

/** The repository, as far as issues ask. */
export interface IssueRepo {
	/** Anyone can read its issues. */
	readonly public: boolean;
	/** Issues are turned on. */
	readonly enabled: boolean;
}

/**
 * The host refused the whole request because of the people in it, and nothing was changed. (It may also drop them
 * and do the rest: see `dropped`.)
 */
export class PeopleRefused extends Error {
	override readonly name = 'PeopleRefused';
}

export interface IssueHost {
	readonly id: IssueHostId;
	readonly caps: IssueHostCaps;
	/** `owner/name`. */
	readonly repo: string;
	about(signal?: AbortSignal): Promise<IssueRepo>;
	list(q: IssueQuery, signal?: AbortSignal): Promise<IssuePage>;
	/** Rejects with a StorageFailure, or `PeopleRefused`, as `update` does. */
	create(issue: NewIssue): Promise<Issue>;
	update(ref: IssueRef, patch: IssuePatch): Promise<Issue>;
	/** Who can be assigned. */
	assignable(signal?: AbortSignal): Promise<readonly HostPerson[]>;
	/** The signed-in person. */
	me(signal?: AbortSignal): Promise<HostPerson>;
	link(ref: IssueRef): string;
	/** The page of all closed issues, for those past the ones the list reads. */
	closedLink(): string;
	/** The issue of this repository that `url` names, or null. */
	parse(url: string): IssueRef | null;
	/** The words that close it from a commit message, or null. */
	closing(ref: IssueRef): string | null;
}

/** What is kept for reading offline, per account and repository (cache.ts). */
export interface KeptIssues {
	readonly issues: readonly Issue[];
	readonly people: readonly HostPerson[];
	readonly me: HostPerson | null;
	readonly repo: IssueRepo | null;
	/** When the host was last asked, ms since the epoch. */
	readonly at: number;
}
/** Blocked or full storage means "nothing kept": no method rejects. */
export interface IssueStore {
	read(account: string, repo: string): Promise<KeptIssues | null>;
	write(account: string, repo: string, kept: KeptIssues): Promise<void>;
	/** Sign-out: everything of one account. */
	forget(account: string): Promise<void>;
}

/** The label a start puts on. */
export const IN_PROGRESS = 'in progress';
/** Whether a label means it, as repositories write it: `In Progress`, `in-progress`. */
export const isInProgress = (label: string): boolean =>
	label
		.trim()
		.toLowerCase()
		.replace(/[\s_-]+/g, ' ') === IN_PROGRESS;

/** The people asked for that the answer does not have. Logins ignore case. */
export function dropped(asked: readonly string[], issue: Issue): readonly string[] {
	const has = new Set(issue.assignees.map((p) => p.login.toLowerCase()));
	return asked.filter((l) => !has.has(l.toLowerCase()));
}
