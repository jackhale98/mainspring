// SPDX-License-Identifier: GPL-2.0-or-later
// What the modules of release 6 read for a view: the options of an allocated person, the limits of a
// task or a person, the plan's shifts and who is on them.
import { describe, expect, it } from 'vitest';
import { allocationOptions } from './allocation-options';
import { limitsOf } from './limits';
import { assignedShifts, shiftsOf } from './shifts-read';
import { setup } from './testing';

const HEAD = 'project p "P" 2026-01-05 +2m { timezone "UTC" }\nmacro m [persistent]\n';
const DAY = Date.UTC(2026, 0, 5) / 1000;

describe('allocationOptions', () => {
	const options = (item: string) => {
		const s = setup(
			`${HEAD}resource ana "A"\nresource bo "B"\nresource cy "C"\ntask t "T" { effort 1d allocate ${item} }\n`,
		);
		const site = s.index.allocations.find((a) => a.resource === 'ana');
		return site && allocationOptions(s.ctx, site);
	};
	it('reads them all, over several statements; the last way to choose counts', () => {
		expect(options('ana')).toEqual({
			alternatives: [],
			select: null,
			persistent: false,
			mandatory: false,
		});
		expect(
			options('ana { alternative bo select order alternative cy persistent select random }'),
		).toEqual({ alternatives: ['bo', 'cy'], select: 'random', persistent: true, mandatory: false });
	});
	it('is null where a macro writes one', () => expect(options('ana { ${m} }')).toBeNull());
});

describe('limitsOf', () => {
	const of = (plan: string, kind: 'task' | 'resource', id: string) => {
		const s = setup(HEAD + plan);
		const r = limitsOf(s.ctx, kind, id);
		return (
			r && [r.inherited, ...r.limits.map((l) => `${l.limit} ${l.value}${l.options ? ' …' : ''}`)]
		);
	};
	const TEAM =
		'limits { monthlymax 100h }\nresource team "T" {\n  limits { dailymax 4h { period 2026-01-05 +1w } }\n  resource ana "A"\n  resource bo "B" { limits { weeklymax 2 d } }\n}\nresource cy "C"\nresource dee "D" { limits { } }\n';
	it('gives the set that holds: the own one, or the one taken over', () => {
		expect(of(TEAM, 'resource', 'team')).toEqual([false, 'dailymax 4h …']);
		expect(of(TEAM, 'resource', 'ana')).toEqual([true, 'dailymax 4h …']);
		expect(of(TEAM, 'resource', 'bo')).toEqual([false, 'weeklymax 2 d']);
		expect(of(TEAM, 'resource', 'cy')).toEqual([true, 'monthlymax 100h']);
		expect(of(TEAM, 'resource', 'dee')).toEqual([false]);
		expect(of('resource x "X"\n', 'resource', 'x')).toEqual([false]);
	});
	it("does not give a task its group's: they count for all its work together", () => {
		const plan = 'task g "G" { limits { dailymax 4h } task t "T" }\n';
		expect(of(plan, 'task', 'g.t')).toEqual([false]);
		expect(of(plan, 'task', 'g')).toEqual([false, 'dailymax 4h']);
	});
	it('is null for what cannot be read, or is not there', () => {
		expect(of('resource x "X" { limits { ${m} } }\n', 'resource', 'x')).toBeNull();
		expect(of('', 'resource', 'x')).toBeNull();
	});
});

describe('the shifts of a plan', () => {
	const PLAN =
		'shift day "Day" { shift short "Short \\"day\\"" { workinghours fri off } }\nshift night "Night"\n' +
		'resource team "T" {\n  shifts day 2026-01-05 +1w\n  resource ana "A" { shifts night 2026-01-12 - 2026-01-13, short 2026-01-20 +1d }\n}\n' +
		'resource bo "B" { shifts night }\nresource cy "C" { shifts ${m} }\n';
	const s = setup(HEAD + PLAN);
	it('are those in other shifts too', () => {
		expect(shiftsOf(s.ctx).map((d) => [d.id, d.name])).toEqual([
			['day', 'Day'],
			['short', 'Short "day"'],
			['night', 'Night'],
		]);
	});
	it("are a person's with their team's", () => {
		const days = (id: string) =>
			assignedShifts(s.ctx, id)?.map((a) => [
				a.shift,
				(a.start - DAY) / 86400,
				(a.end - DAY) / 86400,
				a.inherited,
			]);
		expect(days('ana')).toEqual([
			['day', 0, 7, true],
			['night', 7, 8, false],
			['short', 15, 16, false],
		]);
		// Without dates it is the whole project, two months of 365/12 days.
		expect(days('bo')?.[0]?.slice(0, 2)).toEqual(['night', 0]);
		expect(days('bo')?.[0]?.[2]).toBeCloseTo((2 * 365) / 12, 0);
		expect(assignedShifts(s.ctx, 'cy')).toBeNull();
	});
});
