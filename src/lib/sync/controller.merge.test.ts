// SPDX-License-Identifier: GPL-2.0-or-later
// Merges through the sync controller on the fake GitHub (phase-4.md 8.2, 8.3, 26; sync/types.ts):
// a clean merge with local changes moves the base and keeps the changes; a conflict is stored,
// shown, kept across reloads with its choices, and resolved as one undo step; a merged schedule
// with a new error is blocked until the text is fixed, new warnings wait for one tap (needs
// review); a file the remote deleted is kept and only an edit of it adds it again; a remote path
// that differs only by case is surfaced and nothing is applied.
import { afterEach, describe, expect, it } from 'vitest';
import { createHistory } from '../workspace/history';
import { edited, PLAN } from './merge-testing';
import { DIR, engineMessage, remoteTexts, syncRig, type Device, type Judge } from './sync-testing';

const opened: Device[] = [];
afterEach(() => {
	for (const d of opened.splice(0)) d.dispose();
});

async function rig(files: Readonly<Record<string, string>> = PLAN) {
	const r = await syncRig(files, 'github');
	const fake = r.gh!.gh;
	const device = async (o: Parameters<typeof r.device>[0] = {}) => {
		const d = await r.device(o);
		opened.push(d);
		return d;
	};
	const push = (files: Record<string, string | null | undefined>) =>
		fake.commit('octo/plans', {
			files: Object.fromEntries(Object.entries(files).map(([p, t]) => [`${DIR}/${p}`, t ?? null])),
		});
	return { ...r, fake, device, push, head: () => fake.head('octo/plans') };
}

const X_EFFORT = (v: string) =>
	edited(PLAN, { type: 'setAttr', task: 'x', attr: 'effort', value: v });

describe('a clean merge (8.2)', () => {
	it('moves the base to the remote head and keeps the local change as a change', async () => {
		const r = await rig();
		const a = await r.device();
		const history = createHistory(a.ws);
		a.type('people.tji', '"QA"', '"Quality"');
		const theirs = r.push({ 'plan.tjp': X_EFFORT('8d')['plan.tjp'] });
		const o = await a.c.sync();
		expect(o).toMatchObject({ kind: 'synced', pulled: true, pushed: 0 });
		expect(a.c.core.base.revision).toBe(theirs);
		expect(a.texts()['plan.tjp']).toContain('effort 8d');
		expect(a.texts()['people.tji']).toContain('"Quality"');
		expect(a.c.status).toEqual({ kind: 'changes', files: 1 });
		expect(history.top()?.label).toBe('Merged changes from GitHub');
		history.dispose();
		// Commit: an ordinary commit on the remote head.
		expect(await a.c.save()).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(r.fake.repo('octo/plans').commit(r.head()!)?.parents).toEqual([theirs]);
		expect(remoteTexts(r)).toEqual(a.texts());
	});
});

describe('a conflict (8.3)', () => {
	it('is stored and shown; choices survive a reload and a recomputation; resolved in one undo step', async () => {
		const r = await rig();
		const a = await r.device();
		a.type('plan.tjp', 'effort 3d', 'effort 5d');
		r.push({
			'plan.tjp': X_EFFORT('8d')['plan.tjp'],
			'more.tji': PLAN['more.tji'].replace('1d', '4d'),
		});
		expect(await a.c.sync()).toEqual({ kind: 'conflict', conflicts: 1 });
		expect(a.c.status).toEqual({ kind: 'conflict', conflicts: 1 });
		const c = a.c.conflict!;
		expect(c.merge.conflicts[0]?.subject).toMatchObject({ kind: 'attribute', attr: 'effort' });
		expect(c.merge.conflicts[0]?.ours).toBe('effort 5d');
		expect(c.merge.conflicts[0]?.theirs).toBe('effort 8d');
		expect(c.theirs.author).toBe('theirs');
		// Nothing applied, and save writes nothing meanwhile.
		expect(a.texts()['more.tji']).toBe(PLAN['more.tji']);
		expect(await a.c.save()).toEqual({ kind: 'conflict', conflicts: 1 });
		// A choice is stored; a reload keeps it, and editing elsewhere keeps its id.
		const id = c.merge.conflicts[0]!.id;
		a.type('people.tji', '"QA"', '"Quality"');
		const b = await a.reload();
		opened.push(b);
		expect(b.c.conflict?.merge.conflicts.map((x) => x.id)).toEqual([id]);
		const history = createHistory(b.ws);
		const o = await b.c.resolve([{ conflict: id, take: 'theirs' }]);
		expect(o).toEqual({ kind: 'merged', commit: true });
		expect(b.c.conflict).toBeNull();
		expect(b.texts()['plan.tjp']).toContain('effort 8d');
		expect(b.texts()['more.tji']).toContain('effort 4d');
		expect(b.texts()['people.tji']).toContain('"Quality"');
		expect(history.top()?.label).toBe('Merged changes from GitHub');
		expect((await b.store.open(b.c.core.d.id))?.conflict).toBeNull();
		expect(await b.c.save()).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(remoteTexts(r)).toEqual(b.texts());
		history.dispose();
	});

	it('keeps an earlier choice when the merge is computed again', async () => {
		const r = await rig();
		const a = await r.device();
		a.type('plan.tjp', 'effort 3d', 'effort 5d');
		a.type('plan.tjp', 'effort 2d', 'effort 7d');
		const files = edited(X_EFFORT('8d'), {
			type: 'setAttr',
			task: 't',
			attr: 'effort',
			value: '9d',
		});
		r.push({ 'plan.tjp': files['plan.tjp'] });
		expect(await a.c.sync()).toEqual({ kind: 'conflict', conflicts: 2 });
		const [x, t] = a.c.conflict!.merge.conflicts;
		expect(await a.c.resolve([{ conflict: x!.id, take: 'ours' }])).toEqual({
			kind: 'conflict',
			conflicts: 1,
		});
		expect(a.c.conflict?.choices).toEqual([{ conflict: x!.id, take: 'ours' }]);
		expect(await a.c.resolve([{ conflict: t!.id, take: 'theirs' }])).toEqual({
			kind: 'merged',
			commit: true,
		});
		expect(a.texts()['plan.tjp']).toContain('effort 5d');
		expect(a.texts()['plan.tjp']).toContain('effort 9d');
	});
});

