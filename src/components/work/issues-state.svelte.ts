// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the Issues part shows and does (phase-5.md 5.2, release 2; ADR-0021): the issues of the
 * repository the plan is in, as a list or a board. Nothing here touches the plan.
 *
 * - **No request before a person opens it** (`show`). What is kept from last time stands at once, and GitHub is
 *   asked: again when it is opened after `STALE_MS`, when the device comes back online, and on Refresh. An answer
 *   for a list that was asked before a change was made is not used, since it could lack the change: the list is asked
 *   again once no change is on its way (`#owed`).
 * - **A change shows at once** where it goes (`#wish`), and goes back with a sentence when GitHub refuses it.
 *   One change of an issue at a time: the next waits for the answer of the one before. GitHub's answer replaces the
 *   issue, so what it dropped shows as it is. A change that failed may have been made all the same, or by half (a move is a
 *   few requests), so the list is loaded again.
 * - **A new issue is sent once.** When the answer is lost the sentence says to look before adding it again, and the list is
 *   loaded again.
 * - **It outlives the view** (IssuesView keeps the last one), so a change on its way when the person looks at another
 *   part still ends here, and what it has to say waits.
 */
import { SvelteMap } from 'svelte/reactivity';
import {
	dropped,
	PeopleRefused,
	type HostPerson,
	type Issue,
	type IssueHost,
	type IssuePatch,
	type IssueRepo,
	type IssueStatus,
	type IssueStore,
	type KeptIssues,
	type NewIssue,
} from '../../lib/issues/types';
import { isStorageFailure, storageError, type StorageError } from '../../lib/storage/types';
import { issueStrings as S } from '../../lib/strings-issues';
import { workStrings as W } from '../../lib/strings-work';
import { COLUMNS, type IssueLayout } from '../../lib/work/types';
import type { CardGroup } from './types';

/** Whose issues show: everyone's, no one's, or a login. */
export type Who = { readonly kind: 'all' } | { readonly kind: 'none' } | { readonly login: string };

/** A list opened again after this long is read again. */
export const STALE_MS = 60_000;
/** The most open issues read (phase-5.md section 7). */
export const MAX_OPEN = 500;
/** The most pages read for it: pull requests are among them, and a busy repository has many. */
export const MAX_PAGES = 10;
/** Of the closed ones: pages are read until this many issues, or `CLOSED_PAGES` pages. */
const CLOSED = 30;
const CLOSED_PAGES = 3;

/** Something to tell the person, over the list. */
export interface IssueNote {
	readonly text: string;
	readonly signIn: boolean;
}

export interface IssuesHost {
	readonly account: string;
	readonly host: IssueHost;
	readonly store: IssueStore;
	/** Whether the account is still signed in on this device. */
	signedIn(): Promise<boolean>;
	online(): boolean;
	now?(): number;
}

const errorOf = (e: unknown): StorageError =>
	isStorageFailure(e) ? e.error : storageError('server', 'issues');
const lower = (s: string): string => s.toLowerCase();

/** The issue as a change leaves it. */
function patched(i: Issue, p: IssuePatch): Issue {
	const off = new Set((p.unassign ?? []).map(lower));
	const on = (p.assign ?? []).filter((l) => !i.assignees.some((a) => lower(a.login) === lower(l)));
	return {
		...i,
		title: p.title ?? i.title,
		body: p.body ?? i.body,
		status: p.status ?? i.status,
		assignees: [...i.assignees, ...on.map((login) => ({ login }))].filter(
			(a) => !off.has(lower(a.login)),
		),
	};
}

export class IssuesState {
	readonly #h: IssuesHost;
	readonly #now: () => number;
	#kept = $state.raw<KeptIssues | null>(null);
	/** GitHub answered in this page: bodies are whole, not cut as the kept ones may be. */
	fresh = $state(false);
	loading = $state(false);
	/** Why the last load failed. */
	problem = $state.raw<StorageError | null>(null);
	note = $state.raw<IssueNote | null>(null);
	/** More open issues than the list reads. */
	cut = $state(false);
	who = $state.raw<Who>({ kind: 'all' });
	layout = $state<IssueLayout>('list');
	open = $state<string | null>(null);
	leaving: string | null = null;
	#doneOpen = $state(false);
	#shut = $state.raw<ReadonlySet<string>>(new Set());
	/** Changes on their way, by issue number, in the order they were made. */
	readonly #wish = new SvelteMap<number, readonly IssuePatch[]>();
	/** New issues on their way. */
	#making = 0;
	/** The list has to be loaded again, once nothing is on its way. */
	#owed = false;
	/** Asked once a page, when it was answered. */
	readonly #have = { people: false, me: false };
	readonly #queue = new Map<number, Promise<unknown>>();
	/** Grows with every change sent or answered: a list asked before it is not used. */
	#edits = 0;
	#abort: AbortController | null = null;
	#read: Promise<void> | null = null;
	#gone = false;

