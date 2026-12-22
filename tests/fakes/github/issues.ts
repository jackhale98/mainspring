// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The fake GitHub's issues (phase-5.md 5.2, ADR-0021): each repository's issues, labels and assignable
 * people, and their JSON. The endpoints that read and change them, with the rules of who may, are in
 * issue-routes.ts.
 *
 * - **Pull requests are issues** in a list, with a `pull_request` key, and share the numbers.
 * - **Labels** ignore case. One that the repository does not have is made when it is put on an issue.
 * - **Time.** A change is stamped with the fake's clock, which then moves on a second (as for a commit),
 *   so two changes never tie in a list. A change of nothing leaves `updated_at` as it was.
 */
import type { FakeGitHub } from './fake-github';
import { isoDate, ownerJson, repoUrl } from './http';
import type { GitRepo } from './store';

export interface SeedIssue {
	readonly title: string;
	readonly body?: string;
	readonly assignees?: readonly string[];
	readonly labels?: readonly string[];
	readonly closed?: boolean;
	readonly pullRequest?: boolean;
	/** Whose issue it is (default `theirs`, someone else, as for `commit`). */
	readonly author?: string;
}
export interface IssueSnapshot {
	readonly number: number;
	readonly title: string;
	readonly body: string;
	readonly state: 'open' | 'closed';
	/** As the repository writes them. */
	readonly labels: string[];
	readonly assignees: string[];
}

interface Label {
	readonly id: number;
	readonly name: string;
	readonly color: string;
	readonly description: string | null;
}
export interface StoredIssue {
	readonly number: number;
	readonly author: string;
	readonly pullRequest: boolean;
	readonly createdAt: number;
	title: string;
	body: string | null;
	closedAt: number | null;
	reopened: boolean;
	/** Keys of the repository's labels. */
	labels: string[];
	assignees: string[];
	updatedAt: number;
}
export interface Tracker {
	enabled: boolean;
	readonly issues: StoredIssue[];
	/** By lower-case name. */
	readonly labels: Map<string, Label>;
	assignable: readonly string[] | null;
}

/** The color GitHub gives a label that was made by putting it on an issue. */
export const PLAIN = 'ededed';
export const keyOf = (label: string): string => label.trim().toLowerCase();

export class FakeIssues {
	private readonly trackers = new Map<string, Tracker>();
	private labelIds = 0;

	constructor(private readonly f: FakeGitHub) {}

	of(r: GitRepo): Tracker {
		const key = r.fullName.toLowerCase();
		let t = this.trackers.get(key);
		if (!t) {
			t = { enabled: true, issues: [], labels: new Map(), assignable: null };
			this.trackers.set(key, t);
		}
		return t;
	}

	// For the tests (fake-github.ts hands these on) ----------------------------------------------

	add(r: GitRepo, s: SeedIssue): number {
		const i = this.make(r, s.author ?? 'theirs', s.title, s.body ?? null, s.pullRequest === true);
		i.labels = this.keys(r, s.labels ?? []);
		i.assignees = [...(s.assignees ?? [])];
		i.closedAt = s.closed ? i.createdAt : null;
		return i.number;
	}
	snapshot(r: GitRepo, n: number): IssueSnapshot {
		const i = this.of(r).issues[n - 1];
		if (!i) throw new Error(`fake GitHub: ${r.fullName} has no issue ${n}`);
		return this.snap(r, i);
	}
	snapshots(r: GitRepo): IssueSnapshot[] {
		return this.of(r).issues.map((i) => this.snap(r, i));
	}
	setAssignable(r: GitRepo, logins: readonly string[]): void {
		this.of(r).assignable = [...logins];
	}
	enabled(r: GitRepo): boolean {
		return this.of(r).enabled;
	}
	setEnabled(r: GitRepo, on: boolean): void {
		this.of(r).enabled = on;
	}
	/** The repository's labels, in the order they were made. */
	labels(r: GitRepo): string[] {
		return [...this.of(r).labels.values()].map((l) => l.name);
	}
	addLabel(r: GitRepo, name: string, color = PLAIN, description: string | null = null): Label {
		const l = { id: 9000 + ++this.labelIds, name: name.trim(), color, description };
		this.of(r).labels.set(keyOf(name), l);
		return l;
	}
	/** Deletes a label from the repository, and so from every issue that has it. */
	deleteLabel(r: GitRepo, name: string): void {
		const t = this.of(r);
		t.labels.delete(keyOf(name));
		for (const i of t.issues) i.labels = i.labels.filter((l) => l !== keyOf(name));
	}

