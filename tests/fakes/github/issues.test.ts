// SPDX-License-Identifier: GPL-2.0-or-later
// The fake GitHub's issues (issues.ts, issue-routes.ts): filters, order and pages, pull requests among them, issues turned
// off, the Issues permission, what someone without push access may do, labels without regard to case, and
// the controls the specs use.
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeGitHub } from './fake-github';
import { send } from './testing';

const REPO = 'me/plans';
const P = { owner: 'me', repo: 'plans' };
const on = (n: number) => ({ ...P, issue_number: String(n) });
type Row = Record<string, unknown> & { number: number };

let gh: FakeGitHub;
beforeEach(() => {
	gh = new FakeGitHub();
	gh.addToken('me', { login: 'me' });
	gh.addToken('reader', { login: 'reader', contents: 'read' });
	gh.seedRepo({ owner: 'me', name: 'plans' });
});
const list = async (query: Record<string, string> = {}, token = 'me') =>
	(await send(gh, 'issues', P, { token, query })).json as Row[];
const numbers = async (query: Record<string, string> = {}) =>
	(await list(query)).map((i) => i.number);

describe('the list', () => {
	it('filters by state, sorts and pages, with pull requests among the issues', async () => {
		gh.addIssue(REPO, { title: 'a' });
		gh.addIssue(REPO, { title: 'b', closed: true });
		gh.addIssue(REPO, { title: 'c', pullRequest: true });
		gh.addIssue(REPO, { title: 'd' });
		await send(gh, 'updateIssue', on(1), { token: 'me', body: { title: 'a2' } });
		expect(await numbers()).toEqual([4, 3, 1]);
		expect(await numbers({ sort: 'updated', direction: 'desc' })).toEqual([1, 4, 3]);
		expect(await numbers({ state: 'closed' })).toEqual([2]);
		expect(await numbers({ state: 'all', direction: 'asc' })).toEqual([1, 2, 3, 4]);
		expect((await list()).map((i) => 'pull_request' in i)).toEqual([false, true, false]);
		const query = { state: 'all', per_page: '3', page: '2' } as const;
		const two = await send(gh, 'issues', P, { token: 'me', query });
		expect((two.json as Row[]).map((i) => i.number)).toEqual([1]);
		expect(two.headers.get('link')).toContain('rel="prev"');
	});

	it('stamps a change with the clock, and a change of nothing not at all', async () => {
		const n = gh.addIssue(REPO, { title: 'a' });
		gh.clock.advance(3_600_000);
		const change = (body: object) => send(gh, 'updateIssue', on(n), { token: 'me', body });
		const before = (await list())[0]?.['updated_at'];
		expect((await change({ title: 'a' })).json).toMatchObject({ updated_at: before });
		const at = new Date(gh.clock.now()).toISOString().replace('.000Z', 'Z');
		expect((await change({ state: 'closed' })).json).toMatchObject({
			updated_at: at,
			closed_at: at,
		});
	});
});