describe('holding choices (T16: resolve with apply: false)', () => {
	async function conflicted() {
		const r = await rig();
		const a = await r.device();
		a.type('plan.tjp', 'effort 3d', 'effort 5d');
		r.push({ 'plan.tjp': X_EFFORT('8d')['plan.tjp'] });
		expect(await a.c.sync()).toEqual({ kind: 'conflict', conflicts: 1 });
		return { r, a, id: a.c.conflict!.merge.conflicts[0]!.id };
	}

	it('stores a choice for every conflict and applies nothing', async () => {
		const { a, id } = await conflicted();
		const before = a.texts();
		const o = await a.c.resolve([{ conflict: id, take: 'theirs' }], { apply: false });
		expect(o).toEqual({ kind: 'conflict', conflicts: 0 });
		expect(a.texts()).toEqual(before);
		expect(a.c.status).toEqual({ kind: 'conflict', conflicts: 1 });
		expect(a.c.conflict?.choices).toEqual([{ conflict: id, take: 'theirs' }]);
		expect((await a.store.open(a.c.core.d.id))?.conflict?.choices).toEqual([
			{ conflict: id, take: 'theirs' },
		]);
		// The kept choice is applied by the next resolve that applies.
		expect(await a.c.resolve([])).toEqual({ kind: 'merged', commit: false });
		expect(a.texts()['plan.tjp']).toContain('effort 8d');
	});

	it('shows the merge of the text now, so a view opened later is current', async () => {
		const { a, id } = await conflicted();
		expect(a.c.conflict?.merge.conflicts[0]?.ours).toBe('effort 5d');
		a.type('plan.tjp', 'effort 5d', 'effort 6d');
		// Still the last computation until it is asked for again.
		expect(a.c.conflict?.merge.conflicts[0]?.ours).toBe('effort 5d');
		expect(await a.c.resolve([], { apply: false })).toEqual({ kind: 'conflict', conflicts: 1 });
		const now = a.c.conflict!.merge.conflicts;
		expect(now.map((c) => c.ours)).toEqual(['effort 6d']);
		// Only the side that changed the region gets a new id when it widens; this one keeps it.
		expect(now[0]!.id).toBe(id);
	});

	it('does not apply when the text came to need no choice, and tells how many are open', async () => {
		const { a } = await conflicted();
		a.type('plan.tjp', 'effort 5d', 'effort 8d');
		const o = await a.c.resolve([], { apply: false });
		expect(o).toEqual({ kind: 'conflict', conflicts: 0 });
		expect(a.c.conflict?.merge.conflicts).toEqual([]);
		expect(a.c.status.kind).toBe('conflict');
		// Applying merges the other side in as one clean merge.
		expect(await a.c.resolve([])).toMatchObject({ kind: 'merged' });
		expect(a.c.conflict).toBeNull();
	});
});

