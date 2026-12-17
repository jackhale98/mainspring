// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The last-schedule cache's database (ADR-0015 #7; schedule-cache.ts): `mainspring-schedules`,
 * version 1, one object store `last` holding a `CachedSchedule` under its `CacheKey` (out of
 * line), with an index on `ranFrom` so that trimming to the newest entries reads keys, never the
 * stored results. Part of the `schedule-cache` chunk; nothing else imports it.
 *
 * - **The connection** opens with the first call and is kept; when the browser closes it (storage
 *   cleared) or another tab asks for a newer version, it is closed and the next call opens it
 *   again.
 * - **Every call rejects on any failure** (the database cannot be opened, a transaction aborts,
 *   `QuotaExceededError`): the cache turns a failure into a miss or no write, never into a
 *   storage failure (#7).
 * - **A call settles when its transaction has committed** (`complete`), so what `put` resolves
 *   has been written.
 */
import type { CachedSchedule, CacheKey } from './schedule-cache';

export const SCHEDULE_DB = 'mainspring-schedules';
const STORE = 'last';
const BY_AGE = 'ranFrom';

function connect(factory: IDBFactory, closed: () => void): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const r = factory.open(SCHEDULE_DB, 1);
		r.onupgradeneeded = () => r.result.createObjectStore(STORE).createIndex(BY_AGE, BY_AGE);
		r.onsuccess = () => {
			const db = r.result;
			db.onclose = db.onversionchange = () => {
				db.close();
				closed();
			};
			resolve(db);
		};
		r.onerror = () => reject(r.error);
	});
}

export class ScheduleDb {
	readonly #factory: IDBFactory;
	#db: Promise<IDBDatabase> | null = null;

	constructor(factory: IDBFactory) {
		this.#factory = factory;
	}

	#open(): Promise<IDBDatabase> {
		const p = (this.#db ??= connect(this.#factory, () => (this.#db = null)).catch((e: unknown) => {
			// Tried again by the next call.
			if (this.#db === p) this.#db = null;
			throw e;
		}));
		return p;
	}

	/** One transaction on `last`; resolves with the request's result once it has committed. */
	async #run<T>(
		mode: IDBTransactionMode,
		body: (s: IDBObjectStore) => IDBRequest<T> | void,
	): Promise<T | undefined> {
		const db = await this.#open();
		return new Promise((resolve, reject) => {
			const t = db.transaction(STORE, mode);
			const req = body(t.objectStore(STORE));
			t.oncomplete = () => resolve(req ? req.result : undefined);
			t.onabort = () => reject(t.error ?? new DOMException('aborted', 'AbortError'));
		});
	}

	/** The stored value under `key`, of whatever shape it has; undefined when there is none. */
	get(key: CacheKey): Promise<unknown> {
		return this.#run('readonly', (s) => s.get(key));
	}

	/** Stores `e` under `key`; past `max` entries, the oldest `ranFrom` go, never `key` itself. */
	async put(key: CacheKey, e: CachedSchedule, max: number): Promise<void> {
		await this.#run('readwrite', (s) => {
			s.put(e, key);
			const n = s.count();
			n.onsuccess = () => {
				let over = n.result - max;
				if (over <= 0) return;
				const c = s.index(BY_AGE).openKeyCursor();
				c.onsuccess = () => {
					const at = c.result;
					if (!at || over <= 0) return;
					if (at.primaryKey !== key) {
						s.delete(at.primaryKey);
						over--;
					}
					at.continue();
				};
			};
		});
	}

	async delete(key: CacheKey): Promise<void> {
		await this.#run('readwrite', (s) => void s.delete(key));
	}

	/** Deletes every entry (plans win the quota, ADR-0015 #7). */
	async clear(): Promise<void> {
		await this.#run('readwrite', (s) => void s.clear());
	}
}
