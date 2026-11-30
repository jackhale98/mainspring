// SPDX-License-Identifier: GPL-2.0-or-later
// The credential store (credentials.ts; store-types.ts `CredentialStore`; phase-4.md 10.1, 18.2)
// on fake-indexeddb: kept on the device or for the session only, never in localStorage,
// `accounts()` without tokens, sign out deletes both, damaged records skipped.
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DB_NAME, DB_VERSION, upgradeDb } from '../db-schema';
import type { GitHubCredential } from '../store-types';
import { createCredentialStore, isCredential } from './credentials';

const cred = (over: Partial<GitHubCredential> = {}): GitHubCredential => ({
	account: '101',
	login: 'octo',
	kind: 'app',
	token: 'SECRET-access',
	refreshToken: 'SECRET-refresh',
	expiresAt: 1000,
	refreshExpiresAt: 2000,
	permissions: { contents: 'write', metadata: 'read' },
	...over,
});

/** Every record in the database's `credentials` store, raw. */
async function stored(idb: IDBFactory): Promise<unknown[]> {
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		const r = idb.open(DB_NAME, DB_VERSION);
		r.onupgradeneeded = () => upgradeDb(r.result);
		r.onsuccess = () => resolve(r.result);
		r.onerror = () => reject(r.error);
	});
	return new Promise((resolve) => {
		const r = db.transaction('credentials').objectStore('credentials').getAll();
		r.onsuccess = () => {
			resolve(r.result);
			db.close();
		};
	});
}

afterEach(() => vi.restoreAllMocks());

describe('the credential store (10.1)', () => {
	it('keeps a sign-in on the device, and gives accounts without their tokens', async () => {
		const idb = new IDBFactory();
		const s = createCredentialStore({ indexedDB: idb });
		await s.put(cred(), 'device');
		expect(await s.get('101')).toEqual(cred());
		expect(await stored(idb)).toEqual([cred()]);
		const accounts = await s.accounts();
		expect(accounts).toEqual([
			{ account: '101', login: 'octo', kind: 'app', expiresAt: 1000, keep: 'device' },
		]);
		expect(JSON.stringify(accounts)).not.toContain('SECRET');
		// Another instance (a reload) finds it.
		expect(await createCredentialStore({ indexedDB: idb }).get('101')).toEqual(cred());
	});

	it('keeps a session-only sign-in in memory, and deletes a stored one of that account', async () => {
		const idb = new IDBFactory();
		const s = createCredentialStore({ indexedDB: idb });
		await s.put(cred(), 'device');
		await s.put(cred({ token: 'SECRET-session' }), 'session');
		expect(await stored(idb)).toEqual([]);
		expect((await s.get('101'))?.token).toBe('SECRET-session');
		expect((await s.accounts()).map((a) => a.keep)).toEqual(['session']);
		expect(await createCredentialStore({ indexedDB: idb }).get('101')).toBeNull();
		// Back to the device: the memory copy goes.
		await s.put(cred({ token: 'SECRET-device' }), 'device');
		expect((await s.accounts()).map((a) => a.keep)).toEqual(['device']);
		expect((await s.get('101'))?.token).toBe('SECRET-device');
	});

	it('signs out from both places', async () => {
		const idb = new IDBFactory();
		const s = createCredentialStore({ indexedDB: idb });
		await s.put(cred(), 'device');
		await s.put(cred({ account: '202', login: 'other' }), 'session');
		await s.remove('101');
		await s.remove('202');
		expect(await s.get('101')).toBeNull();
		expect(await s.get('202')).toBeNull();
		expect(await s.accounts()).toEqual([]);
		expect(await stored(idb)).toEqual([]);
	});

	it('never touches localStorage', async () => {
		const ls = { setItem: vi.fn(), getItem: vi.fn(), removeItem: vi.fn() };
		vi.stubGlobal('localStorage', ls);
		const s = createCredentialStore({ indexedDB: new IDBFactory() });
		await s.put(cred(), 'device');
		await s.put(cred({ account: '9' }), 'session');
		await s.accounts();
		await s.remove('101');
		expect(ls.setItem).not.toHaveBeenCalled();
		expect(ls.getItem).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});

	it('lists accounts by login and skips damaged records', async () => {
		const idb = new IDBFactory();
		const s = createCredentialStore({ indexedDB: idb });
		await s.put(cred({ account: '2', login: 'zed', kind: 'token', refreshToken: null }), 'device');
		await s.put(cred({ account: '3', login: 'amy' }), 'device');
		const db = await new Promise<IDBDatabase>((resolve) => {
			const r = idb.open(DB_NAME, DB_VERSION);
			r.onsuccess = () => resolve(r.result);
		});
		await new Promise<void>((resolve) => {
			const t = db.transaction('credentials', 'readwrite');
			t.objectStore('credentials').put({ account: '4', token: 7 });
			t.oncomplete = () => resolve();
		});
		db.close();
		expect((await s.accounts()).map((a) => a.login)).toEqual(['amy', 'zed']);
		expect(await s.get('4')).toBeNull();
	});

	it('refuses to keep what is not a credential', async () => {
		const s = createCredentialStore({ indexedDB: new IDBFactory() });
		await expect(s.put({ ...cred(), token: '' }, 'device')).rejects.toThrow(TypeError);
		expect(isCredential(cred())).toBe(true);
		expect(isCredential({ ...cred(), kind: 'oauth' })).toBe(false);
		expect(isCredential({ ...cred(), permissions: { contents: 1 } })).toBe(false);
	});

	it('without IndexedDB: a session-only sign-in works, keeping one on the device is unsupported', async () => {
		const s = createCredentialStore({ indexedDB: undefined });
		await s.put(cred(), 'session');
		expect((await s.get('101'))?.token).toBe('SECRET-access');
		expect((await s.accounts()).map((a) => a.keep)).toEqual(['session']);
		await expect(s.put(cred(), 'device')).rejects.toMatchObject({ error: { kind: 'unsupported' } });
		await expect(s.get('999')).rejects.toMatchObject({ error: { kind: 'unsupported' } });
	});
});
