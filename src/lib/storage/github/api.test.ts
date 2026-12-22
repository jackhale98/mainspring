// SPDX-License-Identifier: GPL-2.0-or-later
// The REST layer (api.ts; endpoints.ts) on the fake GitHub: URLs only from the endpoint table, the
// token from the token source, a 401 renewed once for an account but never for a bare token,
// allowed statuses as replies and the rest as failures, replies checked for the fields read, and
// list endpoints paged until a page is short.
import { describe, expect, it } from 'vitest';
import { FakeGitHub } from '../../../../tests/fakes/github';
import { createNet } from '../net';
import { createGitHubApi, fits, type TokenSource } from './api';

function setup(tokens: Partial<TokenSource> = {}) {
	const gh = new FakeGitHub();
	gh.addToken('t1', { login: 'octo' });
	gh.addToken('t2', { login: 'octo' });
	gh.seedRepo({ owner: 'octo', name: 'plans', files: { 'a.tjp': 'x' } });
	const renewed: string[] = [];
	const source: TokenSource = {
		token: async (account) => (account === 'none' ? null : 't1'),
		renew: async (_a, used) => {
			renewed.push(used);
			return 't2';
		},
		...tokens,
	};
	const net = createNet({ fetch: gh.fetch, online: () => true, sleep: async () => undefined });
	return { gh, api: createGitHubApi(net, source), renewed };
}

const P = { owner: 'octo', repo: 'plans' };

describe('api.call', () => {
	it('calls the table’s URL with the account’s token', async () => {
		const { gh, api } = setup();
		const r = await api.call('ref', { who: { account: '1' }, params: { ...P, ref: 'heads/main' } });
		expect(r.ok && r.data.object.sha).toBe(gh.head('octo/plans'));
		expect(gh.requests[0]).toMatchObject({
			url: 'https://api.github.com/repos/octo/plans/git/ref/heads/main',
			token: 't1',
		});
	});

	it('is auth, with no request, for an account that is signed out', async () => {
		const { gh, api } = setup();
		await expect(api.call('user', { who: { account: 'none' }, params: {} })).rejects.toMatchObject({
			error: { kind: 'auth', detail: 'github: signed out' },
		});
		expect(gh.requests).toHaveLength(0);
	});

	it('renews once after a 401 for an account, never for a bare token', async () => {
		const { gh, api, renewed } = setup();
		gh.expireToken('t1');
		const r = await api.call('user', { who: { account: '1' }, params: {} });
		expect(r.ok).toBe(true);
		expect(renewed).toEqual(['t1']);
		expect(gh.requests.map((x) => [x.token, x.status])).toEqual([
			['t1', 401],
			['t2', 200],
		]);
		await expect(api.call('user', { who: { token: 't1' }, params: {} })).rejects.toMatchObject({
			error: { kind: 'auth' },
		});
		expect(renewed).toEqual(['t1']);
	});

	it('is auth when the renewed token is refused too, or there is none', async () => {
		const { gh, api } = setup({ renew: async () => null });
		gh.expireToken('t1');
		await expect(api.call('user', { who: { account: '1' }, params: {} })).rejects.toMatchObject({
			error: { kind: 'auth' },
		});
		const two = setup();
		two.gh.expireToken('t1');
		two.gh.expireToken('t2');
		await expect(two.api.call('user', { who: { account: '1' }, params: {} })).rejects.toMatchObject(
			{
				error: { kind: 'auth' },
			},
		);
		expect(two.renewed).toEqual(['t1']);
	});

	it('gives allowed statuses as replies, others as failures', async () => {
		const { api } = setup();
		const missing = await api.call('ref', {
			who: { account: '1' },
			params: { ...P, ref: 'heads/nope' },
			allow: [404],
		});
		expect(missing).toMatchObject({ ok: false, status: 404, data: null });
		await expect(
			api.call('ref', { who: { account: '1' }, params: { ...P, ref: 'heads/nope' } }),
		).rejects.toMatchObject({ error: { kind: 'not-found', detail: 'github: ref 404' } });
	});

	it('is server for an ok reply without the fields the provider reads', async () => {
		const { gh, api } = setup();
		gh.failNext({ endpoint: 'commit', status: 200, body: { sha: 'nope' } });
		await expect(
			api.call('commit', { who: { account: '1' }, params: { ...P, commit_sha: 'a'.repeat(40) } }),
		).rejects.toMatchObject({ error: { kind: 'server' } });
	});
});

