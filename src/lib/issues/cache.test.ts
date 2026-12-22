// SPDX-License-Identifier: GPL-2.0-or-later
// The issues kept for reading offline (cache.ts; phase-5.md 7): per account and repository, within its
// limits, "nothing kept" for a damaged record and for storage that does not work.
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { openDb, transact } from '../storage/idb';
import { createIssueStore, MAX_BODY, MAX_ISSUES } from './cache';
import { ISSUES_DB, ISSUES_STORE } from './forget';
import type { Issue, KeptIssues } from './types';

const issue = (number: number, o: Partial<Issue> = {}): Issue => ({
	ref: { host: 'github', repo: 'octo/plans', number },
	url: `https://github.com/octo/plans/issues/${number}`,
	title: `Issue ${number}`,
	body: 'text',
	status: 'todo',
	assignees: [{ login: 'ana-dev' }],
	updatedAt: '2026-01-01T00:00:00Z',
	...o,
});
const kept = (o: Partial<KeptIssues> = {}): KeptIssues => ({
	issues: [issue(1), issue(2, { status: 'done' })],
	people: [{ login: 'ana-dev' }],
	me: { login: 'octo' },
	repo: { public: false, enabled: true },
	at: 1_767_225_600_000,
	...o,
});

/** Puts `value` in the database as a record of `octo/plans`, past the store's own checks. */
async function plant(factory: IDBFactory, value: unknown): Promise<void> {
	const db = await openDb(
		factory,
		ISSUES_DB,
		1,
		(d) => void d.createObjectStore(ISSUES_STORE),
		() => undefined,
	);
	await transact(db, [ISSUES_STORE], 'readwrite', (t) => {
		t.objectStore(ISSUES_STORE).put(value, ['1', 'octo/plans']);
		return () => undefined;
	});
	db.close();
}

