// SPDX-License-Identifier: GPL-2.0-or-later
// `freeze`, `unfreeze` and `clearBookings` on the text (ADR-0029). What the schedule makes of it:
// freeze.engine.test.ts.
import { describe, expect, it } from 'vitest';
import { applyIntent } from './apply';
import './freeze';
import { planOf, type Plan } from './freeze-testing';
import type { EditIntent, EditResult, IntentOf } from './types';

const utc = (s: string): number => Date.parse(`${s}Z`) / 1000;
const item = (task: string, start: string, hours: number) => ({
	task,
	start: utc(start),
	end: utc(start) + hours * 3600,
});
const freeze = (over: Partial<IntentOf<'freeze'>> = {}): IntentOf<'freeze'> => ({
	type: 'freeze',
	until: '2026-01-08',
	scenario: 'plan',
	work: [
		{
			resource: 'ann',
			items: [item('a', '2026-01-05T09:00', 8), item('a', '2026-01-06T09:00', 4)],
		},
		{ resource: 'bob', items: [] },
	],
	starts: [],
	...over,
});
const FROZEN = `supplement resource ann {
  booking a 2026-01-05-09:00-+0000 + 8.0h,
          2026-01-06-09:00-+0000 + 4.0h { overtime 2 }
}
supplement resource bob {
}
`;
const BODY = `resource ann "Ann"
resource bob "Bob"
task a "A" { effort 5d allocate ann }
`;
const plan = (header: string, more: Record<string, string> = {}, body = BODY): Plan =>
	planOf({ 'plan.tjp': `${header}\n${body}`, 'plan-bookings.tji': '', ...more });
/** Applies, checks that Undo gives the bytes back, and returns the texts. */
function apply(p: Plan, intent: EditIntent): Record<string, string> {
	const old = p.workspace.texts();
	const r = p.apply(intent);
	if (r.status !== 'edit') throw new Error(JSON.stringify(r));
	const now = p.workspace.texts();
	const back = { ...now };
	for (const f of p.workspace.snapshot().files.values()) {
		const inv = r.edit.inverse[f.path];
		if (inv) back[f.path] = inv.apply(f.text).toString();
	}
	expect(back).toEqual(old);
	return now;
}
const reason = (r: EditResult): string => (r.status === 'edit' ? 'edit' : r.reason);

