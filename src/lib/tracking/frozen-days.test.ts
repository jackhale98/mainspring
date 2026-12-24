// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { applyIntent } from '../tjp/edit/apply';
import '../tjp/edit/batch';
import '../tjp/edit/freeze';
import { setup, textsAfter } from '../tjp/edit/testing';
import { hasFrozen, recordSteps, replaced, workOf } from './frozen-days';

const HEAD = `project p "Plan" 2026-01-05 +2m {
  timezone "UTC"
  now 2026-01-08
  trackingscenario plan
}
resource ann "Ann"
resource bob "Bob"
`;
const files = (a: string, bookings: string): Record<string, string> => ({
	'plan.tjp': `${HEAD}task a "A" { effort 3d allocate ann ${a}}
task b "B" { effort 2d allocate ann, bob }
include "plan-bookings.tji"
`,
	'plan-bookings.tji': bookings,
});
const FROZEN = `supplement resource ann {
  booking a 2026-01-05-09:00-+0000 + 8.0h { overtime 2 }
  booking b 2026-01-06-09:00-+0000 + 4.0h { overtime 2 }
  booking a 2026-01-06-13:00-+0000 + 4.0h,
          2026-01-07-09:00-+0000 + 8.0h { overtime 2 }
}
supplement resource bob {
  booking b 2026-01-06-09:00-+0000 + 8.0h { overtime 2 }
}
`;
const at = (d: string): number => Date.parse(`${d}T00:00:00Z`) / 1000;
const env = { zone: 'UTC' };

describe('work on a frozen day', () => {
	const s = setup(files('', FROZEN));
	const ann = workOf(s.index, 'plan.tjp', 'ann', 'plan');
	const book = (task: string, start: string, end: string) =>
		({ type: 'addBooking', task, resource: 'ann', start, end, scenario: null }) as const;

	it('knows what the freeze wrote for a person, and whose days would go', () => {
		expect(hasFrozen(s.index, 'plan.tjp')).toBe(true);
		expect(ann.frozen.map((f) => f.task)).toEqual(['a', 'b', 'a', 'a']);
		expect(ann.hand).toEqual([]);
		expect(replaced(ann, [at('2026-01-05'), at('2026-01-06')])).toEqual(['a']);
		expect(replaced(ann, [at('2026-01-06'), at('2026-01-07')])).toEqual(['b', 'a']);
		expect(replaced(ann, [at('2026-01-08'), at('2026-01-09')])).toEqual([]);
	});

	it('takes the place of the frozen work of that person on those days, of any task', () => {
		const days = [at('2026-01-06'), at('2026-01-07')] as const;
		const steps = recordSteps(ann, book('b', '2026-01-06', '2026-01-07'), days, env);
		expect(steps?.map((x) => x.type)).toEqual(['clearBookings', 'addBooking']);
		const after = textsAfter(
			s.snap,
			applyIntent(s.snap, s.index, { type: 'batch', intents: steps ?? [] }),
		);
		expect(after['plan-bookings.tji']).toBe(`supplement resource ann {
  booking a 2026-01-05-09:00-+0000 + 8.0h { overtime 2 }
  booking a 2026-01-07-09:00-+0000 + 8.0h { overtime 2 }
}
supplement resource bob {
  booking b 2026-01-06-09:00-+0000 + 8.0h { overtime 2 }
}
`);
		expect(after['plan.tjp']).toContain('booking ann 2026-01-06 - 2026-01-07');
	});

	it('leaves what was recorded by hand, also between two frozen stretches', () => {
		const p = setup(
			files(
				'booking ann 2026-01-06-11:00 - 2026-01-06-12:00 ',
				`supplement resource ann {
  booking b 2026-01-06-09:00-+0000 + 2.0h { overtime 2 }
  booking b 2026-01-06-13:00-+0000 + 4.0h { overtime 2 }
}
`,
			),
		);
		const work = workOf(p.index, 'plan.tjp', 'ann', 'plan');
		expect(work.hand).toHaveLength(1);
		const steps = recordSteps(
			work,
			book('a', '2026-01-06-13:00', '2026-01-06-17:00'),
			[at('2026-01-06'), at('2026-01-07')],
			env,
		);
		expect(steps?.map((x) => ('start' in x ? [x.start, x.end] : null))).toEqual([
			['2026-01-06-09:00', '2026-01-06-11:00'],
			['2026-01-06-13:00', '2026-01-06-17:00'],
			['2026-01-06-13:00', '2026-01-06-17:00'],
		]);
		const after = textsAfter(
			p.snap,
			applyIntent(p.snap, p.index, { type: 'batch', intents: steps ?? [] }),
		);
		expect(after['plan.tjp']).toContain('booking ann 2026-01-06-11:00 - 2026-01-06-12:00');
		expect(after['plan-bookings.tji']).toBe('supplement resource ann {\n}\n');
	});

	it('is a booking alone where nothing is frozen', () => {
		const day = [at('2026-01-08'), at('2026-01-09')] as const;
		const b = book('a', '2026-01-08', '2026-01-09');
		expect(recordSteps(ann, b, day, env)).toEqual([b]);
	});
});
