// SPDX-License-Identifier: GPL-2.0-or-later
// Rates and fixed costs of the file (T52), in the plan and as the wasm engine adds them up. The engine part
// needs the built engine (npm run build:engine); it is skipped without it unless TJP_EDIT_ENGINE=1.
import { describe, expect, it, vi } from 'vitest';
import { parseBaselines } from '../../baselines/file';
import { isBaselinesPath } from '../../baselines/path';
import { NO_ENGINE, refused, schedule } from './testing/engine';
import { importText, notesOf, planOf } from './testing/fixtures';
import { projectXml, type Xml } from './testing/random';

vi.setConfig({ testTimeout: 120_000 });

type Row = readonly [name: string, level: number, hours: number, more?: readonly Xml[number][]];

/** Tasks one after the other; Ana does those with hours, unless `alone` names them. */
function file(rows: readonly Row[], rate: number | null, alone: readonly string[] = []): string {
	return projectXml([
		['StartDate', '2026-03-02T08:00:00'],
		['CurrencyCode', 'USD'],
		[
			'Tasks',
			rows.map(([name, level, hours, more = []], n) => [
				'Task',
				[
					['UID', name === 'All' ? 0 : n + 1],
					['Name', name],
					['OutlineLevel', level],
					['Duration', `PT${hours}H0M0S`],
					['Milestone', hours === 0 ? 1 : 0],
					...more,
				],
			]),
		],
		[
			'Resources',
			[
				[
					'Resource',
					[
						['UID', 1],
						['Name', 'Ana'],
						['StandardRate', rate],
					],
				],
			],
		],
		[
			'Assignments',
			rows.flatMap(([name, , hours], n) =>
				hours === 0 || alone.includes(name)
					? []
					: [
							[
								'Assignment',
								[
									['TaskUID', n + 1],
									['ResourceUID', 1],
									['Units', 1],
									['Work', `PT${hours}H0M0S`],
								],
							] as const,
						],
			),
		],
	]);
}
const fixed = (hundredths: number, accrual?: number): readonly Xml[number][] => [
	['FixedCost', hundredths],
	...(accrual === undefined ? [] : [['FixedCostAccrual', accrual] as const]),
];

const HOUSE = file(
	[
		['House', 1, 0, fixed(50000, 1)],
		['Walls', 2, 16, fixed(120050, 2)],
		['Crane', 2, 8, fixed(90000)],
		['Permit', 2, 0, fixed(20000)],
		['Garden', 1, 8],
	],
	50,
	['Crane'],
);

describe('costs of a file', () => {
	it('opens with costs on, rates per day and each fixed cost on its account', () => {
		const i = importText(HOUSE);
		expect(planOf(i)).toContain(`}

account cost "Cost" {
  account labor "Labor"
  account other "Other"
}
account revenue "Revenue"
balance cost revenue

resource ana "Ana" {
  rate 400
}

task house "House" {
  chargeset labor
  charge 500 onstart
  task walls "Walls" {
    charge 1200.5 onend
    effort 2d
    allocate ana
  }
  task crane "Crane" {
    purge chargeset
    chargeset other
    charge 900 onend
    length 1d
  }
  task permit "Permit" {
    purge chargeset
    chargeset other
    charge 200 onend
    milestone
  }
}
task garden "Garden" {
  chargeset labor
  effort 1d
  allocate ana
}
`);
		// TaskJuggler cannot spread one; on a milestone there is nothing to spread.
		expect(notesOf(i)).toEqual({ 'cost-spread': ['Crane'] });
	});

	it('is a plan without costs when the file has none', () => {
		for (const text of [file([['Walls', 1, 8]], null), file([['Walls', 1, 8, fixed(0)]], 0)]) {
			expect(planOf(importText(text))).not.toMatch(/account|charge|balance|rate/);
			expect(notesOf(importText(text))).toEqual({});
		}
	});

	it('keeps the cost of a baseline as its budget, when it had one', () => {
		const set = (n: number, cost: number): Xml[number] => [
			'Baseline',
			[
				['Number', n],
				['Start', '2026-03-02T08:00:00'],
				['Finish', '2026-03-03T17:00:00'],
				['Cost', cost],
			],
		];
		const rows: Row[] = [
			['Walls', 1, 16, [set(0, 75050), set(1, 0)]],
			['Garden', 1, 8, [set(0, 0), set(1, 0)]],
		];
		const budgets = (rate: number | null) => {
			const i = importText(file(rows, rate));
			const text = [...i.files].find(([name]) => isBaselinesPath(name))?.[1] ?? '';
			return parseBaselines(text).map((b) => b.tasks.map((t) => t.cost));
		};
		expect(budgets(50)).toEqual([
			[750.5, 0],
			[undefined, undefined],
		]);
		// What cost something then is not in a plan without rates and fixed costs.
		expect(budgets(null)).toEqual([
			[undefined, undefined],
			[undefined, undefined],
		]);
	});

	it('says which fixed costs are left out: below zero, or on the project as a whole', () => {
		const i = importText(
			file(
				[
					['All', 0, 0, fixed(100000)],
					['Walls', 1, 8, fixed(-5000)],
				],
				null,
			),
		);
		expect(planOf(i)).not.toMatch(/account|charge|balance/);
		expect(notesOf(i)).toEqual({ cost: ['Walls', 'All'] });
		const odd = (rate: number, project: number, walls: number) =>
			notesOf(
				importText(
					file(
						[
							['All', 0, 0, fixed(project)],
							['Walls', 1, 8, fixed(walls, 2)],
						],
						rate,
					),
				),
			);
		expect(odd(-5, -100, 0)).toEqual({ rates: ['Ana'], cost: ['All'] });
		expect(odd(2e9, 0, 2e11)).toEqual({ rates: ['Ana'], cost: ['Walls'] });
		expect(odd(0, 0, 0.4)).toEqual({});
	});

	it('takes a rate to the hundredth of a cent, as days are added up', () => {
		expect(planOf(importText(file([['Walls', 1, 8]], 33.333)))).toContain('rate 266.664');
	});

	it.skipIf(NO_ENGINE)('costs what Project’s own formula gives', async () => {
		const r = await schedule(importText(HOUSE));
		expect(refused(r)).toEqual([]);
		const costs = r.costs?.scenarios['plan'];
		expect(r.costs?.currency).toBe('USD');
		const of = (id: string): number | undefined => costs?.tasks[id]?.cost.total;
		// 16 h at 50 and 1,200.50; a day of the crane; 8 h at 50.
		expect(of('house.walls')).toBeCloseTo(2000.5, 6);
		expect(of('house.crane')).toBeCloseTo(900, 6);
		expect(of('house')).toBeCloseTo(500 + 2000.5 + 900 + 200, 6);
		expect(of('garden')).toBeCloseTo(400, 6);
		expect(costs?.accounts['other']?.total).toBeCloseTo(1100, 6);
		expect(costs?.withoutAccount).toEqual([]);
	});
});