	private snap(r: GitRepo, i: StoredIssue): IssueSnapshot {
		return {
			number: i.number,
			title: i.title,
			body: i.body ?? '',
			state: i.closedAt === null ? 'open' : 'closed',
			labels: i.labels.map((k) => this.of(r).labels.get(k)?.name ?? k),
			assignees: [...i.assignees],
		};
	}

	// Changes ------------------------------------------------------------------------------------

	make(
		r: GitRepo,
		author: string,
		title: string,
		body: string | null,
		pullRequest = false,
	): StoredIssue {
		const { issues } = this.of(r);
		const at = this.f.now();
		const i: StoredIssue = {
			number: issues.length + 1,
			author,
			pullRequest,
			createdAt: at,
			title,
			body,
			closedAt: null,
			reopened: false,
			labels: [],
			assignees: [],
			updatedAt: at,
		};
		issues.push(i);
		this.f.clock.advance(1000);
		return i;
	}

	/** Runs `change`, and stamps the issue when that made a difference. */
	change(i: StoredIssue, change: () => void): void {
		const before = JSON.stringify(i);
		change();
		if (JSON.stringify(i) === before) return;
		i.updatedAt = this.f.now();
		this.f.clock.advance(1000);
	}

	/** The keys of `names`, each made in the repository when it has none. */
	keys(r: GitRepo, names: readonly string[]): string[] {
		for (const n of names) if (!this.of(r).labels.has(keyOf(n))) this.addLabel(r, n);
		return [...new Set(names.map(keyOf))];
	}

	/** Who can be assigned: what a test set, or the owner and everyone whose token has the repository. */
	people(r: GitRepo): string[] {
		const set = this.of(r).assignable;
		const all = set ?? [
			r.owner,
			...[...this.f.tokens.values()]
				.filter((t) => this.f.grantedRepos(t).includes(r))
				.map((t) => t.login),
		];
		return [...new Map(all.map((l) => [l.toLowerCase(), l])).values()];
	}
	allowed(r: GitRepo, logins: readonly string[]): string[] {
		const asked = new Set(logins.map((l) => l.toLowerCase()));
		return this.people(r).filter((l) => asked.has(l.toLowerCase()));
	}

	// Answers ------------------------------------------------------------------------------------

	labelJson(r: GitRepo, key: string): Record<string, unknown> {
		const l = this.of(r).labels.get(key);
		if (!l) throw new Error(`fake GitHub: no label ${key}`);
		return {
			id: l.id,
			node_id: `LA_${l.id}`,
			url: repoUrl(r, `/labels/${encodeURIComponent(l.name)}`),
			name: l.name,
			description: l.description,
			color: l.color,
			default: false,
			archived_at: null,
			archived_by: null,
		};
	}

	json(r: GitRepo, i: StoredIssue): Record<string, unknown> {
		const at = (ms: number): string => isoDate(Math.floor(ms / 1000));
		const url = repoUrl(r, `/issues/${i.number}`);
		const web = `https://github.com/${r.fullName}/${i.pullRequest ? 'pull' : 'issues'}/${i.number}`;
		const pull = {
			url: repoUrl(r, `/pulls/${i.number}`),
			html_url: web,
			diff_url: `${web}.diff`,
			patch_url: `${web}.patch`,
			merged_at: null,
		};
		const people = i.assignees.map((l) => ownerJson(this.f, l));
		return {
			id: r.id * 10_000 + i.number,
			node_id: `I_${r.id}_${i.number}`,
			url,
			repository_url: repoUrl(r),
			labels_url: `${url}/labels{/name}`,
			comments_url: `${url}/comments`,
			events_url: `${url}/events`,
			html_url: web,
			number: i.number,
			state: i.closedAt === null ? 'open' : 'closed',
			state_reason: i.closedAt !== null ? 'completed' : i.reopened ? 'reopened' : null,
			title: i.title,
			body: i.body,
			user: ownerJson(this.f, i.author),
			labels: i.labels.map((k) => {
				// Beside an issue, GitHub's description has a label without this one field.
				const { archived_at: _at, ...label } = this.labelJson(r, k);
				return label;
			}),
			assignee: people[0] ?? null,
			assignees: people,
			milestone: null,
			locked: false,
			active_lock_reason: null,
			comments: 0,
			...(i.pullRequest ? { pull_request: pull } : {}),
			closed_at: i.closedAt === null ? null : at(i.closedAt),
			created_at: at(i.createdAt),
			updated_at: at(i.updatedAt),
			author_association: i.author === r.owner ? 'OWNER' : 'NONE',
		};
	}
}
