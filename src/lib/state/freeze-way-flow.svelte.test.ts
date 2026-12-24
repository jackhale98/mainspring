// SPDX-License-Identifier: GPL-2.0-or-later
// The way out as the notice goes through it, with the engine in Node in the app's place.
import { describe, expect, it } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import { freezeStrings } from '../strings-freeze';
import { planFreeze } from '../tjp/edit/freeze-plan';
import { HAS_ENGINE, must, planOf, run } from '../tjp/edit/freeze-testing';
import { WayOutFlow, type WayHost } from './freeze-way-flow.svelte';

const PLAN = `project p "Freeze plan" 2026-01-05 +3m {
  timezone "UTC"
  now 2026-01-14
}
resource ann "Ann"
task a "Design" {
  effort 4d
  allocate ann
}
`;

/** A frozen plan that an edit has stopped. */
async function rig(over: Partial<WayHost> = {}) {
	const q = planOf({ 'plan.tjp': PLAN });
	const files = (): Record<string, string> =>
		Object.fromEntries(
			[...q.workspace.snapshot().files.keys()].map((p) => [
				p,
				q.workspace.state(p)!.doc.toString(),
			]),
		);
	const freeze = must(planFreeze(q.ask(await run(files(), 'plan.tjp'), '2026-01-19')));
	q.workspace.addFile(freeze.path, '');
	must(q.apply(freeze.intent));
	const type = (line: string): void => {
		const state = q.workspace.state('plan.tjp')!;
		q.workspace.commit(
			'plan.tjp',
			state.update({ changes: { from: state.doc.length, insert: line } }),
			'typing',
		);
	};
	type('supplement task a {\n  start 2026-01-26\n}\n');
	const message = (await run(files(), 'plan.tjp')).messages.find((m) => m.level === 'error')!;
	const written: string[] = [];
	const host: WayHost = {
		stopped: () => ({ ws: q.workspace.snapshot(), index: q.index(), message }),
		schedule: (other, entry) => run({ ...other }, entry),
		changedSince: (version) => q.workspace.changesSince(version).size > 0,
		dispatch(intent, label) {
			written.push(label);
			const r = q.apply(intent);
			return Promise.resolve({ status: r.status === 'edit' ? 'applied' : r.status });
		},
		...over,
	};
	return { flow: new WayOutFlow(host), host, type, files, written };
}

describe.skipIf(!HAS_ENGINE)('WayOutFlow', { timeout: 120_000 }, () => {
	it('looks only when asked, and what it does lets the plan schedule', async () => {
		const t = await rig();
		expect(t.flow.state).toEqual({ kind: 'idle' });
		const looking = t.flow.find();
		expect(t.flow.state.kind).toBe('looking');
		await looking;
		expect(t.flow.state).toMatchObject({ kind: 'found', names: ['Design'] });
		await t.flow.apply();
		expect(t.written).toEqual([freezeStrings.edit.clear]);
		expect((await run(t.files(), 'plan.tjp')).ok).toBe(true);
		expect(t.flow.state.kind).toBe('idle');
	});

	it('looks again instead of acting on an answer for an older text', async () => {
		const t = await rig();
		await t.flow.find();
		t.type('task b "B" {\n  effort 1d\n  allocate ann\n}\n');
		await t.flow.apply();
		expect(t.written).toEqual([]);
		expect(t.flow.state.kind).toBe('found');
	});

	it('stops looking when told to', async () => {
		let answer: (r: ScheduleResult | null) => void = () => undefined;
		let signal: AbortSignal | undefined;
		const t = await rig({
			schedule: (_, __, s) => {
				signal = s;
				return new Promise((done) => (answer = done));
			},
		});
		const looking = t.flow.find();
		await Promise.resolve();
		t.flow.cancel();
		answer(null);
		await looking;
		expect([t.flow.state.kind, signal?.aborted]).toEqual(['idle', true]);
	});

	it('says that the search did not finish when there is no answer', async () => {
		const t = await rig({ schedule: () => Promise.resolve(null) });
		await t.flow.find();
		expect(t.flow.state).toEqual({ kind: 'failed' });
	});
});
