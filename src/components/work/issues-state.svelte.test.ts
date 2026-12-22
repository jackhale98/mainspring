// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// What Issues shows around its requests (issues-state.svelte.ts), over a host that answers when told: nothing is asked
// before it is opened, a change shows at once and goes back when it is refused, an answer older than a
// change is not used, and a new issue is never sent twice.
import { describe, expect, it, vi } from 'vitest';
import {
	PeopleRefused,
	type Issue,
	type IssueHost,
	type IssuePatch,
	type KeptIssues,
} from '../../lib/issues/types';
import { StorageFailure, storageError, type StorageErrorKind } from '../../lib/storage/types';
import { issueStrings as S } from '../../lib/strings-issues';
import { IssuesState, MAX_OPEN, STALE_MS } from './issues-state.svelte';

const issue = (number: number, o: Partial<Issue> = {}): Issue => ({
	ref: { host: 'github', repo: 'me/plans', number },
	url: `https://github.com/me/plans/issues/${number}`,
	title: `Issue ${number}`,
	body: '',
	status: 'todo',
	assignees: [],
	updatedAt: '2026-01-01T00:00:00Z',
	...o,
});
const fail = (kind: StorageErrorKind) => new StorageFailure(storageError(kind, 'test'));
function later<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((a, b) => ([resolve, reject] = [a, b]));
	return { promise, resolve, reject };
}

function setup(kept: KeptIssues | null = null) {
	let all: Issue[] = [issue(1), issue(2, { status: 'doing', assignees: [{ login: 'Ana' }] })];
	let time = 1_000_000;
	let online = $state(true);
	let signedIn = true;
	const host = {
		id: 'github',
		repo: 'me/plans',
		about: vi.fn(async () => ({ public: false, enabled: true })),
		list: vi.fn(async (q: { open: boolean; cursor?: string }) => ({
			items: all.filter((i) => (i.status !== 'done') === q.open),
			next: null as string | null,
		})),
		assignable: vi.fn(async () => [{ login: 'ana' }, { login: 'me' }]),
		me: vi.fn(async () => ({ login: 'me' })),
		create: vi.fn(async (i: { title: string }) => issue(9, { title: i.title })),
		update: vi.fn(async (r: { number: number }, p: IssuePatch): Promise<Issue> => {
			const { assign, unassign, ...rest } = p;
			const i = all.find((x) => x.ref.number === r.number)!;
			const people = [...i.assignees, ...(assign ?? []).map((login) => ({ login }))];
			return {
				...i,
				...rest,
				assignees: people.filter((x) => !unassign?.includes(x.login)),
			};
		}),
	};
	const store = {
		read: vi.fn(async () => kept),
		write: vi.fn(async () => undefined),
		forget: vi.fn(async () => undefined),
	};
	const s = new IssuesState({
		account: '1',
		host: host as unknown as IssueHost,
		store,
		signedIn: async () => signedIn,
		online: () => online,
		now: () => time,
	});
	return {
		s,
		host,
		store,
		set: (i: Issue[]) => (all = i),
		pass: (ms: number) => (time += ms),
		signOut: () => (signedIn = false),
		connect: (v: boolean) => (online = v),
		status: (n: number) => s.byId(String(n))?.status,
	};
}