describe('freeze', () => {
	it.each([
		[
			'a body',
			'project p "P" 2026-01-05 +2m {\n  timezone "UTC"\n}',
			'project p "P" 2026-01-05 +2m {\n  timezone "UTC"\n  now 2026-01-08\n  trackingscenario plan\n}',
		],
		[
			'a body on one line',
			'project p "P" 2026-01-05 +2m { timezone "UTC" }',
			'project p "P" 2026-01-05 +2m { timezone "UTC" now 2026-01-08 trackingscenario plan }',
		],
		[
			'an empty body',
			'project p "P" 2026-01-05 +2m {}',
			'project p "P" 2026-01-05 +2m { now 2026-01-08 trackingscenario plan }',
		],
		[
			'no body',
			'project p "P" 2026-01-05 +2m',
			'project p "P" 2026-01-05 +2m {\n  now 2026-01-08\n  trackingscenario plan\n}',
		],
		[
			'both there, on one line with the brace',
			'project p "P" 2026-01-05 +2m { trackingscenario plan now 2026-01-05 }',
			'project p "P" 2026-01-05 +2m { trackingscenario plan now 2026-01-08 }',
		],
		[
			'scenarios after the rest',
			'project p "P" 2026-01-05 +2m {\n  now 2026-01-05 # today\n  currency "EUR"\n  scenario plan "Plan"\n}',
			'project p "P" 2026-01-05 +2m {\n  now 2026-01-08 # today\n  currency "EUR"\n  scenario plan "Plan"\n  trackingscenario plan\n}',
		],
		[
			// The date is read in UTC there, and the day is one in New York.
			'a status date before the time zone',
			'project p "P" 2026-01-05 +2m {\n  now 2026-01-05\n  timezone "America/New_York"\n}',
			'project p "P" 2026-01-05 +2m {\n  now 2026-01-08-05:00\n  timezone "America/New_York"\n  trackingscenario plan\n}',
		],
	])('writes the header with %s', (_, before, after) => {
		const now = apply(plan(before), freeze());
		expect(now['plan.tjp']).toBe(
			`${after}\n${BODY}\ninclude "plan-bookings.tji"\n`.replace('\n\ni', '\ni'),
		);
	});

	const HEAD = 'project p "P" 2026-01-05 +2m { now 2026-01-08 trackingscenario plan }';

	it('changes nothing but its lines, and is a no-op the second time', () => {
		const p = plan(HEAD);
		const now = apply(p, freeze());
		expect(now['plan-bookings.tji']).toBe(FROZEN);
		expect(now['plan.tjp']).toBe(`${HEAD}\n${BODY}include "plan-bookings.tji"\n`);
		expect(p.apply(freeze())).toEqual({ status: 'noop', reason: 'already-set' });
	});

	it('touches only the lines of the days that came later', () => {
		const p = plan(HEAD);
		apply(p, freeze());
		const more = freeze({
			until: '2026-01-10',
			work: [
				{
					resource: 'ann',
					items: [...(freeze().work[0]?.items ?? []), item('a', '2026-01-08T09:00', 8)],
				},
				{ resource: 'bob', items: [] },
			],
		});
		const old = p.workspace.snapshot().files.get('plan-bookings.tji')?.text;
		const r = applyIntent(p.workspace.snapshot(), p.index(), more);
		if (r.status !== 'edit' || !old) throw new Error('no edit');
		const touched: string[] = [];
		r.edit.changes['plan-bookings.tji']?.iterChanges((a, b) => touched.push(old.sliceString(a, b)));
		expect(touched).toEqual(['          2026-01-06-09:00-+0000 + 4.0h { overtime 2 }\n']);
	});

	it.each([
		['a task', 'task b "B" { duration 1d }\n'],
		['a task without a break at the end', 'task b "B" { duration 1d }'],
		['another include', 'include "more.tji"\n'],
	])('moves the include below %s that was added after it', (_, added) => {
		const p = plan(HEAD, { 'more.tji': 'task b "B" { duration 1d }\n' });
		const once = apply(p, freeze())['plan.tjp'] ?? '';
		const q = planOf({ ...p.workspace.texts(), 'plan.tjp': once + added });
		const now = apply(q, freeze())['plan.tjp'] ?? '';
		expect(now.trimEnd().endsWith('\ninclude "plan-bookings.tji"')).toBe(true);
		expect(now.split('plan-bookings').length).toBe(2);
		expect(now).toContain(BODY + added.trimEnd());
	});

	it('changes a status date in an included header file, and writes a CRLF plan in CRLF', () => {
		const inc = plan('project p "P" 2026-01-05 +2m {\n  include "head.tji"\n}', {
			'head.tji': 'now 2026-01-05\n',
		});
		expect(apply(inc, freeze())['head.tji']).toBe('now 2026-01-08\n');
		const p = planOf({
			'plan.tjp': `${HEAD}\n${BODY}`.replace(/\n/g, '\r\n'),
			'plan-bookings.tji': '',
		});
		const now = apply(p, freeze());
		for (const text of Object.values(now)) expect(text).not.toMatch(/[^\r]\n/);
		expect(p.apply(freeze())).toMatchObject({ status: 'noop' });
	});

	it('writes the scenario in front when the tracked one is not the top', () => {
		const p = plan(
			'project p "P" 2026-01-05 +2m { scenario plan "Plan" { scenario actual "Actual" } trackingscenario actual }',
		);
		const starts = [{ task: 'a', start: utc('2026-01-05T00:00') }];
		const now = apply(p, freeze({ scenario: 'actual', starts }));
		expect(now['plan-bookings.tji']).toBe(`supplement resource ann {
  actual:booking a 2026-01-05-09:00-+0000 + 8.0h,
                 2026-01-06-09:00-+0000 + 4.0h { overtime 2 }
}
supplement resource bob {
}
supplement task a {
  actual:start 2026-01-05-00:00-+0000
}
`);
	});

	it.each([
		['a comment', `# mine\n${FROZEN}`],
		['a leave', FROZEN.replace('}\n', '  leaves annual 2026-01-09\n}\n')],
		['a booking with other options', FROZEN.replace('overtime 2', 'sloppy 2')],
		['work of another scenario', FROZEN.replace('booking', 'actual:booking')],
		['a macro call', `${FROZEN}\${more}\n`],
	])('refuses a bookings file with %s', (_, text) => {
		const p = plan(HEAD, { 'plan-bookings.tji': text });
		expect(reason(p.apply(freeze()))).toBe('freeze-unreadable');
	});

	it('refuses a file that is read from elsewhere, is missing, or a header a macro writes', () => {
		const other = plan(
			HEAD,
			{ 'more.tji': 'include "plan-bookings.tji"\n' },
			`${BODY}include "more.tji"\n`,
		);
		expect(reason(other.apply(freeze()))).toBe('freeze-unreadable');
		const none = planOf({ 'plan.tjp': `${HEAD}\n${BODY}` });
		expect(reason(none.apply(freeze()))).toBe('unknown-target');
		const macro = plan(
			'macro track [trackingscenario plan]\nproject p "P" 2026-01-05 +2m {\n  ${track}\n}',
		);
		expect(reason(macro.apply(freeze()))).toBe('macro-in-body');
	});

	it('unfreeze empties the file and takes its two lines out; the date stays', () => {
		const head = 'project p "P" 2026-01-05 +2m {\n  now 2026-01-08\n}';
		const p = plan(head);
		apply(p, freeze());
		expect(apply(p, { type: 'unfreeze' })).toEqual({
			'plan.tjp': `${head}\n${BODY}`,
			'plan-bookings.tji': '',
		});
		expect(p.apply({ type: 'unfreeze' })).toEqual({ status: 'noop', reason: 'not-present' });
	});
});

