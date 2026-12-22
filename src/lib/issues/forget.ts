// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Deleting an account's kept issues (cache.ts) when it is signed out (phase-5.md 7). Apart from the cache,
 * and small, because the GitHub client carries it (github-client.ts): a sign-out has to delete them where
 * Issues was not opened on this visit, and offline.
 *
 * - **No database is made** where there is none: opening one that does not exist starts an upgrade from
 *   nothing, and aborting that leaves nothing.
 * - **It never rejects and never hangs**: a sign-out goes on without it. A browser's open can hang
 *   (ADR-0015 #8), so it is waited for `FORGET_MS` at most; one that opens later still deletes.
 */
import { on, transact } from '../storage/idb';

export const ISSUES_DB = 'mainspring-issues';
export const ISSUES_STORE = 'kept';
/** The longest a sign-out waits for this. */
export const FORGET_MS = 3000;

/** A record's key: whose, and which repository (names ignore case). */
export type KeptKey = [account: string, repo: string];

export function forgetIssues(factory: IDBFactory | undefined, account: string): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, FORGET_MS);
		const done = (): void => {
			clearTimeout(timer);
			resolve();
		};
		try {
			const r = factory!.open(ISSUES_DB);
			r.onupgradeneeded = () => r.transaction?.abort();
			r.onerror = done;
			r.onsuccess = () => {
				const db = r.result;
				const deleted = transact(db, [ISSUES_STORE], 'readwrite', (t) => {
					const s = t.objectStore(ISSUES_STORE);
					on(s.getAllKeys(), (keys) => {
						for (const k of keys) if ((k as KeptKey)[0] === account) s.delete(k);
					});
					return () => undefined;
				});
				void deleted
					.catch(() => undefined)
					.then(() => {
						db.close();
						done();
					});
			};
		} catch {
			done();
		}
	});
}