describe('needs review (26)', () => {
	// The engine's view of two edits that each schedule alone: one side's `end` with the other's
	// `depends` on one task is overspecified (an error), a priority above the dependency's is a
	// priority inversion (a warning).
	const judge: Judge = (f) => {
		const plan = f['plan.tjp'] ?? '';
		const messages = [];
		if (plan.includes('end 2027-02-01') && /depends !?t/.test(plan)) {
			messages.push(engineMessage('error', 'task_overspecified', 3));
		}
		if (plan.includes('priority 900') && /depends !?t/.test(plan)) {
			messages.push(engineMessage('warning', 'priority_inversion', 3));
		}
		return { messages };
	};

	it('blocks a merge whose schedule has a new error until the text is fixed', async () => {
		const r = await rig();
		const a = await r.device({ judge });
		a.type('plan.tjp', '  effort 3d\n', '  effort 4d\n  end 2027-02-01\n');
		r.push({
			'plan.tjp': edited(PLAN, { type: 'addDepends', task: 'x', target: 't' })['plan.tjp'],
		});
		const o = await a.c.sync();
		expect(o.kind).toBe('blocked');
		// The engine's errors, pinned (T7 review: `waiting()` gave none).
		expect(o.kind === 'blocked' && o.errors.map((e) => e.messageId)).toEqual([
			'task_overspecified',
		]);
		expect(a.c.status).toEqual({ kind: 'blocked', errors: 1 });
		expect(a.c.review?.blocks).toBe(true);
		expect(a.c.review?.messages.map((m) => m.messageId)).toEqual(['task_overspecified']);
		expect(a.c.review?.edits.map((e) => e.file)).toEqual(['plan.tjp']);
		expect(r.fake.history('octo/plans')).toHaveLength(2);
		// No "Commit anyway" for a merge.
		expect((await a.c.save({ anyway: true })).kind).toBe('blocked');
		const draft = await a.c.draft();
		expect(draft).toMatchObject({ merge: true, ok: false });
		// Fixed in the text: the commit goes.
		a.type('plan.tjp', '  end 2027-02-01\n', '');
		expect(await a.c.save()).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(a.c.review).toBeNull();
		expect(a.c.status.kind).toBe('saved');
	});

	it('holds new warnings for one tap, which commits; a reload keeps the review', async () => {
		const r = await rig();
		let online = false;
		const a = await r.device({ judge, online: () => online });
		a.type('plan.tjp', '  effort 3d\n', '  effort 3d\n  priority 900\n');
		expect((await a.c.save({ message: 'mine' })).kind).toBe('queued');
		r.push({
			'plan.tjp': edited(PLAN, { type: 'addDepends', task: 'x', target: 't' })['plan.tjp'],
		});
		online = true;
		const o = await a.c.sync();
		expect(o.kind).toBe('review');
		expect(a.c.status).toEqual({ kind: 'review', warnings: 1 });
		expect(r.fake.requestsOf('updateRef')).toHaveLength(0);
		// Both sides and the base were scheduled to count.
		expect(a.runner.others).toBe(2);
		const b = await a.reload({ online: () => true });
		opened.push(b);
		b.c.core.ran(null);
		await b.c.draft();
		expect(b.c.status).toEqual({ kind: 'review', warnings: 1 });
		const asked = await b.c.save();
		expect(asked.kind).toBe('review');
		const done = await b.c.save({ anyway: true });
		expect(done).toMatchObject({ kind: 'synced', pushed: 1 });
		const merge = r.fake.repo('octo/plans').commit(r.head()!)!;
		expect(merge.parents).toHaveLength(2);
		expect(remoteTexts(r)).toEqual(b.texts());
		expect(b.c.status.kind).toBe('saved');
	});
});

describe('files the provider deleted (8.1 #5)', () => {
	it('are kept, never written back unchanged, and added again when changed', async () => {
		const r = await rig();
		const a = await r.device();
		r.push({ 'more.tji': null, 'plan.tjp': PLAN['plan.tjp'].replace('include "more.tji"\n', '') });
		await a.c.sync();
		expect(a.texts()['more.tji']).toBe(PLAN['more.tji']);
		expect([...a.c.core.base.kept]).toEqual(['more.tji']);
		expect((await a.store.open(a.c.core.d.id))?.base?.kept.has('more.tji')).toBe(true);
		a.type('people.tji', '"QA"', '"Quality"');
		await a.c.save();
		expect(remoteTexts(r)['more.tji']).toBeUndefined();
		a.type('more.tji', 'effort 1d', 'effort 2d');
		const draft = await a.c.draft();
		expect(draft?.readded).toEqual(['more.tji']);
		await a.c.save();
		expect(remoteTexts(r)['more.tji']).toContain('effort 2d');
		expect(a.c.core.base.kept.size).toBe(0);
		// Nothing deletes on the provider: every tree entry the app sent has content.
		for (const q of r.fake.requestsOf('createTree')) {
			for (const e of (q.body as { tree: Array<{ sha?: unknown }> }).tree)
				expect(e.sha).not.toBeNull();
		}
	});
});

describe('case (merge-flow.ts)', () => {
	it('surfaces a remote path that differs from a workspace file only by case, applying nothing', async () => {
		const r = await rig();
		const a = await r.device();
		const before = a.c.core.base.revision;
		r.push({
			'People.tji': 'resource ops "Ops"\n',
			'more.tji': PLAN['more.tji'].replace('1d', '3d'),
		});
		const o = await a.c.sync();
		expect(o).toMatchObject({ kind: 'failed' });
		expect(a.c.clashes).toEqual(['People.tji']);
		expect(a.c.status.kind).toBe('failed');
		expect(a.texts()['more.tji']).toBe(PLAN['more.tji']);
		expect(a.c.core.base.revision).toBe(before);
	});
});