describe('clearBookings', () => {
	const HEAD =
		'project p "P" 2026-01-05 +2m { timezone "UTC" now 2026-01-08 trackingscenario plan }';
	const clear = (
		of: { task?: string; resource?: string },
		start: string | null = null,
		end: string | null = null,
	): IntentOf<'clearBookings'> => ({
		type: 'clearBookings',
		of: { task: of.task ?? null, resource: of.resource ?? null },
		scenario: 'plan',
		start,
		end,
	});
	const frozen = (body = BODY, starts: IntentOf<'freeze'>['starts'] = []): Plan => {
		const p = plan(HEAD, {}, body);
		apply(p, freeze({ starts }));
		return p;
	};

	it('takes one day out of the frozen work, trims at a time of day, and splits', () => {
		const file = (p: Plan, i: EditIntent): string => apply(p, i)['plan-bookings.tji'] ?? '';
		expect(file(frozen(), clear({ resource: 'ann' }, '2026-01-05', '2026-01-06'))).toBe(
			FROZEN.replace('2026-01-05-09:00-+0000 + 8.0h,\n          ', ''),
		);
		expect(file(frozen(), clear({ resource: 'ann' }, '2026-01-06', '2026-01-07'))).toBe(
			FROZEN.replace(',\n          2026-01-06-09:00-+0000 + 4.0h', ''),
		);
		expect(file(frozen(), clear({ task: 'a' }, '2026-01-05-11:00', '2026-01-06-10:00'))).toBe(
			FROZEN.replace('+ 8.0h', '+ 2.0h').replace(
				'01-06-09:00-+0000 + 4.0h',
				'01-06-10:00-+0000 + 3.0h',
			),
		);
		expect(file(frozen(), clear({ task: 'a' }, '2026-01-05-11:00', '2026-01-05-12:00'))).toBe(
			FROZEN.replace('+ 8.0h,', '+ 2.0h,\n          2026-01-05-12:00-+0000 + 5.0h,'),
		);
	});

	it('clears a task everywhere, by hand too, with the start the freeze wrote; blocks stay', () => {
		const body = BODY.replace(
			'allocate ann }',
			'allocate ann booking bob 2026-01-07 { sloppy 2 } }',
		);
		const p = frozen(body, [{ task: 'a', start: utc('2026-01-05T00:00') }]);
		const now = apply(p, clear({ task: 'a' }));
		expect(now['plan-bookings.tji']).toBe(
			'supplement resource ann {\n}\nsupplement resource bob {\n}\n',
		);
		expect(now['plan.tjp']).toContain('task a "A" { effort 5d allocate ann }');
		expect(p.apply(clear({ task: 'a' }))).toEqual({ status: 'noop', reason: 'not-present' });
	});

	it('keeps the start while work is left, and dates written by hand as dates', () => {
		const body = BODY.replace(
			'allocate ann }',
			'allocate ann\n  booking bob 2026-01-05 - 2026-01-08 { sloppy 2 } # ours\n}',
		);
		const p = frozen(body, [{ task: 'a', start: utc('2026-01-05T00:00') }]);
		const now = apply(p, clear({ resource: 'bob' }, '2026-01-06', '2026-01-07'));
		expect(now['plan.tjp']).toContain(
			'booking bob 2026-01-05 - 2026-01-06, 2026-01-07 - 2026-01-08 { sloppy 2 } # ours',
		);
		const rest = apply(p, clear({ resource: 'bob' }));
		expect(rest['plan-bookings.tji']).toContain('supplement task a {');
		expect(rest['plan.tjp']).toContain('allocate ann\n  # ours\n}');
	});

	it('refuses work a macro writes, and names that are not there', () => {
		const p = frozen(
			BODY + 'macro who [ann]\nsupplement task a { booking ${who} 2026-01-07 { sloppy 2 } }\n',
		);
		expect(reason(p.apply(clear({ resource: 'ann' })))).toBe('text-only');
		expect(reason(p.apply(clear({ task: 'zz' })))).toBe('unknown-target');
		expect(reason(frozen().apply(clear({ task: 'a' }, '2026-13-01')))).toBe('invalid-value');
	});
});
