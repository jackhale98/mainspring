// SPDX-License-Identifier: GPL-2.0-or-later
// The way out, tried before it is offered: with answers made up here, and on the engine (skipped without it).
import { describe, expect, it, vi } from 'vitest';
import { loadCorpus, planRequest } from '../../../../engine/golden/run-wasm.mjs';
import type { EngineMessage, ScheduleResult } from '../../../engine/protocol';
import { planFreeze } from './freeze-plan';
import { HAS_ENGINE, must, planOf, run, type Plan } from './freeze-testing';
import type { FrozenFiles, WayOut } from './freeze-types';
import { findWayOut } from './freeze-way';
import type { EditIntent } from './types';

vi.setConfig({ testTimeout: 120_000 });

const FILE = 'plan-bookings.tji';
const TEXTS = {
	'plan.tjp': `project p "P" 2026-01-05 +2m { now 2026-01-14 trackingscenario plan }
resource ann "Ann"
task a "A" { effort 5d allocate ann }
task b "B" { effort 5d allocate ann }
task c "C" { effort 5d allocate ann }
include "${FILE}"
`,
	[FILE]: `supplement resource ann {
  booking a 2026-01-05-09:00-+0000 + 8.0h { overtime 2 }
  booking b 2026-01-06-09:00-+0000 + 8.0h { overtime 2 }
}
supplement task c {
  start 2026-01-07-09:00-+0000
}
`,
};
const error = (id: string, text: string): EngineMessage =>
	({ id, text, level: 'error', file: null, line: null }) as EngineMessage;
const stop = (m: EngineMessage) => ({ ok: false, messages: [m] }) as unknown as ScheduleResult;
const OK = { ok: true, messages: [] } as unknown as ScheduleResult;
const about = (task: string) => error('task_pred_before', `Task ${task} (…) must start after …`);

/** The way out with these answers of the engine, and the files it was asked for. */
async function way(first: EngineMessage, ...answers: ScheduleResult[]) {
	const p = planOf(TEXTS);
	const asked: FrozenFiles[] = [];
	const out = await findWayOut(p.workspace.snapshot(), p.index(), first, async (files) => {
		asked.push(files);
		return answers[asked.length - 1] ?? stop(first);
	});
	return { out, asked };
}

describe('findWayOut', () => {
	it('gives what helps at once, after one schedule of the text without it', async () => {
		const { out, asked } = await way(about('a'), OK);
		expect(out).toMatchObject({ tasks: ['a'], all: false, intent: { type: 'batch' } });
		expect(asked).toHaveLength(1);
		expect(asked[0]?.[FILE]).not.toContain('booking a');
		expect(asked[0]?.[FILE]).toContain('booking b');
	});

	it('clears what the next error is about with it, in one edit', async () => {
		const { out } = await way(about('b'), stop(about('a')), OK);
		expect(out).toMatchObject({ tasks: ['a', 'b'], all: false });
		expect(out?.intent.type === 'batch' && out.intent.intents.length).toBe(2);
	});

	it('takes all of the freeze when clearing ends nowhere, or no task is named', async () => {
		const all = { tasks: ['a', 'b', 'c'], all: true, intent: { type: 'unfreeze' } };
		const same = await way(about('a'), stop(about('a')), OK);
		expect(same.out).toEqual(all);
		expect(same.asked[1]?.[FILE]).toBe('');
		const none = await way(error('sched_runaway', 'Some tasks did not fit.'), OK);
		expect(none.out).toEqual(all);
		expect(none.asked).toHaveLength(1);
	});

	it('is null when the plan stops without its freeze too', async () => {
		expect((await way(about('a'))).out).toBeNull();
	});
});

