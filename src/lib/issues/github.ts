// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Issues of the GitHub repository a plan is in (types.ts is the contract; phase-5.md 5.2, ADR-0021),
 * over the calls of storage/github/api.ts. Lazy: loaded when the person opens Issues.
 *
 * - **Every read is `fresh`.** GitHub lets a browser reuse an answer for 60 s, and a list read again
 *   after a change must have the change.
 * - **In progress is a label** (ADR-0021 #7), in the repository's own spelling when it has one, else made
 *   on the first start. Labels are put on and taken off one at a time; the whole list of an issue's labels
 *   is never sent, so a label someone else adds meanwhile stays.
 * - **A move can be repeated.** Each is a few calls, and one that failed half-way is finished by the same
 *   move again:
 *   - `doing`: the label on, then open, so a closed issue is never open without its label on the way.
 *   - `todo`: open, then the labels its answer has that mean "in progress" off.
 *   - `done`: closed, then the same labels off if GitHub lets us: closed is done whatever its labels say,
 *     so that is tried once, and its failure is not the move's.
 * - **A label deleted or renamed meanwhile.** Its name is remembered per host object. GitHub makes a label
 *   it does not know when it is put on an issue; if it refuses instead, the labels are read again, once.
 * - **People are put on and taken off one at a time** too, for the same reason. GitHub leaves out who cannot be assigned, or
 *   refuses the request with 422, which is then taken to be about them: the app checks the other fields.
 */
import type { GitHubApi, Reply } from '../storage/github/api';
import type { GitHubEndpointName } from '../storage/github/endpoints';
import { statusFailure } from '../storage/github/errors';
import type { GitHubIssue, GitHubResponse } from '../storage/github/schemas';
import { StorageFailure, storageError, type GitHubLocation } from '../storage/types';
import {
	IN_PROGRESS,
	isInProgress,
	PeopleRefused,
	type HostPerson,
	type Issue,
	type IssueHost,
	type IssueRef,
	type IssueStatus,
} from './types';

const WEB = 'https://github.com/';
const PER_PAGE = 100;
/** The label as it is made: GitHub's yellow, and what its list of labels says about it. */
const NEW_LABEL = { name: IN_PROGRESS, color: 'fbca04', description: 'Someone is working on this' };

function dataOf<N extends GitHubEndpointName>(name: N, r: Reply<N>): GitHubResponse<N> {
	if (!r.ok) throw statusFailure(name, r.status, r.headers);
	return r.data;
}

const labelsOf = (i: GitHubIssue): string[] =>
	(i.labels ?? []).flatMap((l) => (typeof l === 'string' ? l : (l?.name ?? [])));

const peopleOf = (list: readonly { readonly login: string }[] | null | undefined): HostPerson[] =>
	(list ?? []).flatMap((p) => (typeof p?.login === 'string' ? { login: p.login } : []));

const pathOf = (repo: string): string => repo.split('/').map(encodeURIComponent).join('/');
const link = (ref: IssueRef): string => `${WEB}${pathOf(ref.repo)}/issues/${ref.number}`;

/** An entry of a list that is an issue: a pull request is not, nor what has no number or title. */
const isIssue = (i: GitHubIssue | null): i is GitHubIssue =>
	typeof i?.number === 'number' && typeof i.title === 'string' && !i.pull_request;

function statusOf(i: GitHubIssue): IssueStatus {
	if (i.state === 'closed') return 'done';
	return labelsOf(i).some(isInProgress) ? 'doing' : 'todo';
}

export function createGitHubIssues(api: GitHubApi, loc: GitHubLocation): IssueHost {
	const who = { account: loc.account };
	const params = { owner: loc.owner, repo: loc.repo };
	const repo = `${loc.owner}/${loc.repo}`;
	const read = (signal?: AbortSignal) => ({ who, fresh: true, ...(signal ? { signal } : {}) });
	const isOurs = (name: string): boolean => name.toLowerCase() === repo.toLowerCase();

	const issueOf = (i: GitHubIssue): Issue => {
		const ref: IssueRef = { host: 'github', repo, number: i.number };
		return {
			ref,
			// It becomes a link: only GitHub's own site, whatever the answer says.
			url: String(i.html_url).startsWith(WEB) ? i.html_url : link(ref),
			title: i.title,
			body: i.body ?? '',
			status: statusOf(i),
			assignees: peopleOf(i.assignees),
			updatedAt: i.updated_at,
		};
	};

	/** The repository's name for "in progress", asked for once; null before that and after a refusal. */
	let label: Promise<string> | null = null;
	const labelName = (): Promise<string> =>
		(label ??= findLabel().catch((e: unknown) => {
			label = null;
			throw e;
		}));
	async function findLabel(): Promise<string> {
		const all = await api.list('labels', { ...read(), params }, (d) => d);
		const own = all.find((l) => typeof l?.name === 'string' && isInProgress(l.name));
		if (own) return own.name;
		const r = await api.call('createLabel', { who, params, body: NEW_LABEL, allow: [404, 422] });
		if (r.ok) return r.data.name;
		// Someone made it since the list was read (names ignore case).
		if (r.status === 422) return IN_PROGRESS;
		// The labels were there to read, so this 404 is GitHub's way to say "not allowed".
		throw new StorageFailure(storageError('permission', 'github: createLabel 404'));
	}

	type Params = typeof params & { readonly issue_number: string };

	async function labelOn(p: Params): Promise<void> {
		const known = label !== null;
		const put = async (allow: readonly number[]) =>
			api.call('addLabels', { who, params: p, body: { labels: [await labelName()] }, allow });
		if ((await put(known ? [404, 422] : [])).ok) return;
		label = null;
		await put([]);
	}

	/** Takes off every label of `i` that means "in progress"; one that is off already is fine. */
	async function labelsOff(p: Params, i: GitHubIssue, once: boolean): Promise<void> {
		for (const name of labelsOf(i).filter(isInProgress)) {
			await api.call('removeLabel', { who, params: { ...p, name }, once, allow: [404] });
		}
	}

	return {
		id: 'github',
		caps: { assignees: 'many', closesFromCommit: true },
		repo,

		async about(signal) {
			const r = dataOf('repo', await api.call('repo', { ...read(signal), params }));
			return { public: !r.private, enabled: r.has_issues };
		},

		async list(q, signal) {
			const page = q.cursor ?? '1';
			const query = {
				state: q.open ? 'open' : 'closed',
				sort: 'updated',
				direction: 'desc',
				per_page: String(PER_PAGE),
				page,
			};
			const all = dataOf('issues', await api.call('issues', { ...read(signal), params, query }));
			return {
				items: all.filter(isIssue).map(issueOf),
				next: all.length < PER_PAGE ? null : String(Number(page) + 1),
			};
		},

		async create(issue) {
			const body = {
				title: issue.title,
				...(issue.body ? { body: issue.body } : {}),
				...(issue.assignees?.length ? { assignees: issue.assignees } : {}),
			};
			const allow = issue.assignees?.length ? [422] : [];
			const r = await api.call('createIssue', { who, params, body, once: true, allow });
			if (r.status === 422) throw new PeopleRefused();
			return issueOf(dataOf('createIssue', r));
		},

		async update(ref, { status, title, body, assign, unassign }) {
			if (!isOurs(ref.repo)) {
				throw new StorageFailure(storageError('not-found', 'github: an issue elsewhere'));
			}
			const p = { ...params, issue_number: String(ref.number) };
			let now: GitHubIssue | null = null;
			let text = body;
			if (text !== undefined) {
				now = dataOf('issue', await api.call('issue', { ...read(), params: p }));
				if ((now.body ?? '').trim() !== '') text = undefined;
			}
			if (status === 'doing') await labelOn(p);
			if (title !== undefined || text !== undefined || status !== undefined) {
				const r = await api.call('updateIssue', {
					who,
					params: p,
					body: {
						...(title === undefined ? {} : { title }),
						...(text === undefined ? {} : { body: text }),
						...(status === undefined ? {} : { state: status === 'done' ? 'closed' : 'open' }),
					},
				});
				now = dataOf('updateIssue', r);
			}
			if (status === 'done' && now) await labelsOff(p, now, true).catch(() => undefined);
			if (status === 'todo' && now) {
				await labelsOff(p, now, false);
				now = { ...now, labels: labelsOf(now).filter((l) => !isInProgress(l)) };
			}
			if (assign?.length) {
				const o = { who, params: p, body: { assignees: assign }, allow: [422] };
				const r = await api.call('addAssignees', o);
				if (r.status === 422) throw new PeopleRefused();
				now = dataOf('addAssignees', r);
			}
			if (unassign?.length) {
				const o = { who, params: p, body: { assignees: unassign } };
				now = dataOf('removeAssignees', await api.call('removeAssignees', o));
			}
			return issueOf(now ?? dataOf('issue', await api.call('issue', { ...read(), params: p })));
		},

		async assignable(signal) {
			const all = await api.list('assignees', { ...read(signal), params }, (d) => d);
			return peopleOf(all).sort((a, b) =>
				a.login.toLowerCase().localeCompare(b.login.toLowerCase()),
			);
		},

		async me(signal) {
			const r = await api.call('user', { ...read(signal), params: {} });
			return { login: dataOf('user', r).login };
		},

		link,
		closedLink: () => `${WEB}${pathOf(repo)}/issues?q=is%3Aissue+is%3Aclosed`,

		parse(url) {
			// The text itself, not `new URL`, which would mend a port, a user name or a backslash.
			const m =
				/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d{0,8})\/?(?:[?#].*)?$/.exec(
					url,
				);
			if (!m?.[1] || !isOurs(m[1])) return null;
			return { host: 'github', repo, number: Number(m[2]) };
		},

		closing: (ref) => (isOurs(ref.repo) ? `Closes #${ref.number}` : null),
	};
}
