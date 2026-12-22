// SPDX-License-Identifier: GPL-2.0-or-later
// Changing an issue (github.ts `update`; ADR-0021 #7) on the fake GitHub: every move of the board from
// every column, the "in progress" label in the repository's own spelling and made once, no other label
// touched, and moves that fail half-way.
import { describe, expect, it } from 'vitest';
import { StorageFailure, storageError } from '../storage/types';
import { asked, issuesRig, ref, REPO, type IssuesRig } from './testing/issues-rig';
import type { IssueStatus } from './types';

/** An issue in `status`, with a label of the team's own. */
function seed(r: IssuesRig, status: IssueStatus, spelling = 'in progress'): number {
	return r.gh.addIssue(REPO, {
		title: `A ${status} one`,
		labels: status === 'todo' ? ['Bug'] : ['Bug', spelling],
		closed: status === 'done',
	});
}

const STATUSES: readonly IssueStatus[] = ['todo', 'doing', 'done'];

describe('moves (ADR-0021 #7)', () => {
	it.each(STATUSES.flatMap((a) => STATUSES.map((b) => [a, b] as const)))(
		'%s to %s',
		async (from, to) => {
			const r = await issuesRig();
			const n = seed(r, from);
			const got = await r.host.update(ref(n), { status: to });
			expect(got.status).toBe(to);
			expect(r.gh.issue(REPO, n)).toMatchObject({
				state: to === 'done' ? 'closed' : 'open',
				labels: to === 'doing' ? ['Bug', 'in progress'] : ['Bug'],
			});
			const seen = (await r.host.list({ open: to !== 'done' })).items;
			expect(seen.map((i) => i.status)).toEqual([to]);
			// The same move again changes nothing.
			expect((await r.host.update(ref(n), { status: to })).status).toBe(to);
			expect(r.gh.issue(REPO, n).labels).toEqual(to === 'doing' ? ['Bug', 'in progress'] : ['Bug']);
			// An issue's labels are never sent as a whole.
			for (const x of r.gh.requestsOf('updateIssue')) expect(x.body).not.toHaveProperty('labels');
		},
	);

	it('keeps the repository’s own spelling, and takes off every one that means it', async () => {
		const r = await issuesRig();
		r.gh.addLabel(REPO, 'in-progress?');
		r.gh.addLabel(REPO, 'In-Progress');
		const n = seed(r, 'todo');
		await r.host.update(ref(n), { status: 'doing' });
		expect(r.gh.issue(REPO, n).labels).toEqual(['Bug', 'In-Progress']);
		expect(r.gh.requestsOf('createLabel')).toHaveLength(0);
		const two = r.gh.addIssue(REPO, { title: 't', labels: ['In-Progress', 'x', 'in_progress'] });
		expect((await r.host.update(ref(two), { status: 'todo' })).status).toBe('todo');
		expect(r.gh.issue(REPO, two).labels).toEqual(['x']);
	});

	it('makes the label once, also for two starts at the same time, and finds it past 100 labels', async () => {
		const r = await issuesRig();
		const [a, b, c] = [seed(r, 'todo'), seed(r, 'todo'), seed(r, 'todo')];
		await Promise.all([a, b].map((n) => r.host.update(ref(n), { status: 'doing' })));
		await r.host.update(ref(c), { status: 'doing' });
		expect(r.gh.labels(REPO)).toEqual(['Bug', 'in progress']);
		expect(asked(r).filter((x) => x === 'labels' || x === 'createLabel')).toEqual([
			'labels',
			'createLabel',
		]);
		expect(r.gh.requestsOf('createLabel')[0]?.body).toEqual({
			name: 'in progress',
			color: expect.stringMatching(/^[0-9a-f]{6}$/) as string,
			description: expect.any(String) as string,
		});
		const many = await issuesRig();
		for (let i = 0; i < 120; i++) many.gh.addLabel(REPO, `l${i}`);
		many.gh.addLabel(REPO, 'In Progress');
		const n = seed(many, 'todo');
		await many.host.update(ref(n), { status: 'doing' });
		expect(many.gh.issue(REPO, n).labels).toEqual(['Bug', 'In Progress']);
	});

	it('uses the label someone else made in the meantime (422)', async () => {
		const r = await issuesRig();
		const n = seed(r, 'todo');
		const hold = r.gh.hold({ endpoint: 'createLabel' });
		const moved = r.host.update(ref(n), { status: 'doing' });
		await hold.arrived;
		r.gh.addLabel(REPO, 'In Progress');
		hold.release();
		expect((await moved).status).toBe('doing');
		expect(r.gh.requestsOf('createLabel').map((x) => x.status)).toEqual([422]);
		expect(r.gh.issue(REPO, n).labels).toEqual(['Bug', 'In Progress']);
	});

	it('works on when the label was deleted, and looks again when GitHub refuses the name', async () => {
		const r = await issuesRig();
		const [a, b, c] = [seed(r, 'todo'), seed(r, 'todo'), seed(r, 'todo')];
		await r.host.update(ref(a), { status: 'doing' });
		r.gh.deleteLabel(REPO, 'in progress');
		expect((await r.host.update(ref(b), { status: 'doing' })).status).toBe('doing');
		r.gh.deleteLabel(REPO, 'in progress');
		r.gh.addLabel(REPO, 'In-progress');
		r.gh.failNext({ endpoint: 'addLabels', status: 422 });
		expect((await r.host.update(ref(c), { status: 'doing' })).status).toBe('doing');
		expect(r.gh.issue(REPO, c).labels).toEqual(['Bug', 'In-progress']);
	});

	it('does not remember a label it could not find out', async () => {
		const r = await issuesRig();
		const n = seed(r, 'todo');
		r.gh.failNext({ endpoint: 'labels', status: 403 });
		await expect(r.host.update(ref(n), { status: 'doing' })).rejects.toMatchObject({
			error: { kind: 'permission' },
		});
		expect((await r.host.update(ref(n), { status: 'doing' })).status).toBe('doing');
	});

	it('is a permission problem when GitHub hides the making of a label behind a 404', async () => {
		const r = await issuesRig();
		const n = seed(r, 'todo');
		r.gh.failNext({ endpoint: 'createLabel', status: 404 });
		await expect(r.host.update(ref(n), { status: 'doing' })).rejects.toEqual(
			new StorageFailure(storageError('permission', 'github: createLabel 404')),
		);
	});

	it('is done even when the label stays on, and does not wait to try that again', async () => {
		const r = await issuesRig();
		const n = seed(r, 'doing');
		r.gh.failNext({ endpoint: 'removeLabel', status: 500, times: 9 });
		expect((await r.host.update(ref(n), { status: 'done' })).status).toBe('done');
		expect(r.gh.requestsOf('removeLabel')).toHaveLength(1);
		expect(r.slept).toEqual([]);
		expect(r.gh.issue(REPO, n)).toMatchObject({ state: 'closed', labels: ['Bug', 'in progress'] });
		// Open again: the label that stayed goes then.
		r.gh.clearFailures();
		expect((await r.host.update(ref(n), { status: 'todo' })).status).toBe('todo');
		expect(r.gh.issue(REPO, n)).toMatchObject({ state: 'open', labels: ['Bug'] });
	});

	it('is not back in Not started while the label stays on, and the same move finishes it', async () => {
		const r = await issuesRig();
		const n = seed(r, 'doing');
		r.gh.failNext({ endpoint: 'removeLabel', status: 403 });
		await expect(r.host.update(ref(n), { status: 'todo' })).rejects.toMatchObject({
			error: { kind: 'permission' },
		});
		expect((await r.host.update(ref(n), { status: 'todo' })).status).toBe('todo');
		expect(r.gh.issue(REPO, n).labels).toEqual(['Bug']);
	});

	it('takes a label that is off already (404) as off', async () => {
		const r = await issuesRig();
		const n = seed(r, 'doing');
		const hold = r.gh.hold({ endpoint: 'removeLabel' });
		const moved = r.host.update(ref(n), { status: 'todo' });
		await hold.arrived;
		r.gh.deleteLabel(REPO, 'in progress');
		hold.release();
		expect((await moved).status).toBe('todo');
		expect(r.gh.requestsOf('removeLabel').map((x) => x.status)).toEqual([404]);
	});
});

