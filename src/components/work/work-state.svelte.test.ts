// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// What the Work view shows between an edit and the engine's answer (work-state.svelte.ts), over the
// real dispatcher, history and runner with a fake engine: a move shows at once, the text decides while
// the plan does not schedule, and a waiting press of the stepper never outlives a move made after it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../../lib/state/app.svelte';
import { manipulationHarness, type Harness } from '../../lib/state/edits-testing';
import type { RunnerState } from '../../lib/workspace/run-types';
import type { WorkItem } from '../../lib/work/types';
import { progressKey, WorkState } from './work-state.svelte';

const TASK = 'design.research'; // complete 40 in the text

let h: Harness;
let off: () => void;
let stop: () => void;
afterEach(() => {
	off();
	stop();
	h.dispose();
});

const box = vi.hoisted(() => ({ login: 'octo' }));
vi.mock('../../lib/storage/github/github-shared', () => ({
	githubClient: () => ({ store: { get: () => Promise.resolve({ login: box.login }) } }),
}));

async function setup(planLocation?: object) {
	({ h } = await manipulationHarness());
	let run = $state.raw<RunnerState | null>(null);
	off = h.runner.subscribe((s) => (run = s));
	const selectTask = vi.fn();
	const app = {
		edits: h.edits,
		inspector: { view: null },
		readOnly: false,
		planLocation,
		selectTask,
		get run() {
			return run;
		},
		get index() {
			return run?.index ?? null;
		},
	} as unknown as AppState;
	let w!: WorkState;
	stop = $effect.root(() => {
		w = new WorkState(app);
	});
	const item = (task = TASK): WorkItem => w.items.find((i) => i.task === task)!;
	return { w, item, selectTask, selected: () => selectTask.mock.lastCall?.[0] as string };
}
const complete = (): string | undefined => /task research[^}]*complete (\d+)/.exec(h.text())?.[1];

describe('the Work state', () => {
	it('shows a move before the engine has answered, and selects the task it opens', async () => {
		const { w, item, selected } = await setup();
		expect([item().column, item().recorded]).toEqual(['doing', 40]);
		expect(await w.move(item(), 'done')).toBe(true);
		expect(complete()).toBe('100');
		expect([item().column, item().recorded]).toEqual(['done', 100]);
		await w.move(item(), 'doing');
		expect([w.open, selected()]).toEqual([TASK, `task:${TASK}`]);
	});

	it('shows the work of the person signed in, once the plan knows their login', async () => {
		const { w } = await setup({ kind: 'github', account: 'a1', owner: 'o', repo: 'r' });
		await w.findMe();
		expect(w.person).toBeNull();
		const [, second] = w.people;
		await h.edits.dispatch(
			{
				type: 'setCustomAttr',
				kind: 'resource',
				id: second!.id,
				attr: 'GitHub',
				value: { type: 'text', text: 'Octo' },
				declare: { id: 'GitHub', name: 'GitHub', type: 'text' },
			},
			{ label: { text: 'x', approx: false } },
		);
		await h.shown();
		await w.findMe();
		expect(w.person?.id).toBe(second!.id);
		// A choice made by hand wins.
		w.setPerson(w.people[0]!.id);
		expect(w.person?.id).toBe(w.people[0]!.id);
	});

	it('takes an undone move back while the plan does not schedule', async () => {
		const { w, item } = await setup();
		await w.move(item(), 'done');
		await h.finish({ ok: false });
		expect(item().column).toBe('done');
		h.history.undo();
		await h.shown();
		expect(complete()).toBe('40');
		expect([item().column, item().recorded]).toEqual(['doing', 40]);
	});

	it('writes a typed number as it is: 98 is not done and 2 is started', async () => {
		const { w, item } = await setup();
		await w.record(TASK, 98);
		expect([complete(), item().column, item().recorded]).toEqual(['98', 'doing', 98]);
		await w.record(TASK, 2);
		expect([complete(), item().column]).toEqual(['2', 'doing']);
	});

	it('keeps a move made right after a press of the stepper', async () => {
		const { w, item } = await setup();
		const pressed = w.record(TASK, 45, progressKey(TASK));
		const moved = w.move(item(), 'done');
		// The stepper ends its burst as it goes away with its row.
		w.flush(progressKey(TASK));
		await Promise.all([pressed, moved]);
		expect(complete()).toBe('100');
		expect(item().column).toBe('done');
	});

	it('shows what the text says after a burst that came back to where it began', async () => {
		const { w, item } = await setup();
		const key = progressKey(TASK);
		const up = w.record(TASK, 45, key);
		const back = w.record(TASK, 40, key);
		w.flush(key);
		await Promise.all([up, back]);
		await h.shown();
		expect([complete(), item().recorded]).toEqual(['40', 40]);
	});
});