describe('issues turned off, and permissions', () => {
	it('answers 410 on every call about an issue, and has_issues false', async () => {
		const n = gh.addIssue(REPO, { title: 'a', labels: ['x'] });
		gh.setIssuesEnabled(REPO, false);
		const o = { token: 'me' };
		const statuses = await Promise.all([
			send(gh, 'issues', P, o),
			send(gh, 'createIssue', P, { ...o, body: { title: 't' } }),
			send(gh, 'updateIssue', on(n), { ...o, body: { title: 't' } }),
			send(gh, 'addLabels', on(n), { ...o, body: { labels: ['y'] } }),
			send(gh, 'removeLabel', { ...on(n), name: 'x' }, o),
		]);
		expect(statuses.map((r) => r.status)).toEqual([410, 410, 410, 410, 410]);
		expect((await send(gh, 'repo', P, o)).json).toMatchObject({ has_issues: false });
		expect((await send(gh, 'labels', P, o)).status).toBe(200);
	});

	it('is 403 without the Issues permission, though anyone may read a public repository’s', async () => {
		gh.seedRepo({ owner: 'me', name: 'open', private: false });
		gh.addToken('app', { login: 'me', kind: 'app', issues: 'none' });
		const o = { token: 'app' };
		const refused = await send(gh, 'issues', P, o);
		expect([refused.status, refused.json]).toEqual([
			403,
			expect.objectContaining({ message: 'Resource not accessible by integration' }),
		]);
		expect((await send(gh, 'assignees', P, o)).status).toBe(403);
		expect((await send(gh, 'repo', P, o)).status).toBe(200);
		const open = { owner: 'me', repo: 'open' };
		expect((await send(gh, 'issues', open, o)).status).toBe(200);
		expect((await send(gh, 'createIssue', open, { ...o, body: { title: 't' } })).status).toBe(403);
		const t = gh.tokens.get('app')!;
		t.issues = 'read';
		expect((await send(gh, 'issues', P, o)).status).toBe(200);
		expect((await send(gh, 'createIssue', P, { ...o, body: { title: 't' } })).status).toBe(403);
		t.issues = 'write';
		expect((await send(gh, 'createIssue', P, { ...o, body: { title: 't' } })).status).toBe(201);
	});

	it('tells the app’s permissions in its installations, and 404 for a repository it cannot see', async () => {
		gh.addToken('app', { login: 'me', kind: 'app', issues: 'read' });
		gh.addToken('old', { login: 'me', kind: 'app', issues: 'none' });
		const perms = async (token: string) =>
			(
				(await send(gh, 'installations', {}, { token })).json as {
					installations: { permissions: object }[];
				}
			).installations[0]?.permissions;
		expect(await perms('app')).toEqual({ contents: 'write', issues: 'read', metadata: 'read' });
		expect(await perms('old')).toEqual({ contents: 'write', metadata: 'read' });
		gh.addToken('else', { login: 'x', repos: ['x/y'] });
		expect((await send(gh, 'issues', P, { token: 'else' })).status).toBe(404);
	});
});

describe('someone without push access', () => {
	it('makes an issue, but its labels and assignees are dropped without a word', async () => {
		const body = { title: 't', labels: ['bug'], assignees: ['me'] };
		const r = await send(gh, 'createIssue', P, { token: 'reader', body });
		expect(r.status).toBe(201);
		expect(gh.issue(REPO, 1)).toEqual({
			number: 1,
			title: 't',
			body: '',
			state: 'open',
			labels: [],
			assignees: [],
		});
		expect(gh.labels(REPO)).toEqual([]);
	});

	it('closes an issue of their own, not one of others, and never labels', async () => {
		await send(gh, 'createIssue', P, { token: 'reader', body: { title: 'mine' } });
		const theirs = gh.addIssue(REPO, { title: 'theirs', labels: ['bug'] });
		const o = { token: 'reader', body: { state: 'closed', assignees: ['me'] } };
		expect((await send(gh, 'updateIssue', on(1), o)).status).toBe(200);
		expect(gh.issue(REPO, 1)).toMatchObject({ state: 'closed', assignees: [] });
		expect((await send(gh, 'updateIssue', on(theirs), o)).status).toBe(403);
		const label = { token: 'reader', body: { labels: ['x'] } };
		expect((await send(gh, 'addLabels', on(theirs), label)).status).toBe(403);
		const off = { ...on(theirs), name: 'bug' };
		expect((await send(gh, 'removeLabel', off, { token: 'reader' })).status).toBe(403);
		const made = { token: 'reader', body: { name: 'x', color: 'ffffff' } };
		expect((await send(gh, 'createLabel', P, made)).status).toBe(403);
		expect(gh.issue(REPO, theirs)).toMatchObject({ state: 'open', labels: ['bug'] });
	});
});

