// SPDX-License-Identifier: GPL-2.0-or-later
// What every call of the issues adapter (github.ts) makes of GitHub's refusals (phase-5.md 10): 401 with
// a renewed token and without one, 403, 404, 410, 422, 429 and no network.
import { describe, expect, it } from 'vitest';
import type { GitHubEndpointName } from '../storage/github/endpoints';
import type { StorageErrorKind } from '../storage/types';
import { createGitHubIssues } from './github';
import { issuesRig, ref, REPO, type IssuesRig } from './testing/issues-rig';
import { PeopleRefused, type IssueHost } from './types';

/** Each endpoint, asked by a call of the adapter (issue 1 is started, 2 is not). */
const CALLS: readonly (readonly [GitHubEndpointName, (h: IssueHost) => Promise<unknown>])[] = [
	['repo', (h) => h.about()],
	['issues', (h) => h.list({ open: true })],
	['createIssue', (h) => h.create({ title: 't' })],
	['updateIssue', (h) => h.update(ref(1), { title: 'n' })],
	['issue', (h) => h.update(ref(2), { body: 't' })],
	['addAssignees', (h) => h.update(ref(1), { assign: ['octo'] })],
	['removeAssignees', (h) => h.update(ref(1), { unassign: ['octo'] })],
	['assignees', (h) => h.assignable()],
	['user', (h) => h.me()],
	['labels', (h) => h.update(ref(2), { status: 'doing' })],
	['createLabel', (h) => h.update(ref(2), { status: 'doing' })],
	['addLabels', (h) => h.update(ref(2), { status: 'doing' })],
	['removeLabel', (h) => h.update(ref(1), { status: 'todo' })],
];

/** Issue 1 has the label; the repository's own is another word, so a start makes one. */
async function rig(): Promise<IssuesRig> {
	const r = await issuesRig();
	r.gh.addIssue(REPO, { title: 'Started', labels: ['in progress'] });
	r.gh.addIssue(REPO, { title: 'Not started' });
	return r;
}
/** For the calls that make the label: the repository has none. */
const bare = (r: IssuesRig, name: GitHubEndpointName): void => {
	if (name === 'createLabel') r.gh.deleteLabel(REPO, 'in progress');
};

const STATUSES: readonly (readonly [number, StorageErrorKind])[] = [
	[401, 'auth'],
	[403, 'permission'],
	[404, 'not-found'],
	[410, 'not-found'],
	[422, 'server'],
	[429, 'rate-limited'],
];
/** Answers that are no failure, or another one (github.ts, module comment). */
const OTHERWISE: Readonly<Record<string, StorageErrorKind | 'fine'>> = {
	'createLabel 404': 'permission',
	'createLabel 422': 'fine',
	'removeLabel 404': 'fine',
};

describe.each(CALLS)('%s', (endpoint, run) => {
	it.each(STATUSES)('%i', async (status, kind) => {
		const r = await rig();
		bare(r, endpoint);
		if (status === 429) r.gh.rateLimited({ endpoint, status, retryAfter: 600 });
		else r.gh.failNext({ endpoint, status });
		const want = OTHERWISE[`${endpoint} ${status}`] ?? kind;
		if (endpoint === 'addAssignees' && status === 422) {
			await expect(run(r.host)).rejects.toThrow(PeopleRefused);
		} else if (want === 'fine') await expect(run(r.host)).resolves.toBeTruthy();
		else await expect(run(r.host)).rejects.toMatchObject({ error: { kind: want } });
		expect(r.gh.requestsOf(endpoint).map((x) => x.status)).toEqual([status]);
		expect(r.slept).toEqual([]);
	});

	it('without a network', async () => {
		const r = await rig();
		r.gh.setOffline(true);
		await expect(run(r.host)).rejects.toMatchObject({ error: { kind: 'offline' } });
	});

	it('renews an app’s token after a 401, and is asked again once', async () => {
		const r = await rig();
		bare(r, endpoint);
		const flow = await r.client.auth.startDeviceFlow();
		r.gh.device.approve({ login: 'octo' });
		const out = await flow.wait({ keep: 'device' });
		if (out.status !== 'signed-in') throw new Error(out.status);
		const host = createGitHubIssues(r.client.api, r.loc(out.account.account));
		r.gh.clearRequests();
		r.gh.failNext({ endpoint, status: 401 });
		await expect(run(host)).resolves.toBeTruthy();
		const tries = r.gh.requestsOf(endpoint);
		expect(tries[0]?.status).toBe(401);
		expect(tries[1]?.status).toBeLessThan(300);
		expect(tries[1]?.token).not.toBe(tries[0]?.token);
		expect(tries).toHaveLength(2);
	});
});

describe('GitHub’s own refusals', () => {
	it('is not found on every call about an issue when issues are turned off (410)', async () => {
		const r = await rig();
		r.gh.setIssuesEnabled(REPO, false);
		for (const run of [
			() => r.host.list({ open: true }),
			() => r.host.create({ title: 't' }),
			() => r.host.update(ref(1), { status: 'done' }),
		]) {
			await expect(run()).rejects.toMatchObject({ error: { kind: 'not-found' } });
		}
		expect(r.gh.requests.map((x) => x.status)).toEqual([410, 410, 410]);
	});

	it('is a permission problem without the Issues permission, and with only reading for a change', async () => {
		const r = await rig();
		const permission = { error: { kind: 'permission' } };
		r.may({ issues: 'none' });
		await expect(r.host.list({ open: true })).rejects.toMatchObject(permission);
		await expect(r.host.assignable()).rejects.toMatchObject(permission);
		expect(await r.host.about()).toEqual({ public: false, enabled: true });
		r.may({ issues: 'read' });
		expect((await r.host.list({ open: true })).items).toHaveLength(2);
		await expect(r.host.create({ title: 't' })).rejects.toMatchObject(permission);
		await expect(r.host.update(ref(1), { status: 'done' })).rejects.toMatchObject(permission);
	});

	it('is not found for an issue that is not there', async () => {
		const r = await rig();
		for (const status of ['todo', 'doing', 'done'] as const) {
			await expect(r.host.update(ref(77), { status }), status).rejects.toMatchObject({
				error: { kind: 'not-found' },
			});
		}
	});

	it('says so when GitHub refuses the people of a request, and sends it once', async () => {
		const r = await rig();
		r.gh.failNext({ endpoint: 'createIssue', status: 422 });
		await expect(r.host.create({ title: 'A', assignees: ['zoe'] })).rejects.toThrow(PeopleRefused);
		r.gh.failNext({ endpoint: 'addAssignees', status: 422 });
		await expect(r.host.update(ref(1), { assign: ['zoe'] })).rejects.toThrow(PeopleRefused);
		expect(r.gh.requestsOf('createIssue')).toHaveLength(1);
		// Without people in it, a 422 is about something else.
		r.gh.failNext({ endpoint: 'updateIssue', status: 422 });
		await expect(r.host.update(ref(1), { title: 'B' })).rejects.toMatchObject({
			error: { kind: 'server' },
		});
	});
});