describe('the issues', () => {
	it('asks for nothing before it is opened, and again only after a while', async () => {
		const { s, host, pass, store } = setup();
		expect(host.list).not.toHaveBeenCalled();
		expect(s.canWrite).toBe(false);
		await s.show();
		expect(s.issues.map((i) => i.ref.number)).toEqual([1, 2]);
		expect(s.choices).toEqual(['me', 'ana']);
		expect(s.canWrite).toBe(true);
		expect(store.write).toHaveBeenCalledOnce();
		expect(host.list).toHaveBeenCalledTimes(2);
		await s.show();
		expect(host.list).toHaveBeenCalledTimes(2);
		pass(STALE_MS);
		await s.show();
		expect(host.list).toHaveBeenCalledTimes(4);
		expect(host.assignable).toHaveBeenCalledOnce();
	});

	it('shows what was kept while offline, and changes nothing', async () => {
		const { s, host, connect } = setup({
			issues: [issue(5)],
			people: [],
			me: null,
			repo: { public: false, enabled: true },
			at: 42,
		});
		connect(false);
		await s.show();
		expect([s.at, s.issues.length, s.canWrite]).toEqual([42, 1, false]);
		expect(await s.move(s.issues[0]!, 'done')).toBe(false);
		expect(host.about).not.toHaveBeenCalled();
		expect(host.update).not.toHaveBeenCalled();
		connect(true);
		await s.show();
		expect(s.canWrite).toBe(true);
	});

	it('moves a card at once, and puts it back when GitHub refuses', async () => {
		const { s, host, status } = setup();
		await s.show();
		const answer = later<Issue>();
		host.update.mockReturnValueOnce(answer.promise);
		const moved = s.move(s.byId('1')!, 'doing');
		expect(status(1)).toBe('doing');
		answer.reject(fail('permission'));
		expect(await moved).toBe(false);
		expect(status(1)).toBe('todo');
		expect(s.note?.text).toBe(`${S.failed.update(1)} ${S.why(storageError('permission', ''))}`);
	});

	it('sends two changes of one issue one after the other', async () => {
		const { s, host, status } = setup();
		await s.show();
		const first = later<Issue>();
		host.update.mockReturnValueOnce(first.promise);
		const a = s.move(s.byId('1')!, 'doing');
		const b = s.move(s.byId('1')!, 'done');
		await Promise.resolve();
		expect(host.update).toHaveBeenCalledOnce();
		first.resolve(issue(1, { status: 'doing' }));
		expect(await a).toBe(true);
		expect(status(1)).toBe('done');
		expect(await b).toBe(true);
		expect([status(1), host.update.mock.calls.length]).toEqual(['done', 2]);
	});

	it('does not use a list that was asked before a change', async () => {
		const { s, host, status, set } = setup();
		await s.show();
		const old = later<{ items: Issue[]; next: null }>();
		host.list.mockReturnValueOnce(old.promise);
		const load = s.load();
		await vi.waitFor(() => expect(host.list).toHaveBeenCalledTimes(4));
		await s.move(s.byId('1')!, 'done');
		set([issue(1, { status: 'done' }), issue(2)]);
		old.resolve({ items: [issue(1), issue(2)], next: null });
		await load;
		expect(status(1)).toBe('done');
		expect(host.list).toHaveBeenCalledTimes(6);
	});

	it('says whom GitHub did not assign', async () => {
		const { s, host } = setup();
		await s.show();
		host.update.mockResolvedValueOnce(issue(1, { assignees: [{ login: 'me' }] }));
		await s.update(s.byId('1')!, { assign: ['me', 'ben'] });
		expect(s.note?.text).toBe(S.dropped(['ben']));
		expect(s.byId('1')?.assignees).toEqual([{ login: 'me' }]);
		// Or it refuses the whole change: the person goes away again, and is named.
		host.update.mockRejectedValueOnce(new PeopleRefused());
		const refused = s.update(s.byId('1')!, { assign: ['zoe'] });
		expect(s.byId('1')?.assignees.map((p) => p.login)).toContain('zoe');
		expect(await refused).toBe(false);
		expect(s.note?.text).toBe(S.dropped(['zoe']));
		expect(s.byId('1')?.assignees.map((p) => p.login)).not.toContain('zoe');
		host.create.mockRejectedValueOnce(new PeopleRefused());
		expect(await s.create({ title: 'X', assignees: ['zoe'] })).toBe(false);
		expect(s.note?.text).toBe(`${S.failed.create} ${S.dropped(['zoe'])}`);
	});

	it('sends a new issue once: without an answer it looks instead', async () => {
		const { s, host } = setup();
		await s.show();
		expect(await s.create({ title: 'New' })).toBe(true);
		expect(s.issues[0]?.title).toBe('New');
		host.create.mockRejectedValueOnce(fail('offline'));
		expect(await s.create({ title: 'Lost' })).toBe(false);
		expect(s.note?.text).toBe(S.failed.createUnsure);
		await vi.waitFor(() => expect(host.list).toHaveBeenCalledTimes(4));
		host.create.mockRejectedValueOnce(fail('auth'));
		await s.create({ title: 'Refused' });
		expect(s.note).toMatchObject({ signIn: true });
		expect(host.create).toHaveBeenCalledTimes(3);
	});

	it('filters by person, whatever the case, and orders a list and a board', async () => {
		const { s } = setup();
		await s.show();
		s.who = { login: 'ana' };
		expect(s.shown.map((i) => i.ref.number)).toEqual([2]);
		s.who = { kind: 'none' };
		expect(s.shown.map((i) => i.ref.number)).toEqual([1]);
		expect(s.groups.map((g) => g.id)).toEqual(['doing', 'todo', 'done']);
		s.layout = 'board';
		expect(s.groups.map((g) => g.id)).toEqual(['todo', 'doing', 'done']);
		expect([s.isShut('done'), s.isShut('todo')]).toEqual([true, false]);
	});

	it('stops at the most it reads, and says when issues are off or not allowed', async () => {
		const { s, host, pass } = setup();
		let page = 0;
		host.list.mockImplementation(async (q) => ({
			items: q.open ? Array.from({ length: 100 }, (_, i) => issue(page * 100 + i + 1)) : [],
			next: q.open ? String(++page + 1) : null,
		}));
		await s.show();
		expect([s.issues.length, s.cut]).toEqual([MAX_OPEN, true]);
		host.about.mockRejectedValueOnce(fail('permission'));
		await s.load();
		expect(s.problem?.kind).toBe('permission');
		pass(STALE_MS);
		host.about.mockResolvedValueOnce({ public: false, enabled: false });
		await s.show();
		expect([s.repo?.enabled, s.issues.length, s.canWrite]).toEqual([false, 0, false]);
	});

	it('loads again after a change that may have been made all the same', async () => {
		const { s, host, set, status } = setup();
		await s.show();
		for (const [kind, note] of [
			['offline', S.failed.unsure(1)],
			['permission', `${S.failed.update(1)} ${S.why(storageError('permission', ''))}`],
		] as const) {
			host.list.mockClear();
			host.update.mockRejectedValueOnce(fail(kind));
			// GitHub made it, but its answer was lost, or a later step was refused.
			const now = kind === 'offline' ? 'done' : 'doing';
			set([issue(1, { status: now }), issue(2)]);
			expect(await s.move(s.byId('1')!, kind === 'offline' ? 'done' : 'todo'), kind).toBe(false);
			expect(s.note?.text).toBe(note);
			await vi.waitFor(() => expect(status(1)).toBe(now));
			expect(host.list).toHaveBeenCalledTimes(2);
		}
	});

	it('owes a load that a change overtook until the change is answered', async () => {
		const { s, host } = setup();
		await s.show();
		const answer = later<Issue>();
		host.update.mockReturnValueOnce(answer.promise);
		const old = later<{ items: Issue[]; next: null }>();
		host.list.mockReturnValueOnce(old.promise);
		const load = s.load();
		const moved = s.move(s.byId('1')!, 'done');
		old.resolve({ items: [issue(1), issue(3)], next: null });
		await load;
		expect(host.list).toHaveBeenCalledTimes(4);
		answer.resolve(issue(1, { status: 'done' }));
		await moved;
		await vi.waitFor(() => expect(host.list).toHaveBeenCalledTimes(6));
	});

	it('does not write over a text that came meanwhile, and says so', async () => {
		const { s, host } = setup();
		await s.show();
		host.update.mockResolvedValueOnce(issue(1, { body: 'theirs' }));
		expect(await s.update(s.byId('1')!, { body: 'mine' })).toBe(false);
		expect(s.note?.text).toBe(S.failed.taken(1));
		expect(s.byId('1')?.body).toBe('theirs');
	});

	it('asks for the people again when that failed, and once when it did not', async () => {
		const { s, host } = setup();
		host.assignable.mockRejectedValueOnce(fail('server'));
		await s.show();
		expect(s.choices).toEqual(['Ana']);
		await s.load();
		await s.load();
		expect(s.choices).toEqual(['me', 'ana']);
		expect([host.assignable.mock.calls.length, host.me.mock.calls.length]).toEqual([2, 1]);
	});

	it('takes the issues off the screen when the account was signed out here', async () => {
		const { s, host, signOut } = setup();
		await s.show();
		host.about.mockRejectedValue(fail('auth'));
		await s.load();
		expect([s.issues.length, s.problem?.kind]).toEqual([2, 'auth']);
		signOut();
		await s.load();
		expect([s.issues.length, s.loaded, s.canWrite]).toEqual([0, false, false]);
	});
});
