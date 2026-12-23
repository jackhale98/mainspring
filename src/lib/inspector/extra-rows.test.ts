// SPDX-License-Identifier: GPL-2.0-or-later
// The rows release 6 adds to the details (extra-rows.ts): which there are for a task, a person and a
// group, what a closed one says, and that one the plan does not set is marked so.
import { describe, expect, it } from 'vitest';
import { detailStrings as D } from '../strings-details';
import { setup } from '../tjp/edit/testing';
import type { PropertyKind } from '../tjp/index';
import { extraRows, extrasOf } from './extra-rows';

const s = setup(`project p "P" 2026-01-05 +10w {
  extend task { text Customer "Customer" }
  extend resource { text Phone "Phone" }
}
flags placeholder
shift early "Early" { workinghours mon - fri 6:00 - 14:00 }
resource team "Team" {
  resource ana "Ana" { limits { dailymax 4h } shifts early flags placeholder Phone "12" }
  resource bo "Bo"
}
task a "A" { effort 3d Customer "Acme" }
`);
const read = { ws: s.snap, index: s.index };
/** Label and closed value of each row; one that is not set in brackets. */
const rows = (of: PropertyKind, id: string): Record<string, string> => {
	const x = extrasOf(read, of, id);
	if (!x) throw new Error(`nothing for ${id}`);
	expect(x.id).toBe(id);
	return Object.fromEntries(
		extraRows(x).map((r) => {
			if (r.unset) expect(r.value).toBe(D.notSet);
			return [r.key, r.unset ? `(${r.label})` : r.value];
		}),
	);
};

describe('extraRows', () => {
	it('has limits and the custom fields of a task', () => {
		expect(rows('task', 'a')).toEqual({ limits: '(Limits)', 'custom:Customer': 'Acme' });
	});

	it('has shifts and the placeholder of a person too', () => {
		expect(rows('resource', 'ana')).toEqual({
			limits: '4h per day',
			shifts: expect.stringContaining('Early'),
			placeholder: 'Yes',
			'custom:Phone': '12',
		});
		expect(Object.values(rows('resource', 'bo')).every((v) => v.startsWith('('))).toBe(true);
	});

	it('has no placeholder for a group, and nothing for what the plan does not have', () => {
		expect(Object.keys(rows('resource', 'team'))).toEqual(['limits', 'shifts', 'custom:Phone']);
		expect(extrasOf(read, 'resource', 'nobody')).toBeNull();
	});
});
