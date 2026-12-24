// SPDX-License-Identifier: GPL-2.0-or-later
// The way through the freeze sheet, with the engine in Node in the app's place.
import { flushSync } from 'svelte';
import { describe, expect, it } from 'vitest';
import type { EngineMessage, ScheduleResult } from '../../engine/protocol';
import { freezeStrings } from '../strings-freeze';
import { HAS_ENGINE, planOf, run } from '../tjp/edit/freeze-testing';
import { dayText, FreezeFlow, type FreezeHost } from './freeze-flow.svelte';

const PLAN = `project p "Freeze plan" 2026-01-05 +3m {
  timezone "UTC"
  now 2026-01-14
}
resource ann "Ann"
resource bob "Bob"
task a "Design" {
  effort 4d
  allocate ann
}
task r "Review" {
  effort 8d
  allocate ann
  complete 20
}
task w "Write up" {
  depends !r
  effort 2d
  allocate ann
}
`;
const DAY = '2026-01-19';
const S = freezeStrings.sheet;

async function rig(over: Partial<FreezeHost> = {}) {
	const q = planOf({ 'plan.tjp': PLAN });
	let result = await run({ 'plan.tjp': PLAN }, 'plan.tjp');
	let turn = $state(0);
	const files = (): Record<string, string> =>
		Object.fromEntries(
			[...q.workspace.snapshot().files.keys()].map((p) => [
				p,
				q.workspace.state(p)!.doc.toString(),
			]),
		);
	const written: string[] = [];
	const host: FreezeHost = {
		basis: () => {
			void turn;
			return { ws: q.workspace.snapshot(), index: q.index(), result };
		},
		async settled() {
			result = await run(files(), 'plan.tjp');
			turn++;
			return host.basis();
		},
		schedule: (other, entry) => run({ ...other }, entry),
		changedSince: (version) => q.workspace.changesSince(version).size > 0,
		ensureFile: (path) =>
			q.workspace.snapshot().files.has(path) || q.workspace.addFile(path, '') === 'added',
		dispatch(intent, label) {
			written.push(label);
			const r = q.apply(intent);
			return Promise.resolve({
				status: r.status === 'edit' ? 'applied' : r.status,
				...(r.status === 'refused' ? { reason: r.reason } : {}),
			});
		},
		...over,
	};
	const flow = new FreezeFlow(host, '2026-03-01');
	flow.setDay(DAY);
	return {
		q,
		host,
		flow,
		files,
		written,
		/** A change from outside, as typing under the sheet would be. */
		async type(line: string) {
			const ws = q.workspace;
			const state = ws.state('plan.tjp')!;
			ws.commit(
				'plan.tjp',
				state.update({ changes: { from: state.doc.length, insert: line } }),
				'typing',
			);
			await host.settled();
			flushSync();
		},
	};
}

