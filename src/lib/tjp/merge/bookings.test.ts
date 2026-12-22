// SPDX-License-Identifier: GPL-2.0-or-later
// Two devices that both record work on one task (phase-5.md 5.4): what does not clash is kept from
// both, one booking entered twice is kept once, and a person booked twice at one time is a conflict,
// since TaskJuggler refuses that plan.
import { describe, expect, it } from 'vitest';
import { applyIntent } from '../edit/apply';
import '../edit/bookings';
import { record } from '../edit/bookings-testing';
import { setup, textsAfter } from '../edit/testing';
import type { EditIntent } from '../edit/types';
import { merge1 } from './testing';

const HEAD =
	'project p "P" 2026-01-05 +3m { timezone "UTC" now 2026-02-02 scenario plan "P" { scenario actual "A" } }\nresource ana "Ana"\nresource bob "Bob"\n';
const plan = (lines = '', person = ''): string =>
	`${HEAD}task a "A" {\n  effort 9d\n  allocate ana\n${lines}}\ntask b "B" {\n  effort 9d\n  allocate bob\n}\nsupplement resource ana {\n  email "a"\n${person}}\n`;
const line = (days: string, who = 'ana'): string => `  booking ${who} ${days} { sloppy 2 }\n`;

const after = (text: string, intent: EditIntent): string => {
	const s = setup(text);
	return textsAfter(s.snap, applyIntent(s.snap, s.index, intent))['plan.tjp'] as string;
};
const days = (start: string, end: string, more = {}): EditIntent => record({ start, end, ...more });

const MON = days('2026-01-05', '2026-01-06');
const THU = days('2026-01-08', '2026-01-09');

describe('two devices record work on one task', () => {
	it.each([
		['different days', '', MON, THU, 2],
		['one day after the other', '', MON, days('2026-01-06', '2026-01-07'), 2],
		[
			'two halves of a day',
			'',
			days('2026-01-05-09:00', '+3h'),
			days('2026-01-05-13:00', '+4h'),
			2,
		],
		[
			'the same days of two people',
			'',
			MON,
			days('2026-01-05', '2026-01-06', { resource: 'bob' }),
			2,
		],
		[
			'the same days in two scenarios',
			'',
			MON,
			days('2026-01-05', '2026-01-06', { scenario: 'actual' }),
			2,
		],
		['the same work', '', MON, MON, 1],
		['two more days, next to one there is', line('2026-01-12 +1d'), MON, THU, 3],
	])('%s: both stay', (_name, there, ours, theirs, n) => {
		const base = plan(there);
		const m = merge1(base, after(base, ours), after(base, theirs));
		expect(m.conflicts).toEqual([]);
		const text = m.files.get('plan.tjp') as string;
		expect(text.match(/booking /g)).toHaveLength(n);
		// Nothing is booked twice: making the second edit after the first records the same days.
		const s = setup(text);
		const spans = (x: string): string[] =>
			setup(x)
				.index.bookings.map((b) => [
					b.resource,
					b.scenario,
					b.intervals?.map((i) => [i.start, i.end]),
				])
				.map((x) => JSON.stringify(x))
				.sort();
		for (const i of [ours, theirs])
			expect(applyIntent(s.snap, s.index, i)).toMatchObject({ reason: 'already-set' });
		if (n === 2 && !/after the other/.test(_name) && ours !== theirs)
			expect(spans(text)).toEqual(spans(after(after(base, ours), theirs)));
	});

	it.each([
		['days that overlap', '', days('2026-01-05', '2026-01-08'), days('2026-01-07', '2026-01-09')],
		['hours that overlap', '', days('2026-01-05-09:00', '+4h'), MON],
		[
			'one run made longer on both',
			line('2026-01-05 - 2026-01-06'),
			days('2026-01-06', '2026-01-07'),
			days('2026-01-06', '2026-01-08'),
		],
		// Both can stay, but a changed statement beside a new one of its keyword is one conflict for
		// every list (keyed.ts); either side's days can be chosen.
		[
			'a run made longer, and a new line after it',
			line('2026-01-05 +1d'),
			days('2026-01-06', '+1d'),
			THU,
		],
	])('%s: a conflict', (_name, there, ours, theirs) => {
		const base = plan(there);
		expect(merge1(base, after(base, ours), after(base, theirs)).conflicts.length).toBeGreaterThan(
			0,
		);
	});

	it('what cannot be read meets everything of that person, and in a person every task does', () => {
		const conflicts = (ours: string, theirs: string): number =>
			merge1(plan(), ours, theirs).conflicts.length;
		expect(conflicts(plan(line('${days}')), plan(line('2026-01-05')))).toBe(1);
		expect(conflicts(plan(line('2026-01-05-00:00-+0200 +1d')), plan(line('2026-01-05')))).toBe(1);
		expect(conflicts(plan(line('${days}')), plan(line('2026-01-05', 'bob')))).toBe(0);
		expect(conflicts(plan(line('${days}', '${who}')), plan(line('2026-01-05', 'bob')))).toBe(1);
		const inAna = (task: string, d: string): string => plan('', line(d, task));
		expect(conflicts(inAna('a', '2026-01-05 +2d'), inAna('b', '2026-01-06'))).toBe(1);
		expect(conflicts(inAna('a', '2026-01-05'), inAna('b', '2026-01-06'))).toBe(0);
	});
});
