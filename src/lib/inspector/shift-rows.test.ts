// SPDX-License-Identifier: GPL-2.0-or-later
// A person's shifts in their details (shift-rows.ts): what shows, and the three edits.
import { describe, expect, it } from 'vitest';
import { applyIntent } from '../tjp/edit/apply';
import { setup, textsAfter } from '../tjp/edit/testing';
import type { Edit } from './edit';
import { assignEdit, newShiftEdit, newWeek, removeEdit, shiftFacts } from './shift-rows';

const PLAN = `project p "P" 2026-01-05 +3m { timezone "UTC" }
shift early "Early" { workinghours mon - fri 6:00 - 14:00 }
resource team "Team" {
  shifts early 2026-02-02 - 2026-02-07
  resource ana "Ana" { shifts early 2026-01-05 - 2026-01-10 }
}
resource bo "Bo"
task a "A" { effort 1d allocate ana }
`;
const read = (text = PLAN) => {
	const s = setup(text);
	return { s, ws: s.snap, index: s.index };
};
const after = (edit: Edit, text = PLAN) => {
	const r = read(text);
	const plan = applyIntent(r.ws, r.index, edit.intent);
	return plan.status === 'edit' ? textsAfter(r.ws, plan)['plan.tjp'] : plan.status;
};

describe('shiftFacts', () => {
	it('lists their shifts with first and last day, the group’s among them', () => {
		const f = shiftFacts(read(), 'ana');
		expect(f?.items.map((i) => [i.name, i.dates, i.from, i.remove !== null])).toEqual([
			['Early', 'Feb 2, 2026 – Feb 6, 2026', 'Team', false],
			['Early', 'Jan 5, 2026 – Jan 9, 2026', null, true],
		]);
		expect(f?.summary).toBe('Early');
		expect(f?.shifts).toEqual([{ id: 'early', name: 'Early' }]);
	});

	it('says nothing of a person on none', () => {
		const f = shiftFacts(read(), 'bo');
		expect([f?.items, f?.summary]).toEqual([[], '']);
		expect(shiftFacts(read(), 'gone')).toBeNull();
	});

	it('reads none that a macro writes', () => {
		const f = shiftFacts(
			read(PLAN.replace('resource bo "Bo"', 'resource bo "Bo" { shifts ${m} }')),
			'bo',
		);
		expect(f?.textOnly).not.toBeNull();
	});
});

describe('the edits', () => {
	const bo = () => shiftFacts(read(), 'bo')!;

	it('put a person on a shift up to and with the last day', () => {
		const e = assignEdit(bo(), 'early', '2026-03-02', '2026-03-06');
		expect(e).not.toBe('order');
		expect(after(e as Edit)).toContain('shifts early 2026-03-02 - 2026-03-07');
		expect(assignEdit(bo(), 'early', '2026-03-06', '2026-03-02')).toBe('order');
		// One day.
		expect(assignEdit(bo(), 'early', '2026-03-06', '2026-03-06')).not.toBe('order');
	});

	it('remove the one that is theirs', () => {
		const f = shiftFacts(read(), 'ana')!;
		const own = f.items.find((i) => i.from === null)!;
		const text = after(removeEdit(f, own)!) as string;
		expect(text).not.toContain('2026-01-05 - 2026-01-10');
		expect(text).toContain('shifts early 2026-02-02 - 2026-02-07');
		expect(
			removeEdit(
				f,
				f.items.find((i) => i.from !== null)!,
			),
		).toBeNull();
	});

	it('declare a new shift with an id from its name that is free', () => {
		const days = newWeek().days;
		const first = newShiftEdit(bo(), ' Early ', days);
		expect(first.id).toBe('early2');
		const text = after(first.edit) as string;
		expect(text).toMatch(/shift early2 "Early" \{\s+workinghours mon - fri 9:00 - 17:00/);
		expect(text).toContain('workinghours sat, sun off');
		expect(newShiftEdit(bo(), 'Été 2', days).id).toBe('ete_2');
		expect(newShiftEdit(bo(), '2nd', days).id).toBe('shift_2nd');
		expect(newShiftEdit(bo(), '夜', days).id).toBe('shift');
	});
});