describe('once', () => {
	const issue = { who: { account: '1' }, params: P, body: { title: 't' } } as const;

	it('sends a call a single time whatever goes wrong, where others are tried again', async () => {
		for (const status of [500, 502, 503]) {
			const { gh, api } = setup();
			gh.failNext({ endpoint: 'createIssue', status });
			await expect(api.call('createIssue', { ...issue, once: true })).rejects.toMatchObject({
				error: { kind: 'server' },
			});
			expect(gh.requests).toHaveLength(1);
			gh.failNext({ endpoint: 'createIssue', status });
			expect((await api.call('createIssue', issue)).ok).toBe(true);
			expect(gh.requests).toHaveLength(3);
		}
	});

	it('does not send again after a timeout', async () => {
		const { gh, api } = setup();
		const hold = gh.hold({ endpoint: 'createIssue' });
		const sent = api.call('createIssue', { ...issue, once: true, timeoutMs: 5 });
		await expect(sent).rejects.toMatchObject({ error: { kind: 'offline' } });
		hold.release();
		expect(gh.requests).toHaveLength(1);
	});

	it('still renews the token: a call refused with 401 was not carried out', async () => {
		const { gh, api, renewed } = setup();
		gh.expireToken('t1');
		expect((await api.call('createIssue', { ...issue, once: true })).ok).toBe(true);
		expect(renewed).toEqual(['t1']);
		expect(gh.issues('octo/plans')).toHaveLength(1);
	});
});

describe('fits', () => {
	const sha = 'a'.repeat(40);
	it.each([
		['user', { id: 1, login: 'o' }, { login: 'o' }],
		['installations', { installations: [] }, {}],
		['installationRepos', { repositories: [] }, { repositories: {} }],
		['userRepos', [], {}],
		['branches', [], null],
		['ref', { object: { sha } }, { object: { sha: 'x' } }],
		['updateRef', { object: { sha } }, {}],
		['commit', { sha, tree: { sha } }, { sha }],
		['tree', { sha, truncated: false, tree: [] }, { sha, tree: [] }],
		['blob', { content: '' }, { content: 1 }],
		['createBlob', { sha }, { sha: 1 }],
		['createTree', { sha }, {}],
		['createCommit', { sha }, null],
		['commits', [], {}],
		['createRef', { object: { sha } }, { object: null }],
		['repo', { private: true, has_issues: false }, { private: true }],
		['issues', [], { items: [] }],
		['createIssue', { number: 1, title: 't' }, { number: 1 }],
		['updateIssue', { number: 1, title: '' }, { number: '1', title: 't' }],
		['issue', { number: 1, title: 't' }, {}],
		['addAssignees', { number: 1, title: 't' }, []],
		['removeAssignees', { number: 1, title: 't' }, []],
		['assignees', [], null],
		['labels', [], {}],
		['createLabel', { name: 'in progress' }, { color: 'fbca04' }],
		['addLabels', [], { labels: [] }],
		['removeLabel', [], null],
	] as const)('%s', (name, good, bad) => {
		expect(fits(name, good)).toBe(true);
		expect(fits(name, bad)).toBe(false);
	});
});

describe('api.list', () => {
	it('pages until a page is short', async () => {
		const { gh, api } = setup();
		for (let i = 0; i < 230; i++) gh.seedRepo({ owner: 'octo', name: `r${i}`, empty: true });
		const all = await api.list('userRepos', { who: { account: '1' }, params: {} }, (d) => d);
		expect(all).toHaveLength(231);
		expect(gh.requestsOf('userRepos').map((r) => r.query)).toEqual([
			{ per_page: '100', page: '1' },
			{ per_page: '100', page: '2' },
			{ per_page: '100', page: '3' },
		]);
	});
});