	constructor(h: IssuesHost) {
		this.#h = h;
		this.#now = h.now ?? Date.now;
	}

	readonly at = $derived.by(() => this.#kept?.at ?? null);
	readonly repo = $derived.by((): IssueRepo | null => this.#kept?.repo ?? null);
	readonly me = $derived.by(() => this.#kept?.me?.login ?? null);
	readonly people = $derived.by((): readonly HostPerson[] => this.#kept?.people ?? []);
	readonly loaded = $derived.by(() => this.#kept !== null);
	/** Every issue as it stands, or as it will when the change on its way is answered. */
	readonly issues = $derived.by((): readonly Issue[] =>
		(this.#kept?.issues ?? []).map((i) => (this.#wish.get(i.ref.number) ?? []).reduce(patched, i)),
	);
	readonly shown = $derived.by((): readonly Issue[] => {
		const who = this.who;
		if ('login' in who) {
			const l = lower(who.login);
			return this.issues.filter((i) => i.assignees.some((p) => lower(p.login) === l));
		}
		return who.kind === 'none' ? this.issues.filter((i) => i.assignees.length === 0) : this.issues;
	});
	/** In a list the work under way comes first; a board goes from left to right. */
	readonly groups = $derived.by((): readonly CardGroup<Issue>[] => {
		const order: readonly IssueStatus[] =
			this.layout === 'board' ? COLUMNS : ['doing', 'todo', 'done'];
		return order.map((id) => ({
			id,
			label: W.column[id],
			items: this.shown.filter((i) => i.status === id),
		}));
	});
	/** Everyone who can be assigned or is, the signed-in person first. */
	readonly choices = $derived.by((): readonly string[] => {
		const by = new Map<string, string>();
		for (const p of [...this.people, ...this.issues.flatMap((i) => i.assignees)]) {
			if (!by.has(lower(p.login))) by.set(lower(p.login), p.login);
		}
		const me = this.me === null ? null : lower(this.me);
		return [...by.values()].sort(
			(a, b) => Number(lower(b) === me) - Number(lower(a) === me) || a.localeCompare(b),
		);
	});
	/** Changes are made to what GitHub said in this page, never to what was kept from another visit. */
	readonly canWrite = $derived.by(
		() => this.fresh && this.repo?.enabled !== false && this.#h.online(),
	);

	get closedLink(): string {
		return this.#h.host.closedLink();
	}
	idOf = (i: Issue): string => String(i.ref.number);
	byId(id: string): Issue | undefined {
		return this.issues.find((i) => this.idOf(i) === id);
	}
	isShut(group: string): boolean {
		return group === 'done' ? !this.#doneOpen : this.#shut.has(group);
	}
	toggle(group: string): void {
		if (group === 'done') this.#doneOpen = !this.#doneOpen;
		else {
			const next = new Set(this.#shut);
			if (!next.delete(group)) next.add(group);
			this.#shut = next;
		}
	}
	press(id: string): void {
		this.open = this.open === id ? null : id;
	}

	/** The part is on screen: what is kept, then GitHub's when that is not from just now. */
	async show(): Promise<void> {
		this.#read ??= this.#h.store.read(this.#h.account, this.#h.host.repo).then((k) => {
			if (!this.#gone && this.#kept === null && k) this.#kept = k;
		});
		await this.#read;
		if (this.#gone || !this.#h.online()) return;
		if (this.fresh && this.problem === null && this.#now() - (this.at ?? 0) < STALE_MS) return;
		await this.load();
	}

	async load(): Promise<void> {
		if (this.loading || this.#gone) return;
		this.loading = true;
		this.#owed = false;
		const abort = (this.#abort = new AbortController());
		const edits = this.#edits;
		const { host } = this.#h;
		try {
			const repo = await host.about(abort.signal);
			if (!repo.enabled) {
				if (this.#edits === edits) this.#keep({ issues: [], people: [], me: null, repo });
				this.problem = null;
				return;
			}
			// Without who can be assigned and who is signed in the list still works.
			const [open, closed, people, me] = await Promise.all([
				this.#pages(true, MAX_OPEN, MAX_PAGES, abort.signal),
				this.#pages(false, CLOSED, CLOSED_PAGES, abort.signal),
				this.#have.people ? null : host.assignable(abort.signal).catch(() => null),
				this.#have.me ? null : host.me(abort.signal).catch(() => null),
			]);
			if (this.#gone) return;
			this.problem = null;
			this.#have.people ||= people !== null;
			this.#have.me ||= me !== null;
			const seen = new Set<number>();
			const issues = [...open.items.slice(0, MAX_OPEN), ...closed.items].filter(
				(i) => !seen.has(i.ref.number) && seen.add(i.ref.number),
			);
			if (this.#edits !== edits) this.#owed = true;
			else {
				this.fresh = true;
				this.cut = open.more || open.items.length > MAX_OPEN;
				this.#keep({
					issues,
					people: people ?? this.people,
					me: me ?? this.#kept?.me ?? null,
					repo,
				});
			}
		} catch (e) {
			if (this.#gone) return;
			const error = errorOf(e);
			// Signed out on this device: its issues go from the screen as they went from the browser.
			if (error.kind === 'auth' && !(await this.#h.signedIn().catch(() => true))) {
				this.#kept = null;
				this.fresh = false;
			}
			this.problem = error;
		} finally {
			this.loading = false;
			this.#settle();
		}
	}
	/** Loads again when that is owed and nothing is on its way that the answer could lack. */
	#settle(): void {
		if (this.#owed && this.#wish.size === 0 && this.#making === 0) void this.load();
	}
	async #pages(open: boolean, enough: number, pages: number, signal: AbortSignal) {
		const items: Issue[] = [];
		let cursor: string | null = null;
		for (let n = 0; n < pages && items.length < enough; n++) {
			const page = await this.#h.host.list({ open, ...(cursor ? { cursor } : {}) }, signal);
			items.push(...page.items);
			cursor = page.next;
			if (cursor === null) break;
		}
		return { items, more: cursor !== null };
	}
	#keep(k: Omit<KeptIssues, 'at'>, at = this.#now()): void {
		this.#kept = { ...k, at };
		void this.#h.store.write(this.#h.account, this.#h.host.repo, this.#kept);
	}
	#put(issue: Issue): void {
		const k = this.#kept;
		if (!k || this.#gone) return;
		const at = k.issues.findIndex((i) => i.ref.number === issue.ref.number);
		const issues = at < 0 ? [issue, ...k.issues] : k.issues.map((i, n) => (n === at ? issue : i));
		this.#keep({ ...k, issues }, k.at);
	}
	#say(what: string, e: StorageError): void {
		this.note = { text: `${what} ${S.why(e)}`, signIn: e.kind === 'auth' };
	}

	/** Adds an issue; true when GitHub made it. */
	async create(i: NewIssue): Promise<boolean> {
		this.note = null;
		this.#edits++;
		this.#making++;
		try {
			const made = await this.#h.host.create(i);
			this.#put(made);
			this.#missing(i.assignees, made);
			return true;
		} catch (e) {
			if (e instanceof PeopleRefused) {
				this.note = {
					text: `${S.failed.create} ${S.dropped(i.assignees ?? [])}`,
					signIn: false,
				};
				return false;
			}
			const error = errorOf(e);
			// Refused: safe to try again. Without an answer GitHub may have made it.
			if (error.kind === 'server' || error.kind === 'offline') {
				this.note = { text: S.failed.createUnsure, signIn: false };
				this.#owed = true;
			} else this.#say(S.failed.create, error);
			return false;
		} finally {
			this.#edits++;
			this.#making--;
			this.#settle();
		}
	}

	/** Changes an issue; true when GitHub took it. */
	update(issue: Issue, patch: IssuePatch): Promise<boolean> {
		const n = issue.ref.number;
		this.note = null;
		this.#edits++;
		this.#wish.set(n, [...(this.#wish.get(n) ?? []), patch]);
		const run = async (): Promise<boolean> => {
			try {
				const now = await this.#h.host.update(issue.ref, patch);
				this.#put(now);
				this.#missing(patch.assign, now);
				if (patch.body !== undefined && now.body.trim() !== patch.body.trim()) {
					this.note = { text: S.failed.taken(n), signIn: false };
					return false;
				}
				return true;
			} catch (e) {
				this.#refused(n, patch, e);
				return false;
			} finally {
				this.#edits++;
				const left = (this.#wish.get(n) ?? []).filter((p) => p !== patch);
				if (left.length > 0) this.#wish.set(n, left);
				else {
					this.#wish.delete(n);
					this.#queue.delete(n);
				}
				this.#settle();
			}
		};
		const mine = (this.#queue.get(n) ?? Promise.resolve()).then(run);
		this.#queue.set(n, mine);
		return mine;
	}
	#refused(n: number, patch: IssuePatch, e: unknown): void {
		this.#owed = true;
		if (e instanceof PeopleRefused) {
			this.note = { text: S.dropped(patch.assign ?? []), signIn: false };
			return;
		}
		const error = errorOf(e);
		if (error.kind === 'server' || error.kind === 'offline') {
			this.note = { text: S.failed.unsure(n), signIn: false };
		} else this.#say(S.failed.update(n), error);
	}
	#missing(asked: readonly string[] | undefined, now: Issue): void {
		const gone = dropped(asked ?? [], now);
		if (gone.length > 0) this.note = { text: S.dropped(gone), signIn: false };
	}

	async move(issue: Issue, to: IssueStatus): Promise<boolean> {
		if (issue.status === to || !this.canWrite) return false;
		const id = this.idOf(issue);
		this.leaving = to === 'doing' ? null : id;
		return this.update(issue, { status: to });
	}

	dispose(): void {
		this.#gone = true;
		this.#abort?.abort();
	}
}
