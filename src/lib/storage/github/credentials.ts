// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The GitHub sign-ins of this browser (phase-4.md 10.1, 18.2; store-types.ts `CredentialStore` is
 * the spec): one record per account, in the `credentials` object store of the storage database
 * (db-schema.ts; key `account`), or only in this page's memory for a session-only sign-in. Never
 * in `localStorage`. Lazy, with the GitHub provider.
 *
 * - **One place per account.** `put` with `device` writes the record to IndexedDB and forgets a
 *   session copy; with `session` it keeps it in memory and deletes any stored record, so choosing
 *   "only this session" leaves no token on the device. `remove` (sign out) deletes both.
 * - **`accounts()` carries no token**, so a view never holds one.
 * - **Damaged records** (not the shape of `GitHubCredential`) are skipped, as if absent.
 * - **Failures** are `StorageFailure`s (idb.ts): `unsupported` without IndexedDB, `quota`. A
 *   session-only sign-in works without IndexedDB.
 */
import { DB_NAME, DB_VERSION, upgradeDb } from '../db-schema';
import { failure, on, openDb, transact } from '../idb';
import type { AccountInfo, CredentialStore, GitHubCredential } from '../store-types';
import { isStorageFailure } from '../types';

const STORE = 'credentials';

export interface CredentialStoreOptions {
	/** Default `globalThis.indexedDB`; `undefined` stands for a browser without it. */
	readonly indexedDB?: IDBFactory | undefined;
	readonly name?: string;
}

const str = (v: unknown): v is string => typeof v === 'string';
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';
const numOrNull = (v: unknown): v is number | null => v === null || typeof v === 'number';

/** Whether `v` is a whole `GitHubCredential` (module comment, "Damaged records"). */
export function isCredential(v: unknown): v is GitHubCredential {
	if (typeof v !== 'object' || v === null) return false;
	const c = v as Record<string, unknown>;
	const perms = c['permissions'];
	return (
		str(c['account']) &&
		c['account'] !== '' &&
		str(c['login']) &&
		(c['kind'] === 'app' || c['kind'] === 'token') &&
		str(c['token']) &&
		c['token'] !== '' &&
		strOrNull(c['refreshToken']) &&
		numOrNull(c['expiresAt']) &&
		numOrNull(c['refreshExpiresAt']) &&
		(perms === null ||
			(typeof perms === 'object' && Object.values(perms as object).every((p) => str(p))))
	);
}

/** A plain copy (structured clone keeps nothing else), so a caller's object is never stored. */
function plain(c: GitHubCredential): GitHubCredential {
	return {
		account: c.account,
		login: c.login,
		kind: c.kind,
		token: c.token,
		refreshToken: c.refreshToken,
		expiresAt: c.expiresAt,
		refreshExpiresAt: c.refreshExpiresAt,
		permissions: c.permissions === null ? null : { ...c.permissions },
	};
}

function info(c: GitHubCredential, keep: AccountInfo['keep']): AccountInfo {
	return { account: c.account, login: c.login, kind: c.kind, expiresAt: c.expiresAt, keep };
}

export function createCredentialStore(o: CredentialStoreOptions = {}): CredentialStore {
	const factory = 'indexedDB' in o ? o.indexedDB : globalThis.indexedDB;
	const session = new Map<string, GitHubCredential>();
	let db: Promise<IDBDatabase> | null = null;
	const run = <T>(mode: IDBTransactionMode, body: (s: IDBObjectStore) => () => T): Promise<T> =>
		(db ??= openDb(factory, o.name ?? DB_NAME, DB_VERSION, upgradeDb, () => (db = null)).catch(
			(e: unknown) => {
				db = null;
				throw e;
			},
		))
			.then((d) => transact(d, [STORE], mode, (t) => body(t.objectStore(STORE))))
			.catch((e: unknown) => Promise.reject(failure(e)));

	const stored = (account: string): Promise<GitHubCredential | null> =>
		run('readonly', (s) => {
			let c: GitHubCredential | null = null;
			on(s.get(account) as IDBRequest<unknown>, (v) => (c = isCredential(v) ? v : null));
			return () => c;
		});
	const drop = (account: string): Promise<void> =>
		run('readwrite', (s) => {
			s.delete(account);
			return () => undefined;
		});

	return {
		async get(account) {
			const mem = session.get(account);
			if (mem) return plain(mem);
			return stored(account);
		},
		async put(c, keep) {
			if (!isCredential(c)) throw new TypeError('credentials: not a GitHub credential');
			const record = plain(c);
			if (keep === 'session') {
				// Nothing of this account stays on the device. Without IndexedDB there was nothing.
				await drop(record.account).catch((e: unknown) => {
					if (!(isStorageFailure(e) && e.error.kind === 'unsupported')) throw e;
				});
				session.set(record.account, record);
				return;
			}
			await run('readwrite', (s) => {
				s.put(record);
				return () => undefined;
			});
			session.delete(record.account);
		},
		async remove(account) {
			session.delete(account);
			await drop(account);
		},
		async accounts() {
			let device: GitHubCredential[] = [];
			try {
				device = await run('readonly', (s) => {
					let all: unknown[] = [];
					on(s.getAll(), (v) => (all = v));
					return () => all.filter(isCredential);
				});
			} catch (e) {
				if (session.size === 0) throw e;
			}
			const out = new Map<string, AccountInfo>();
			for (const c of device) out.set(c.account, info(c, 'device'));
			for (const c of session.values()) out.set(c.account, info(c, 'session'));
			return [...out.values()].sort((a, b) => a.login.localeCompare(b.login));
		},
	};
}
