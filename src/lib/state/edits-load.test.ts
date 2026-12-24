// SPDX-License-Identifier: GPL-2.0-or-later
// `EditDispatcherDeps.load`: what the open plan needs is there before an edit is planned.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { harness, type Harness } from './edits-testing';

let h: Harness;
afterEach(() => {
	h.dispose();
	vi.useRealTimers();
});

const effort = { type: 'setAttr', task: 'a', attr: 'effort', value: '9d' } as const;
const label = { text: 'E', approx: false };
const PLAN = 'project p "P" 2026-01-01 +1m\ntask a "A" {\n  effort 1d\n}\n';

describe('load', () => {
	it('holds an edit until it has arrived, and lets it go when it cannot', async () => {
		let arrive: () => void = () => undefined;
		const loading = new Promise<void>((go) => (arrive = go));
		h = harness({ entry: 'plan.tjp', files: { 'plan.tjp': PLAN } }, { load: () => loading });
		await h.finish();
		const done = h.edits.dispatch(effort, { label });
		await h.shown();
		expect(h.text()).toBe(PLAN);
		arrive();
		await expect(done).resolves.toMatchObject({ status: 'applied' });
		expect(h.text()).toContain('effort 9d');
	});

	it('is nothing for a plan that needs none, and a failed load does not stop the edit', async () => {
		let asked = 0;
		h = harness(
			{ entry: 'plan.tjp', files: { 'plan.tjp': PLAN } },
			{ load: () => (asked++ === 0 ? Promise.reject(new Error('offline')) : null) },
		);
		await h.finish();
		await expect(h.edits.dispatch(effort, { label })).resolves.toMatchObject({
			status: 'applied',
		});
		expect(asked).toBe(1);
	});

	it('is not waited for for ever, and only once', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const never = new Promise<void>(() => undefined);
		h = harness({ entry: 'plan.tjp', files: { 'plan.tjp': PLAN } }, { load: () => never });
		await h.finish();
		const first = h.edits.dispatch(effort, { label });
		await vi.advanceTimersByTimeAsync(3900);
		expect(h.text()).toBe(PLAN);
		await vi.advanceTimersByTimeAsync(200);
		await expect(first).resolves.toMatchObject({ status: 'applied' });
		const next = h.edits.dispatch({ ...effort, value: '3d' }, { label });
		await vi.advanceTimersByTimeAsync(0);
		await expect(next).resolves.toMatchObject({ status: 'applied' });
	});
});