describe('people and labels', () => {
	it('assigns who can be, by the owner and the tokens or as a test says, and drops others', async () => {
		gh.addToken('else', { login: 'elsewhere', repos: ['x/y'] });
		const logins = async () =>
			((await send(gh, 'assignees', P, { token: 'me' })).json as { login: string }[]).map(
				(p) => p.login,
			);
		expect(await logins()).toEqual(['me', 'reader']);
		gh.setAssignable(REPO, ['me', 'ana-dev']);
		expect(await logins()).toEqual(['me', 'ana-dev']);
		const body = { title: 't', assignees: ['Ana-Dev', 'ghost'] };
		const r = await send(gh, 'createIssue', P, { token: 'me', body });
		expect(r.json).toMatchObject({ assignees: [{ login: 'ana-dev' }] });
	});

	it('treats label names alike whatever their case, and makes one it does not know', async () => {
		const n = gh.addIssue(REPO, { title: 't', labels: ['Bug'] });
		const o = { token: 'me' };
		const add = await send(gh, 'addLabels', on(n), { ...o, body: { labels: ['bug', 'New one'] } });
		expect((add.json as { name: string }[]).map((l) => l.name)).toEqual(['Bug', 'New one']);
		expect(gh.labels(REPO)).toEqual(['Bug', 'New one']);
		const again = await send(gh, 'createLabel', P, { ...o, body: { name: 'BUG' } });
		expect([again.status, again.json]).toEqual([
			422,
			expect.objectContaining({
				errors: [{ resource: 'Label', code: 'already_exists', field: 'name' }],
			}),
		]);
		const off = await send(gh, 'removeLabel', { ...on(n), name: 'BUG' }, o);
		expect((off.json as { name: string }[]).map((l) => l.name)).toEqual(['New one']);
		expect((await send(gh, 'removeLabel', { ...on(n), name: 'bug' }, o)).status).toBe(404);
	});

	it('refuses what GitHub refuses with 422', async () => {
		const n = gh.addIssue(REPO, { title: 't' });
		const statuses = await Promise.all([
			send(gh, 'createIssue', P, { token: 'me', body: { body: 'no title' } }),
			send(gh, 'createIssue', P, { token: 'me', body: { title: ' ' } }),
			send(gh, 'updateIssue', on(n), { token: 'me', body: { state: 'doing' } }),
			send(gh, 'createLabel', P, { token: 'me', body: { name: 'x', color: '#ffffff' } }),
			send(gh, 'issues', P, { token: 'me', query: { state: 'done' } }),
		]);
		expect(statuses.map((r) => r.status)).toEqual([422, 422, 422, 422, 422]);
		expect(gh.issues(REPO)).toHaveLength(1);
	});
});

describe('the controls', () => {
	it('gives snapshots, oldest first, and throws for an issue that is not there', async () => {
		gh.addIssue(REPO, { title: 'a', body: 'x', assignees: ['me'], labels: ['L'], closed: true });
		gh.addIssue('Me/Plans', { title: 'b' });
		expect(gh.issues(REPO)).toEqual([
			{ number: 1, title: 'a', body: 'x', state: 'closed', labels: ['L'], assignees: ['me'] },
			{ number: 2, title: 'b', body: '', state: 'open', labels: [], assignees: [] },
		]);
		gh.issue(REPO, 1).labels.push('not kept');
		expect(gh.issue(REPO, 1).labels).toEqual(['L']);
		expect(() => gh.issue(REPO, 3)).toThrow(/no issue 3/);
	});

	it('fails, holds and records the new calls by name', async () => {
		gh.addIssue(REPO, { title: 'a' });
		gh.failNext({ endpoint: 'addLabels', status: 500 });
		const o = { token: 'me', body: { labels: ['x'] } };
		expect((await send(gh, 'addLabels', on(1), o)).status).toBe(500);
		const hold = gh.hold({ endpoint: 'addLabels' });
		const sent = send(gh, 'addLabels', on(1), o);
		await hold.arrived;
		expect(gh.issue(REPO, 1).labels).toEqual([]);
		hold.release();
		await sent;
		expect(gh.issue(REPO, 1).labels).toEqual(['x']);
		expect(gh.requestsOf('addLabels').map((r) => r.status)).toEqual([500, 200]);
	});
});