describe.skipIf(!HAS_ENGINE)('findWayOut on the engine', () => {
	const TASKS = `project p "P" 2026-01-05 +8m {
  timezone "UTC"
  now 2026-01-05
}
resource ann "Ann"
resource bob "Bob"
task a "A" { effort 4d allocate ann }
task b "B" { depends !a effort 6d allocate bob }
task l "L" { effort 5d allocate ann }
`;
	async function after(
		files: Readonly<Record<string, string>>,
		day: string,
		...edits: EditIntent[]
	): Promise<{ p: Plan; out: WayOut | null }> {
		const p = planOf(files);
		const plan = must(planFreeze(p.ask(await run(p.workspace.texts(), 'plan.tjp'), day)));
		p.workspace.addFile(plan.path, '');
		must(p.apply(plan.intent));
		for (const e of edits) must(p.apply(e));
		const stopped = await run(p.workspace.texts(), 'plan.tjp');
		const first = stopped.messages.find((m) => m.level === 'error');
		if (!first) throw new Error('it schedules');
		const out = await findWayOut(p.workspace.snapshot(), p.index(), first, (f) =>
			run(f, 'plan.tjp'),
		);
		return { p, out };
	}

	it('clears a finished task that is to start later, with what came after it', async () => {
		const later = { type: 'setAttr', task: 'a', attr: 'start', value: '2026-01-19' } as const;
		const { p, out } = await after({ 'plan.tjp': TASKS }, '2026-01-14', later);
		expect(out).toMatchObject({ tasks: ['a', 'b'], all: false });
		if (out) must(p.apply(out.intent));
		expect((await run(p.workspace.texts(), 'plan.tjp')).ok).toBe(true);
	});

	// TaskJuggler says these where the bookings file is read, with names of their own.
	it.each([
		['becomes a milestone', 'task a "A" { milestone }', ['a']],
		// The new subtask is not booked, so what waits for the group has to move too.
		['gets a subtask', 'task a "A" { task s "S" { effort 1d allocate ann } }', ['a', 'b']],
	])('clears recorded work, not the freeze, when a task %s', async (_, line, cleared) => {
		const p = planOf({ 'plan.tjp': TASKS });
		const plan = must(planFreeze(p.ask(await run(p.workspace.texts(), 'plan.tjp'), '2026-01-14')));
		p.workspace.addFile(plan.path, '');
		must(p.apply(plan.intent));
		const files = p.workspace.texts();
		files['plan.tjp'] = files['plan.tjp']!.replace('task a "A" { effort 4d allocate ann }', line);
		const q = planOf(files);
		const first = (await run(files, 'plan.tjp')).messages.find((m) => m.level === 'error');
		expect(first?.id).toMatch(/^booking_(milestone|no_leaf)$/);
		const out = await findWayOut(q.workspace.snapshot(), q.index(), first!, (f) =>
			run(f, 'plan.tjp'),
		);
		expect(out).toMatchObject({ tasks: cleared, all: false });
		if (out) must(q.apply(out.intent));
		expect((await run(q.workspace.texts(), 'plan.tjp')).ok).toBe(true);
	});

	it('takes the freeze out when the status date is gone', async () => {
		const gone = { type: 'removeProjectAttr', attr: 'now' } as const;
		const { p, out } = await after({ 'plan.tjp': TASKS }, '2026-01-14', gone);
		expect(out).toMatchObject({ all: true, intent: { type: 'unfreeze' } });
		if (out) must(p.apply(out.intent));
		expect((await run(p.workspace.texts(), 'plan.tjp')).ok).toBe(true);
	});

	it('clears nothing where the dates in the plan itself do not fit', async () => {
		const { plan, golden } = loadCorpus().find(
			(x: { plan: { id: string } }) => x.plan.id === 'syn-11-tz-southern-sydney',
		)!;
		const { files } = planRequest(plan, golden, 0);
		// `summer` starts at a date of its own, which is now before the end of `ferry`.
		const grown = {
			type: 'setAttr',
			task: 'southern.ferry',
			attr: 'effort',
			value: '40d',
		} as const;
		const { out } = await after(files, '2027-01-21', grown);
		expect(out).toBeNull();
	});
});
