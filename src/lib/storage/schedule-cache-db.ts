// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The last-schedule cache's database (ADR-0015 #7; schedule-cache.ts): `mainspring-schedules`,
 * version 1, one object store `last` holding a `CachedSchedule` under its `CacheKey` (out of
 * line), with an index on `ranFrom` so that trimming to the newest entries reads keys, never the
 * stored results. Part of the `schedule-cache` chunk; nothing else imports it.
 *
 * - **The connection** opens with the first call and is kept; when the browser closes it (storage
 *   cleared) or another tab asks for a newer version, it is closed and the next call opens it
 *   again. An open that has not settled after `openTimeoutMs` (WebKit's can hang, ADR-0015 #8)
 *   rejects with a `TimeoutError`, the next call opens again, and a connection that still arrives
 *   later is closed (review, 2026-12-17).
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
/** How long an open may take before it is given up (module comment). */
export const OPEN_TIMEOUT_MS = 3000;

function connect(factory: IDBFactory, closed: () => void, ms: number): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		let late = false;
		const timer = setTimeout(() => {
			late = true;
			reject(new DOMException('the schedule database did not open', 'TimeoutError'));
		}, ms);
		const r = factory.open(SCHEDULE_DB, 1);
		r.onupgradeneeded = () => r.result.createObjectStore(STORE).createIndex(BY_AGE, BY_AGE);
		r.onsuccess = () => {
			clearTimeout(timer);
			const db = r.result;
			if (late) return db.close();
			db.onclose = db.onversionchange = () => {
				db.close();
				closed();
			};
			resolve(db);
		};
		r.onerror = () => {
			clearTimeout(timer);
			reject(r.error);
		};
	});
}

export interface ScheduleDbOptions {
	/** Default `OPEN_TIMEOUT_MS`. */
	readonly openTimeoutMs?: number;
}

export class ScheduleDb {
	readonly #factory: IDBFactory;
	readonly #openMs: number;
	#db: Promise<IDBDatabase> | null = null;

	constructor(factory: IDBFactory, o: ScheduleDbOptions = {}) {
		this.#factory = factory;
		this.#openMs = o.openTimeoutMs ?? OPEN_TIMEOUT_MS;
	}

	#open(): Promise<IDBDatabase> {
		const closed = () => (this.#db = null);
		const p = (this.#db ??= connect(this.#factory, closed, this.#openMs).catch((e: unknown) => {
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
