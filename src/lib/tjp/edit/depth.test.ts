// SPDX-License-Identifier: GPL-2.0-or-later
// The intents of release 6 (allocation-options.ts, limits.ts, shifts.ts, link-ends.ts,
// replace-person.ts, resource-flags.ts): the exact text
// each writes, its undo, that asking again changes nothing, and every refusal. depth.engine.test.ts
// checks the same cases on TaskJuggler.
import { describe, expect, it } from 'vitest';
import './allocation-options';
import { applyIntent } from './apply';
import { ALLOCATIONS, ALLOCATIONS_REFUSED } from './depth-allocations-testing';
import { LIMITED, LIMITS_REFUSED } from './depth-limits-testing';
import { LINKS, LINKS_REFUSED } from './depth-links-testing';
import { FLAGGING, FLAGGING_REFUSED, SWAPS, SWAPS_REFUSED } from './depth-people-testing';
import { change, type Edited, type Refusal } from './depth-testing';
import { SHIFTS, SHIFTS_REFUSED } from './depth-shifts-testing';
import './limits';
import './link-ends';
import './replace-person';
import './resource-flags';
import './shifts';
import { setup, textsAfter } from './testing';
import type { EditIntent } from './types';

const PLAN = 'plan.tjp';
function run(plan: string, intent: EditIntent): string {
	const s = setup(plan);
	const r = applyIntent(s.snap, s.index, intent);
	if (r.status !== 'edit') return `${r.status} ${r.reason}`;
	const text = textsAfter(s.snap, r)[PLAN] as string;
	const back = r.edit.inverse[PLAN]?.apply(setup(text).file().text).toString();
	expect(back, 'undone').toBe(plan);
	return text;
}
const crlf = (s: string): string => s.replace(/\n/g, '\r\n');

const TABLES: ReadonlyArray<[string, readonly Edited[], readonly Refusal[]]> = [
	['setAllocation', ALLOCATIONS, ALLOCATIONS_REFUSED],
	['setLimit', LIMITED, LIMITS_REFUSED],
	['shifts', SHIFTS, SHIFTS_REFUSED],
	['setLinkEnds', LINKS, LINKS_REFUSED],
	['replacePerson', SWAPS, SWAPS_REFUSED],
	['setResourceFlag', FLAGGING, FLAGGING_REFUSED],
];

describe.each(TABLES)('%s', (_name, edited, refused) => {
	it.each(edited.map((c) => [c.name, c] as const))('writes: %s', (_n, c) => {
		const want = change(c.plan, c.swaps);
		expect(run(c.plan, c.intent)).toBe(want);
		expect(run(crlf(c.plan), c.intent)).toBe(crlf(want));
		// A new shift is there now; everything else is as asked.
		expect(run(want, c.intent)).toMatch(/^(noop|refused id-collision)/);
	});

	it.each(refused.map((c) => [c.name, c] as const))('refuses: %s', (_n, c) => {
		expect(run(c.plan, c.intent)).toBe(`refused ${c.reason}`);
	});

	it('refuses a file that is included twice, or change it for both', () => {
		const c = edited[0] as Edited;
		const head = c.plan.indexOf('}\n') + 2;
		const files = {
			[PLAN]: `${c.plan.slice(0, head)}include "rest.tji"\ninclude "rest.tji"\n`,
			'rest.tji': c.plan.slice(head),
		};
		const s = setup(files);
		expect(applyIntent(s.snap, s.index, c.intent).status).toBe('refused');
	});
});
