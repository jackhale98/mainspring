// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The issues kept for reading offline (types.ts `IssueStore`; phase-5.md 7, ADR-0021 #1): a database of
 * their own, `mainspring-issues`, with one record per account and repository. Never in the plan's
 * database, never committed. Lazy, with Issues.
 *
 * - **Limits.** The first `MAX_ISSUES` issues, in the order given, and the first `MAX_BODY` characters of
 *   each body (never half of a surrogate pair). A kept body may therefore be cut: it is for reading, and
 *   must not be what an edit starts from.
 * - **Nothing kept** is the answer to every failure (no IndexedDB, blocked, full) and to a record that is
 *   not whole: `read` gives null, `write` and `forget` do nothing.
 * - **Sign-out** deletes an account's records through forget.ts, which knows the names used here. A list that was still
 *   loading then is not left behind: after each write the account is looked up, and its records go when it is gone.
 */
import { on, openDb, transact } from '../storage/idb';
import { COLUMNS } from '../work/types';
import { forgetIssues, ISSUES_DB, ISSUES_STORE, type KeptKey } from './forget';
import type { HostPerson, Issue, IssueStore, KeptIssues } from './types';

export const MAX_ISSUES = 500;
export const MAX_BODY = 2000;

const rec = (v: unknown): Record<string, unknown> =>
	typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
const str = (v: unknown): v is string => typeof v === 'string';
const isPerson = (v: unknown): v is HostPerson => str(rec(v)['login']);
const listOf = <T>(v: unknown, is: (x: unknown) => x is T): v is T[] =>
	Array.isArray(v) && v.every(is);

function isIssue(v: unknown): v is Issue {
	const i = rec(v);
	const ref = rec(i['ref']);
	return (
		ref['host'] === 'github' &&
		str(ref['repo']) &&
		Number.isSafeInteger(ref['number']) &&
		// It becomes a link.
		str(i['url']) &&
		i['url'].startsWith('https://') &&
		str(i['title']) &&
		str(i['body']) &&
		COLUMNS.some((c) => c === i['status']) &&
		listOf(i['assignees'], isPerson) &&
		str(i['updatedAt'])
	);
}

/** Whether `v` is a whole `KeptIssues` (module comment, "Nothing kept"). */
function isKept(v: unknown): v is KeptIssues {
	const k = rec(v);
	const repo = rec(k['repo']);
	return (
		listOf(k['issues'], isIssue) &&
		listOf(k['people'], isPerson) &&
		(k['me'] === null || isPerson(k['me'])) &&
		(k['repo'] === null ||
			(typeof repo['public'] === 'boolean' && typeof repo['enabled'] === 'boolean')) &&
		Number.isFinite(k['at'])
	);
}

function cut(body: string): string {
	if (body.length <= MAX_BODY) return body;
	const last = body.charCodeAt(MAX_BODY - 1);
	return body.slice(0, last >= 0xd800 && last <= 0xdbff ? MAX_BODY - 1 : MAX_BODY);
}

const person = (p: HostPerson): HostPerson => ({ login: p.login });

/** A plain copy within the limits: a view's own objects may be proxies, which cannot be stored. */
const plain = (k: KeptIssues): KeptIssues => ({
	issues: k.issues.slice(0, MAX_ISSUES).map((i) => ({
		ref: { host: i.ref.host, repo: i.ref.repo, number: i.ref.number },
		url: i.url,
		title: i.title,
		body: cut(i.body),
		status: i.status,
		assignees: i.assignees.map(person),
		updatedAt: i.updatedAt,
	})),
	people: k.people.map(person),
	me: k.me && person(k.me),
	repo: k.repo && { public: k.repo.public, enabled: k.repo.enabled },
	at: k.at,
});

export interface IssueStoreOptions {
	/** Default `globalThis.indexedDB`; `undefined` stands for a browser without it. */
	readonly indexedDB?: IDBFactory | undefined;
	/** Whether the account is still signed in, asked after a write (module comment, "Sign-out"). */
	readonly signedIn?: (account: string) => Promise<boolean>;
}

export function createIssueStore(o: IssueStoreOptions = {}): IssueStore {
	const factory = 'indexedDB' in o ? o.indexedDB : globalThis.indexedDB;
	let db: Promise<IDBDatabase> | null = null;
	const connect = (): Promise<IDBDatabase> =>
		(db ??= openDb(
			factory,
			ISSUES_DB,
			1,
			(d) => void d.createObjectStore(ISSUES_STORE),
			() => (db = null),
		).catch((e: unknown) => {
			db = null;
			throw e;
		}));
	const key = (account: string, repo: string): KeptKey => [account, repo.toLowerCase()];

	return {
		async read(account, repo) {
			try {
				return await transact(await connect(), [ISSUES_STORE], 'readonly', (t) => {
					let kept: KeptIssues | null = null;
					const r = t.objectStore(ISSUES_STORE).get(key(account, repo)) as IDBRequest<unknown>;
					on(r, (v) => (kept = isKept(v) ? v : null));
					return () => kept;
				});
			} catch {
				return null;
			}
		},
		async write(account, repo, kept) {
			try {
				const record = plain(kept);
				await transact(await connect(), [ISSUES_STORE], 'readwrite', (t) => {
					t.objectStore(ISSUES_STORE).put(record, key(account, repo));
					return () => undefined;
				});
				if (o.signedIn && !(await o.signedIn(account))) await forgetIssues(factory, account);
			} catch {
				// Full or blocked: nothing is kept (module comment).
			}
		},
		forget: (account) => forgetIssues(factory, account),
	};
}
