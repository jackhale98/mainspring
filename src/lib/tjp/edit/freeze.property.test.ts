// SPDX-License-Identifier: GPL-2.0-or-later
// Random plans on the engine (ADR-0029, "Done when" 2, 5, 6 and 7 of release 10): a freeze schedules and moves
// nothing it can hold, native's limits aside; later changes leave the past as it is; clearing takes out exactly
// what was asked; the way out of an error ends in a plan that schedules; Undo gives the bytes back.
// Needs the built engine (npm run build:engine); skipped without it unless TJP_EDIT_ENGINE=1.
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import type { ScheduleResult } from '../../../engine/protocol';
import { freezeOutcome, frozenTexts, planFreeze } from './freeze-plan';
import { wayOut } from './freeze-out';
import { HAS_ENGINE, planOf, run, type Plan } from './freeze-testing';
import type { EditIntent } from './types';

vi.setConfig({ testTimeout: 600_000 });
const RUNS = Number(process.env['TJP_FREEZE_RUNS'] ?? 20);
const PEOPLE = ['ann', 'bob', 'cy'] as const;
const day = (n: number): string => new Date(Date.UTC(2026, 0, 5 + n)).toISOString().slice(0, 10);

const person = fc.record({
	efficiency: fc.constantFrom('1.0', '0.8', '1.2', '0.7', '1.1', '0.9'),
	leave: fc.option(fc.integer({ min: 0, max: 14 }), { nil: null }),
});
const task = fc.record({
	size: fc.constantFrom('effort', 'effort', 'effort', 'length', 'duration'),
	amount: fc.integer({ min: 1, max: 9 }),
	who: fc.subarray([...PEOPLE], { minLength: 1 }),
	after: fc.option(fc.nat(9), { nil: null }),
	gap: fc.boolean(),
	priority: fc.constantFrom(300, 500, 800),
	group: fc.boolean(),
});
const plan = fc.record({
	zone: fc.constantFrom('UTC', 'Europe/Berlin', 'America/New_York'),
	people: fc.tuple(person, person, person),
	tasks: fc.array(task, { minLength: 2, maxLength: 7 }),
	oneLine: fc.boolean(),
	at: fc.integer({ min: 2, max: 25 }),
	pick: fc.nat(100),
});
type Shape = typeof plan extends fc.Arbitrary<infer T> ? T : never;

function textOf(s: Shape): string {
	const ids: string[] = [];
	const out = [
		`project p "P" 2026-01-05 +8m { timezone "${s.zone}" now 2026-01-05 }`,
		...PEOPLE.map((id, i) => {
			const p = s.people[i as 0 | 1 | 2];
			const leave = p.leave === null ? '' : ` leaves annual ${day(p.leave)} +2d`;
			return `resource ${id} "${id}" { efficiency ${p.efficiency}${leave} }`;
		}),
	];
	s.tasks.forEach((t, i) => {
		const id = `t${i}`;
		const pred = t.after === null || i === 0 ? null : ids[t.after % i];
		const body = [
			...(pred ? [`depends ${pred}${t.gap ? ' { gapduration 1d }' : ''}`] : []),
			`${t.size} ${t.amount}d`,
			`priority ${t.priority}`,
			`allocate ${t.who.join(', ')}`,
		];
		const inner = s.oneLine ? `{ ${body.join(' ')} }` : `{\n  ${body.join('\n  ')}\n}`;
		out.push(t.group ? `task g${i} "G" {\ntask ${id} "T" ${inner}\n}` : `task ${id} "T" ${inner}`);
		ids.push(t.group ? `g${i}.${id}` : id);
	});
	return out.join('\n') + '\n';
}

/** What was booked before the day, line by line. */
function past(r: ScheduleResult, minutes: number): string[] {
	return r.bookings
		.flatMap((b) =>
			b.intervals
				.filter(([from]) => from < minutes)
				.map(([from, to]) => `${b.task} ${b.resource} ${from} ${Math.min(to, minutes)}`),
		)
		.sort();
}