describe('other changes', () => {
	it('sends the fields with the move in one PATCH, and one request without a move', async () => {
		const r = await issuesRig();
		r.gh.setAssignable(REPO, ['octo', 'ana-dev']);
		const n = seed(r, 'todo');
		const got = await r.host.update(ref(n), {
			title: 'New',
			body: '',
			assign: ['ana-dev'],
			status: 'done',
		});
		expect(got).toMatchObject({ title: 'New', body: '', status: 'done' });
		expect(got.assignees).toEqual([{ login: 'ana-dev' }]);
		expect(asked(r)).toEqual(['issue', 'updateIssue', 'addAssignees']);
		expect(r.gh.requests[1]?.body).toEqual({
			title: 'New',
			body: '',
			state: 'closed',
		});
	});

	it('puts people on and takes them off without touching who else is there', async () => {
		const r = await issuesRig();
		r.gh.setAssignable(REPO, ['octo', 'ana-dev', 'ben']);
		// Ben was put on by someone else since the list was read.
		const n = r.gh.addIssue(REPO, { title: 'A', assignees: ['octo', 'ben'] });
		await r.host.update(ref(n), { assign: ['ana-dev'] });
		expect(r.gh.issue(REPO, n).assignees).toEqual(['octo', 'ben', 'ana-dev']);
		const left = await r.host.update(ref(n), { unassign: ['octo'] });
		expect(left.assignees.map((p) => p.login)).toEqual(['ben', 'ana-dev']);
		expect(asked(r)).toEqual(['addAssignees', 'removeAssignees']);
	});

	it('does not write over a text someone wrote meanwhile', async () => {
		const r = await issuesRig();
		const n = r.gh.addIssue(REPO, { title: 'A', body: 'theirs' });
		expect((await r.host.update(ref(n), { body: 'mine' })).body).toBe('theirs');
		expect(r.gh.issue(REPO, n).body).toBe('theirs');
	});

	it('never changes an issue of another repository', async () => {
		const r = await issuesRig();
		const there = { host: 'github', repo: 'octo/other', number: 1 } as const;
		await expect(r.host.update(there, { status: 'done' })).rejects.toMatchObject({
			error: { kind: 'not-found' },
		});
		expect(asked(r)).toEqual([]);
	});

	it('is a permission problem for someone who may only read', async () => {
		const r = await issuesRig();
		const n = seed(r, 'doing');
		r.may({ contents: 'read' });
		for (const status of STATUSES) {
			await expect(r.host.update(ref(n), { status }), status).rejects.toMatchObject({
				error: { kind: 'permission' },
			});
		}
		expect(r.gh.issue(REPO, n)).toMatchObject({ state: 'open', labels: ['Bug', 'in progress'] });
	});
});
