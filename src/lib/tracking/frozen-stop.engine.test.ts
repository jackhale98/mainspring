// SPDX-License-Identifier: GPL-2.0-or-later
// A record of work on frozen days against the engine: what is offered schedules, and what is refused would
// have stopped the plan. Needs the built engine (npm run build:engine); skipped without it, except with
// TJP_EDIT_ENGINE=1. FC_RUNS and FC_SEED: other and more plans.
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import { trackingStrings } from '../strings-tracking';
import { planFreeze } from '../tjp/edit/freeze-plan';
import { HAS_ENGINE, must, planOf, run, ZONES, type Plan } from '../tjp/edit/freeze-testing';
import { byHand, daysOf, frozenRecord, type Ask } from './record-frozen';
import { recordedDates } from './record';
import { recordLines } from './lines';
import { recordSteps, workOf } from './frozen-days';

vi.setConfig({ testTimeout: 300_000 });
const S = trackingStrings.record.stops;

interface Frozen {
	readonly p: Plan;
	readonly result: ScheduleResult;
}

/** The plan, frozen on `day`; null when it does not schedule or cannot be frozen. */
async function freeze(text: string, day: string): Promise<Frozen | null> {
	const p = planOf({ 'plan.tjp': text });
	const before = await run(p.workspace.texts(), 'plan.tjp');
	const plan = before.ok ? planFreeze(p.ask(before, day)) : null;
	if (plan?.status !== 'ready') return null;
	p.workspace.addFile(plan.path, '');
	must(p.apply(plan.intent));
	const result = await run(p.workspace.texts(), 'plan.tjp');
	return result.ok ? { p, result } : null;
}

interface Form {
	readonly task: string;
	readonly person: string;
	readonly from: string;
	readonly to: string;
	readonly hours?: readonly [string, string] | undefined;
}

/** What the form asks for, as the record form does (RecordWork.svelte); null when it says no by itself. */
function asked({ p, result }: Frozen, f: Form): Ask | null {
	const project = result.project!;
	const cal = {
		startEpoch: Date.parse(project.start) / 1000,
		env: { zone: project.timezone, zones: ZONES },
	};
	const own = p.index().bookings.filter((b) => b.task === f.task);
	const hand = recordLines(byHand(own, 'plan.tjp'), cal.startEpoch, (r) => r)
		.filter((l) => l.resource === f.person)
		.map((l) => [l.start, l.end] as const);
	const [fromTime, toTime] = f.hours ?? ['', ''];
	const form = { from: f.from, to: f.to, fromTime, toTime };
	const work = result.resources.find((r) => r.id === f.person)?.scenarios['plan']?.workingTime;
	const dates = recordedDates(form, project, cal, hand, work ?? project.workingTime ?? []);
	const days = daysOf(form, cal);
	if (typeof dates === 'string' || !days) return null;
	const booking = {
		type: 'addBooking',
		task: f.task,
		resource: f.person,
		...dates,
		scenario: null,
	} as const;
	return { booking, days, result, cal };
}

/** Whether the plan schedules with this record, checked or not; null when the edit itself is refused. */
async function schedules({ p }: Frozen, ask: Ask): Promise<boolean | null> {
	const steps = recordSteps(
		workOf(p.index(), 'plan.tjp', ask.booking.resource, 'plan'),
		ask.booking,
		ask.days,
		ask.cal.env,
	);
	const q = planOf(p.workspace.texts());
	const r = q.apply({ type: 'batch', intents: steps! });
	return r.status === 'edit' ? (await run(q.workspace.texts(), 'plan.tjp')).ok : null;
}

const HEAD = `project p "Plan" 2026-03-02 +3m {
  timezone "UTC"
  now 2026-03-02
}
resource ann "Ann"
resource bob "Bob"
resource cy "Cy" { limits { dailymax 6h } }
`;