describe.skipIf(!HAS_ENGINE)('any plan, frozen', () => {
	it('holds, stays as it is after changes, can be cleared and moved, and has a way out', async () => {
		await fc.assert(
			fc.asyncProperty(plan, async (s) => {
				const p = planOf({ 'plan.tjp': textOf(s) });
				const schedule = () => run(p.workspace.texts(), 'plan.tjp');
				const before = await schedule();
				fc.pre(before.ok && !!before.project);
				const got = planFreeze(p.ask(before, day(s.at)));
				if (got.status !== 'ready') throw new Error(JSON.stringify(got));
				const trial = frozenTexts(p.workspace.snapshot(), p.index(), got.intent);
				p.workspace.addFile(got.path, '');
				const old = p.workspace.texts();
				const edit = p.apply(got.intent);
				if (edit.status !== 'edit') throw new Error(JSON.stringify(edit));
				expect(p.workspace.texts()).toEqual(trial);
				for (const f of p.workspace.snapshot().files.values())
					expect(edit.edit.inverse[f.path]?.apply(f.text).toString() ?? f.text.toString()).toBe(
						old[f.path],
					);

				// The day in minutes of the plan, by the status date the engine read.
				const frozen = await schedule();
				const start = Date.parse(frozen.project?.start ?? '');
				const cut = (Date.parse(frozen.project?.now ?? '') - start) / 60_000;
				const was = past(before, cut);
				expect(past(frozen, cut)).toEqual(was);
				const o = freezeOutcome(before, frozen, got.scenario);
				expect(o.errors).toEqual([]);
				// What still runs, or is to come, may move (ADR-0029); what is over may not.
				for (const m of o.moved) expect([m, (m.from.end ?? 0) > cut]).toEqual([m, true]);

				// A leave in the past, an urgent task, less effort where work has begun.
				const texts = p.workspace.texts();
				const begun = got.intent.work.flatMap((w) => w.items.map((it) => it.task));
				const id = begun[s.pick % Math.max(1, begun.length)];
				const small: EditIntent[] =
					id && s.tasks[Number(/t(\d)$/.exec(id)?.[1])]?.size === 'effort'
						? [{ type: 'setAttr', task: id, attr: 'effort', value: '1h' }]
						: [];
				for (const i of small) p.apply(i);
				const changed = p.workspace.texts();
				changed['plan.tjp'] = (changed['plan.tjp'] ?? '').replace(
					'include "plan-bookings.tji"',
					`supplement resource ann { leaves sick 2026-01-06 +3d }\ntask urgent "U" { priority 1000 effort 3d allocate ann }\ninclude "plan-bookings.tji"`,
				);
				const later = await run(changed, 'plan.tjp');
				expect(later.messages.filter((m) => m.level === 'error')).toEqual([]);
				expect(past(later, cut)).toEqual(was);

				// Clearing a person's day takes that and nothing else.
				const q = planOf(texts);
				const who = PEOPLE[s.pick % 3] ?? 'ann';
				const from = day(s.pick % (s.at + 1));
				const to = new Date(Date.parse(from) + 86400e3).toISOString().slice(0, 10);
				q.apply({
					type: 'clearBookings',
					of: { task: null, resource: who },
					scenario: null,
					start: from,
					end: to,
				});
				const lines = (x: Plan): string[] =>
					x
						.index()
						.bookings.flatMap((b) =>
							(b.intervals ?? []).map((iv) => `${b.task} ${b.resource} ${iv.start} ${iv.end}`),
						)
						.sort();
				// The status date is midnight of `at`, and no clock changes in these weeks.
				const midnight = cut - (s.at - (s.pick % (s.at + 1))) * 1440;
				const inDay = (l: string): boolean => {
					const [, by, a] = l.split(' ');
					const at = Number(a) / 60 - start / 60_000;
					return by === who && at >= midnight && at < midnight + 1440;
				};
				expect(lines(q)).toEqual(lines(planOf(texts)).filter((l) => !inDay(l)));

				// A moved task takes its recorded work along, a deleted one takes it out; the rest stays.
				const all = [...before.tasks.keys()].map((i) => before.tasks[i]?.id ?? '');
				const it0 = all[s.pick % all.length] ?? '';
				const into = all.find((x) => /^g\d$/.test(x) && !it0.startsWith(x)) ?? null;
				const next = `${into && s.oneLine ? `${into}.` : ''}${it0.split('.').at(-1)}`;
				const mine = (x: string): boolean => x === it0 || x.startsWith(`${it0}.`);
				const byTask = (f: (id: string) => string | null): string[] =>
					was
						.flatMap((l) => {
							const [t = '', ...rest] = l.split(' ');
							const to = f(t);
							return to === null ? [] : [[to, ...rest].join(' ')];
						})
						.sort();
				const parent = into && s.oneLine ? into : null;
				const moves: [EditIntent, string[]][] = [
					[
						{ type: 'moveTask', task: it0, parent, index: 0 },
						byTask((x) => (mine(x) ? next + x.slice(it0.length) : x)),
					],
					[{ type: 'deleteTask', task: it0 }, byTask((x) => (mine(x) ? null : x))],
				];
				for (const [i, want] of moves) {
					const m = planOf(texts);
					const r = m.apply(i);
					if (r.status !== 'edit') continue;
					const after = await run(m.workspace.texts(), 'plan.tjp');
					expect(after.messages.filter((x) => x.level === 'error')).toEqual([]);
					expect(past(after, cut)).toEqual(want);
				}

				// Longer work before begun work stops the plan; the way out ends in one that schedules.
				const w = planOf(texts);
				if (id && small.length > 0) {
					w.apply({ type: 'setAttr', task: id, attr: 'effort', value: '12d' });
					for (let i = 0; ; i++) {
						const r = await run(w.workspace.texts(), 'plan.tjp');
						const error = r.messages.find((m) => m.level === 'error');
						if (!error) break;
						const out = wayOut(w.workspace.snapshot(), w.index(), error);
						expect([i < s.tasks.length, error.text, out !== null]).toEqual([
							true,
							error.text,
							true,
						]);
						if (out) expect(w.apply(out.intent).status).toBe('edit');
					}
				}
			}),
			{ numRuns: RUNS },
		);
	});
});