describe('the issues kept (phase-5.md 7)', () => {
	it('gives back what was written, on a later visit too, whatever the case of the name', async () => {
		const indexedDB = new IDBFactory();
		const store = createIssueStore({ indexedDB });
		expect(await store.read('1', 'octo/plans')).toBeNull();
		await store.write('1', 'Octo/Plans', kept());
		expect(await store.read('1', 'octo/plans')).toEqual(kept());
		expect(await createIssueStore({ indexedDB }).read('1', 'octo/PLANS')).toEqual(kept());
		await store.write('1', 'octo/plans', kept({ issues: [], me: null, repo: null }));
		expect(await store.read('1', 'octo/plans')).toEqual(kept({ issues: [], me: null, repo: null }));
	});

	it('keeps accounts and repositories apart, and forgets one account', async () => {
		const store = createIssueStore({ indexedDB: new IDBFactory() });
		await store.write('1', 'octo/plans', kept({ at: 1 }));
		await store.write('1', 'octo/other', kept({ at: 2 }));
		await store.write('10', 'octo/plans', kept({ at: 3 }));
		await store.forget('1');
		expect(await store.read('1', 'octo/plans')).toBeNull();
		expect(await store.read('1', 'octo/other')).toBeNull();
		expect((await store.read('10', 'octo/plans'))?.at).toBe(3);
	});

	it('keeps 500 issues, and 2,000 characters of a body without half a character', async () => {
		const store = createIssueStore({ indexedDB: new IDBFactory() });
		const issues = Array.from({ length: MAX_ISSUES + 20 }, (_x, i) => issue(i + 1));
		await store.write('1', 'octo/plans', kept({ issues }));
		const numbers = (await store.read('1', 'octo/plans'))?.issues.map((i) => i.ref.number);
		expect(numbers).toEqual(issues.slice(0, 500).map((i) => i.ref.number));

		const face = '\u{1F600}';
		const bodies = [
			'a'.repeat(MAX_BODY),
			'a'.repeat(MAX_BODY + 1),
			'a'.repeat(MAX_BODY - 1) + face,
			'a'.repeat(MAX_BODY - 2) + face + 'b',
		];
		await store.write(
			'1',
			'octo/plans',
			kept({ issues: bodies.map((body) => issue(1, { body })) }),
		);
		expect((await store.read('1', 'octo/plans'))?.issues.map((i) => i.body)).toEqual([
			'a'.repeat(2000),
			'a'.repeat(2000),
			'a'.repeat(1999),
			'a'.repeat(1998) + face,
		]);
	});

	it('stores a plain copy, so a view may give its own proxies', async () => {
		const store = createIssueStore({ indexedDB: new IDBFactory() });
		const proxied = <T extends object>(o: T): T =>
			new Proxy(o, {
				get: (t, k, r) => {
					const v: unknown = Reflect.get(t, k, r);
					return typeof v === 'object' && v !== null ? proxied(v) : v;
				},
			});
		await store.write('1', 'octo/plans', proxied(kept()));
		expect(await store.read('1', 'octo/plans')).toEqual(kept());
	});

	it.each([
		['text', 'nothing'],
		['null', null],
		['no issues', { ...kept(), issues: undefined }],
		['an issue without a title', kept({ issues: [{ ...issue(1), title: 7 } as unknown as Issue] })],
		['a status it does not know', kept({ issues: [issue(1, { status: 'later' as 'todo' })] })],
		['a link that runs code', kept({ issues: [issue(1, { url: 'javascript:alert(1)' })] })],
		['an assignee without a login', kept({ issues: [issue(1, { assignees: [{} as never] })] })],
		['people that are no list', { ...kept(), people: {} }],
		['me as text', { ...kept(), me: 'octo' }],
		['half a repository', { ...kept(), repo: { public: true } }],
		['no time', { ...kept(), at: null }],
	])('reads a record of the wrong shape as nothing: %s', async (_name, value) => {
		const indexedDB = new IDBFactory();
		await plant(indexedDB, value);
		expect(await createIssueStore({ indexedDB }).read('1', 'octo/plans')).toBeNull();
	});

	it('keeps nothing, and rejects nothing, without IndexedDB, blocked or full', async () => {
		const blocked = {
			open: () => {
				throw new DOMException('no', 'SecurityError');
			},
		} as unknown as IDBFactory;
		for (const indexedDB of [undefined, blocked]) {
			const store = createIssueStore({ indexedDB });
			await expect(store.write('1', 'octo/plans', kept())).resolves.toBeUndefined();
			await expect(store.read('1', 'octo/plans')).resolves.toBeNull();
			await expect(store.forget('1')).resolves.toBeUndefined();
		}
		const indexedDB = new IDBFactory();
		const store = createIssueStore({ indexedDB });
		await store.write('1', 'octo/plans', kept({ at: 1 }));
		const db = await openDb(
			indexedDB,
			ISSUES_DB,
			1,
			() => undefined,
			() => undefined,
		);
		const proto = Object.getPrototypeOf(
			db.transaction(ISSUES_STORE).objectStore(ISSUES_STORE),
		) as IDBObjectStore;
		const put = vi.spyOn(proto, 'put').mockImplementation(() => {
			throw new DOMException('full', 'QuotaExceededError');
		});
		await expect(store.write('1', 'octo/plans', kept({ at: 2 }))).resolves.toBeUndefined();
		expect(put).toHaveBeenCalled();
		put.mockRestore();
		expect((await store.read('1', 'octo/plans'))?.at).toBe(1);
	});

	it('leaves nothing behind when the account was signed out before the write', async () => {
		const indexedDB = new IDBFactory();
		let signedIn = true;
		const store = createIssueStore({ indexedDB, signedIn: async () => signedIn });
		await store.write('1', 'octo/plans', kept());
		expect(await store.read('1', 'octo/plans')).not.toBeNull();
		signedIn = false;
		await store.write('1', 'octo/plans', kept());
		expect(await store.read('1', 'octo/plans')).toBeNull();
	});
});
