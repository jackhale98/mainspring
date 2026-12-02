// SPDX-License-Identifier: GPL-2.0-or-later
// The one database's schema (db-schema.ts; phase-4.md 6.2): whichever of the local store and the
// folder handles opens it first creates every store, so the upgrade has to make all of them, with
// the key paths the stores rely on.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { DB_NAME, DB_VERSION, upgradeDb } from './db-schema';
import { openDb } from './idb';

describe('upgradeDb', () => {
	it('creates plans and credentials with their key paths and the other stores out of line', async () => {
		const db = await openDb(new IDBFactory(), DB_NAME, DB_VERSION, upgradeDb, () => undefined);
		expect([...db.objectStoreNames].sort()).toEqual(
			['credentials', 'files', 'handles', 'meta', 'plans', 'sync'].sort(),
		);
		const t = db.transaction([...db.objectStoreNames], 'readonly');
		expect(t.objectStore('plans').keyPath).toBe('id');
		expect(t.objectStore('credentials').keyPath).toBe('account');
		for (const s of ['files', 'sync', 'meta', 'handles']) {
			expect(t.objectStore(s).keyPath).toBeNull();
		}
		db.close();
	});

	it('keeps the stored data when the same version is opened again', async () => {
		const f = new IDBFactory();
		const first = await openDb(f, DB_NAME, DB_VERSION, upgradeDb, () => undefined);
		await new Promise<void>((resolve, reject) => {
			const t = first.transaction('meta', 'readwrite');
			t.objectStore('meta').put('v', 'k');
			t.oncomplete = () => resolve();
			t.onerror = () => reject(new Error('put failed'));
		});
		first.close();
		const again = await openDb(f, DB_NAME, DB_VERSION, upgradeDb, () => undefined);
		const got = await new Promise((resolve) => {
			const r = again.transaction('meta').objectStore('meta').get('k');
			r.onsuccess = () => resolve(r.result);
		});
		expect(got).toBe('v');
		again.close();
	});
});