describe.skipIf(!HAS_ENGINE)('a record on frozen days', () => {
	const said = (f: Frozen, ask: Ask): string | null => {
		const r = frozenRecord(f.p.workspace.snapshot(), f.p.index(), ask);
		return 'refused' in r ? r.refused : null;
	};

	it('is refused where it would stop the plan, in words that say which tasks', async () => {
		const f = (await freeze(
			`${HEAD}task walls "Walls" { effort 3d allocate ann }
task paint "Paint" { depends walls effort 4d allocate bob }
`,
			'2026-03-09',
		))!;
		const cases: [Form, string][] = [
			[
				{ task: 'walls', person: 'ann', from: '2026-03-02', to: '2026-03-05' },
				S.ends('Walls', ['Paint']),
			],
			[
				{
					task: 'walls',
					person: 'ann',
					from: '2026-03-03',
					to: '2026-03-03',
					hours: ['09:00', '12:00'],
				},
				S.leaves('Walls', ['Paint']),
			],
			[
				{ task: 'paint', person: 'bob', from: '2026-03-04', to: '2026-03-04' },
				S.early('Paint', ['Walls']),
			],
		];
		for (const [form, words] of cases) {
			const ask = asked(f, form)!;
			expect(said(f, ask)).toBe(words);
			expect(await schedules(f, ask)).toBe(false);
		}
		const fine = asked(f, { task: 'paint', person: 'cy', from: '2026-03-06', to: '2026-03-06' })!;
		expect(said(f, fine)).toBeNull();
		expect(await schedules(f, fine)).toBe(true);
	});

	it('is offered exactly where the plan still schedules (no gaps between the tasks)', async () => {
		const people = ['ann', 'bob', 'cy'] as const;
		const task = fc.record({
			after: fc.array(fc.nat(5), { maxLength: 2 }),
			onstart: fc.boolean(),
			size: fc.constantFrom(
				'effort 1d',
				'effort 2d',
				'effort 12h',
				'effort 3d',
				'length 2d',
				'duration 3d',
			),
			who: fc.subarray([...people], { minLength: 1, maxLength: 2 }),
			group: fc.boolean(),
		});
		const day = fc.integer({ min: 2, max: 13 }).map((d) => `2026-03-${String(d).padStart(2, '0')}`);
		const form = fc.record({
			task: fc.nat(4),
			person: fc.constantFrom(...people),
			from: day,
			hours: fc.option(fc.constant(['09:00', '11:00'] as const), { nil: undefined, freq: 3 }),
		});
		let asks = 0;
		await fc.assert(
			fc.asyncProperty(
				fc.array(task, { minLength: 3, maxLength: 5 }),
				fc.array(form, { minLength: 4, maxLength: 4 }),
				async (tasks, forms) => {
					const id = (k: number): string => (tasks[k]!.group ? `g${k}.t` : `t${k}`);
					const text = tasks.map((t, k) => {
						const to = [...new Set(t.after.filter((x) => x < k))].map(
							(x, i) => `${id(x)}${t.onstart && i === 0 ? ' { onstart }' : ''}`,
						);
						const body = `{ ${to.length > 0 ? `depends ${to.join(', ')} ` : ''}${t.size} allocate ${t.who.join(', ')} }`;
						return t.group
							? `task g${k} "G${k}" {\n  task t "T${k}" ${body}\n}\n`
							: `task t${k} "T${k}" ${body}\n`;
					});
					const f = await freeze(HEAD + text.join(''), '2026-03-14');
					if (!f) return;
					for (const x of forms) {
						if (x.task >= tasks.length) continue;
						const ask = asked(f, { ...x, task: id(x.task), to: x.from });
						const ok = ask && (await schedules(f, ask));
						if (ask === null || ok === null) continue;
						asks++;
						const why = said(f, ask);
						expect({ ok: why === null, why, ask: ask.booking }).toMatchObject({ ok });
					}
				},
			),
			{
				numRuns: Number(process.env['FC_RUNS'] ?? 15),
				seed: Number(process.env['FC_SEED'] ?? 20260309),
				endOnFailure: true,
			},
		);
		expect(asks).toBeGreaterThan(10);
	});
});