describe.skipIf(!HAS_ENGINE)('FreezeFlow', { timeout: 120_000 }, () => {
	it('tries first, writes on the yes, and ticks nothing by itself', async () => {
		const t = await rig();
		const plan = t.flow.plan;
		expect(plan?.status === 'ready' && plan.behind.map((b) => [b.task, b.left])).toEqual([
			['r', '6.4d'],
		]);
		expect(t.flow.ticked.size).toBe(0);
		await t.flow.preview();
		expect(t.flow.view).toBe('preview');
		expect(t.flow.trial?.ticked).toBe(false);
		expect(t.files()['plan.tjp']).toBe(PLAN);
		await t.flow.confirm();
		expect(t.flow.view).toBe('done');
		expect(t.written).toEqual([freezeStrings.edit.freeze(dayText(DAY))]);
		expect(t.files()['plan.tjp']).toContain('trackingscenario plan');
		expect(t.files()['plan-bookings.tji']).toContain('booking');
	});

	it('takes the work left of a ticked task, and says what it cannot read', async () => {
		const t = await rig();
		t.flow.type('r', 'soon');
		expect(t.flow.ticked.has('r')).toBe(true);
		await t.flow.preview();
		expect([t.flow.view, t.flow.bad, t.flow.problem]).toEqual(['form', 'r', null]);
		t.flow.type('r', '7d');
		expect(t.flow.bad).toBeNull();
		await t.flow.preview();
		expect(t.flow.trial?.ticked).toBe(true);
		expect(t.flow.trial?.outcome?.moved.map((m) => m.task)).not.toContain('r');
		await t.flow.confirm();
		expect(t.files()['plan.tjp']).toContain('effort 15d');
	});

	it('takes no day after today', async () => {
		const t = await rig();
		t.flow.setDay('2026-03-02');
		expect([t.flow.late, t.flow.plan]).toEqual([true, null]);
		await t.flow.preview();
		expect(t.flow.view).toBe('form');
		expect(t.written).toEqual([]);
	});

	it('writes nothing when the trial stops, and names the tasks', async () => {
		const stops: EngineMessage = {
			level: 'error',
			id: 'overbooked_effort',
			text: 'Task r has more booked than its effort.',
			file: null,
			line: null,
			column: null,
			scenario: 'plan',
		};
		const t = await rig({
			schedule: async (files, entry) => {
				const r = await run({ ...files }, entry);
				return { ...r, ok: false, messages: [stops] };
			},
		});
		await t.flow.preview();
		expect(t.flow.view).toBe('form');
		expect(t.flow.problem).toContain(stops.text);
		await t.flow.confirm();
		expect(t.written).toEqual([]);
	});

	it('lets a trial go that is cancelled', async () => {
		let answer: (r: ScheduleResult | null) => void = () => undefined;
		let aborted: AbortSignal | undefined;
		const t = await rig({
			schedule: (_, __, signal) => {
				aborted = signal;
				return new Promise((done) => (answer = done));
			},
		});
		const going = t.flow.preview();
		expect(t.flow.view).toBe('trying');
		t.flow.cancel();
		expect([t.flow.view, aborted?.aborted]).toEqual(['form', true]);
		answer(null);
		await going;
		expect([t.flow.view, t.flow.problem, t.flow.trial]).toEqual(['form', null, null]);
	});

	it('says so when there is no answer at all', async () => {
		const t = await rig({ schedule: () => Promise.resolve(null) });
		await t.flow.preview();
		expect([t.flow.view, t.flow.problem]).toEqual(['form', S.noRun]);
	});

	it('tries again by itself, once, when the text changed under it', async () => {
		const t = await rig();
		await t.flow.preview();
		await t.type('task x "Extra" {\n  effort 1d\n  allocate bob\n}\n');
		await t.flow.confirm();
		expect([t.flow.view, t.flow.changed, t.written.length]).toEqual(['preview', true, 0]);
		await t.type('task y "More" {\n  effort 1d\n  allocate bob\n}\n');
		await t.flow.confirm();
		expect([t.flow.view, t.flow.changed, t.written.length]).toEqual(['form', true, 0]);
	});

	it('has nothing to write for a day it is frozen to already', async () => {
		const t = await rig();
		await t.flow.preview();
		await t.flow.confirm();
		// The host now answers with the frozen text and its schedule.
		await t.host.settled();
		const again = new FreezeFlow(t.host, '2026-03-01');
		again.setDay(DAY);
		await again.preview();
		expect([again.view, again.trial?.outcome]).toEqual(['preview', null]);
	});
});

describe('dayText', () => {
	const now = new Date('2026-06-01T00:00:00Z');
	it('leaves out the year that is now', () => {
		expect(dayText('2026-01-19', now, 'en-US')).toBe('Jan 19');
		expect(dayText('2025-12-31', now, 'en-US')).toBe('Dec 31, 2025');
		expect(dayText('', now, 'en-US')).toBe('');
	});
});
