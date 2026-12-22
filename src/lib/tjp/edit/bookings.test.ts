// SPDX-License-Identifier: GPL-2.0-or-later
// addBooking and removeBooking (bookings.ts): the text written for each case, the text next to a
// booking there is, and every refusal. bookings.engine.test.ts checks the same cases on TaskJuggler.
import { describe, expect, it } from 'vitest';
import { createTimeZoneHost } from '../../../engine/timezone';
import { createWorkspace } from '../../workspace/workspace';
import { buildIndex } from '../index';
import { applyEdit, applyIntent, undoEdit } from './apply';
import './bookings';
import { bookingScenario } from './bookings-checks';
import { HEAD, REFUSED, record } from './bookings-testing';
import { setup, textsAfter } from './testing';
import type { EditResult } from './types';

const EFFORT = '  effort 5d\n  allocate ana\n';
const plan = (body: string): string => `${HEAD}task a "A" {\n${body}}\n`;

/** The task's lines after recording, below the effort and allocation. */
function recorded(body: string, start: string, end: string, more = {}): string {
	const s = setup(plan(EFFORT + body));
	const r = applyIntent(s.snap, s.index, record({ start, end, ...more }));
	if (r.status !== 'edit') return `${r.status} ${r.reason}`;
	const after = textsAfter(s.snap, r)['plan.tjp'] as string;
	expect(after.startsWith(plan(EFFORT).slice(0, -2))).toBe(true);
	return after.slice(plan(EFFORT).length - 2, -2);
}

describe('addBooking: a new line', () => {
	it.each([
		['a date', '2026-01-05', '2026-01-07', '2026-01-05 - 2026-01-07'],
		['a duration, written as the date it means', '2026-01-05', '+2d', '2026-01-05 - 2026-01-07'],
		['times', '2026-01-05-09:00', '2026-01-05-13:00', '2026-01-05-09:00 - 2026-01-05-13:00'],
		['a duration in hours', '2026-01-05-09:00', '+4h', '2026-01-05-09:00 - 2026-01-05-13:00'],
	])('%s', (_name, start, end, days) => {
		expect(recorded('', start, end)).toBe(`  booking ana ${days} { sloppy 2 }\n`);
	});

	it("is refused where the zone's data is missing: nothing could be compared", () => {
		const s = setup(plan(EFFORT).replace('"UTC"', '"Europe/Berlin"'));
		expect(applyIntent(s.snap, s.index, record({}))).toMatchObject({ reason: 'unsupported-form' });
	});

	// The header's dates are read in UTC: the project runs from 01:00 in Berlin, 19:00 in New York.
	it.each([
		['Europe/Berlin', '2026-01-05', '2026-01-05-01:00 - 2026-01-06'],
		['Europe/Berlin', '2026-01-04', null],
		['America/New_York', '2026-01-05', '2026-01-05 - 2026-01-06'],
		['America/New_York', '2026-01-04', null],
	])("in %s the project's first day is the one its header names: %s", (zone, start, days) => {
		const text = plan(EFFORT).replace('"UTC"', `"${zone}"`);
		const snap = createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': text } }).snapshot();
		const index = buildIndex(snap, undefined, { cache: null, zones: createTimeZoneHost() });
		const r = applyIntent(snap, index, record({ start, end: '+1d' }));
		if (days === null) expect(r).toMatchObject({ reason: 'booking-outside' });
		else expect(textsAfter(snap, r)['plan.tjp']).toContain(`booking ana ${days} { sloppy 2 }`);
	});

	it("goes after the person's bookings, else after the task's, else where `complete` goes", () => {
		const ana = '  booking ana 2026-01-05 { sloppy 2 }\n';
		const bob = '  booking bob 2026-01-05 { sloppy 2 }\n';
		const next = '  booking ana 2026-01-08 - 2026-01-09 { sloppy 2 }\n';
		expect(recorded(ana + bob, '2026-01-08', '2026-01-09')).toBe(ana + next + bob);
		expect(recorded(bob + '  note "n"\n', '2026-01-08', '2026-01-09')).toBe(
			bob + next + '  note "n"\n',
		);
	});

	it('is prefixed with another scenario, and plain in the top one', () => {
		const at = { start: '2026-01-05', end: '2026-01-06' };
		const line = 'booking ana 2026-01-05 - 2026-01-06 { sloppy 2 }\n';
		expect(recorded('', at.start, at.end, { scenario: 'plan' })).toBe(`  ${line}`);
		expect(recorded('', at.start, at.end, { scenario: 'actual' })).toBe(`  actual:${line}`);
		// Two scenarios do not share bookings: the same day in the other one is a line of its own.
		expect(recorded(`  ${line}`, at.start, at.end, { scenario: 'actual' })).toBe(
			`  ${line}  actual:${line}`,
		);
	});

	it('opens a body for a task without one, and keeps a one-line body on its line', () => {
		const s = setup(
			`${HEAD}task g "G" {\n  effort 1d\n  allocate ana\n}\ntask a "A" { duration 2d }\n`,
		);
		const r = applyIntent(s.snap, s.index, record({}));
		expect(textsAfter(s.snap, r)['plan.tjp']).toContain(
			'task a "A" { duration 2d booking ana 2026-01-05 - 2026-01-07 { sloppy 2 } }',
		);
	});

	it('selects the days', () => {
		const s = setup(plan(EFFORT));
		const r = applyIntent(s.snap, s.index, record({}));
		if (r.status !== 'edit' || !r.edit.select) throw new Error('no edit');
		const { from, to } = r.edit.select;
		expect(textsAfter(s.snap, r)['plan.tjp']?.slice(from, to)).toBe('2026-01-05 - 2026-01-07');
	});
});

describe('addBooking: next to a booking there is', () => {
	const line = (days: string, tail = ' { sloppy 2 }'): string => `  booking ana ${days}${tail}\n`;

	it.each([
		['after it', '2026-01-05 - 2026-01-07', '2026-01-07', '2026-01-08', '2026-01-05 - 2026-01-08'],
		['after a duration', '2026-01-05 +2d', '2026-01-07', '2026-01-08', '2026-01-05 - 2026-01-08'],
		['after a single day', '2026-01-05', '2026-01-06', '+1d', '2026-01-05 - 2026-01-07'],
		['before it', '2026-01-07 - 2026-01-09', '2026-01-06', '2026-01-07', '2026-01-06 - 2026-01-09'],
		['before a duration', '2026-01-07 +2d', '2026-01-06', '2026-01-07', '2026-01-06 - 2026-01-09'],
		['before a single day', '2026-01-07', '2026-01-06', '2026-01-07', '2026-01-06 - 2026-01-08'],
		[
			'in a list',
			'2026-01-05 +1d, 2026-01-08 # x\n    , 2026-01-12 - 2026-01-13',
			'2026-01-09',
			'2026-01-10',
			'2026-01-05 +1d, 2026-01-08 - 2026-01-10 # x\n    , 2026-01-12 - 2026-01-13',
		],
		[
			'between two: the earlier one',
			'2026-01-05 - 2026-01-06, 2026-01-07 - 2026-01-08',
			'2026-01-06',
			'2026-01-07',
			'2026-01-05 - 2026-01-07, 2026-01-07 - 2026-01-08',
		],
	])('%s', (_name, there, start, end, days) => {
		expect(recorded(line(there), start, end)).toBe(line(days));
	});

	it.each([
		['another person', '  booking bob 2026-01-05 { sloppy 2 }\n'],
		['another scenario', '  actual:booking ana 2026-01-05 { sloppy 2 }\n'],
		['hours off booked', '  booking ana 2026-01-05 { sloppy 2 overtime 1 }\n'],
		['strict hours', '  booking ana 2026-01-05-09:00 - 2026-01-06-00:00 { sloppy 1 }\n'],
	])('does not extend a booking of %s', (_name, there) => {
		const got = recorded(there, '2026-01-06', '2026-01-07');
		expect(got).toBe(there + line('2026-01-06 - 2026-01-07'));
	});

	it('gives the days a line of their own when moving a date would take a comment with it', () => {
		const there = '  booking ana 2026-01-07 /* half */ +2d { sloppy 2 }\n';
		const got = recorded(there, '2026-01-06', '2026-01-07');
		expect(got).toBe(there + line('2026-01-06 - 2026-01-07'));
	});

	it('leaves days alone that are recorded on the task already', () => {
		const there = line('2026-01-05 - 2026-01-09');
		expect(recorded(there, '2026-01-05', '2026-01-09')).toBe('noop already-set');
		expect(recorded(there, '2026-01-06', '+1d')).toBe('noop already-set');
	});
});

describe('addBooking: refusals', () => {
	it.each(REFUSED.map((c) => [c.name, c] as const))('%s', (_name, c) => {
		const s = setup(c.files);
		const r = applyIntent(s.snap, s.index, record(c.intent ?? {}));
		expect(r).toMatchObject({ status: 'refused', reason: c.reason });
	});

	const why = (text: string, more = {}): EditResult => {
		const s = setup(text);
		return applyIntent(s.snap, s.index, record(more));
	};

	it('what a macro may write where it could clash', () => {
		const other = (b: string): string =>
			`${plan(EFFORT)}task b "B" {\n  effort 1d\n  allocate bob\n  ${b}\n}\n`;
		expect(why(other('booking ana ${days}'))).toMatchObject({ reason: 'text-only' });
		expect(why(other('booking ${who} 2026-01-06'))).toMatchObject({ reason: 'booking-overlap' });
		// Neither of these can.
		expect(why(other('booking bob ${days}')).status).toBe('edit');
		expect(why(other('booking ${who} 2026-01-08')).status).toBe('edit');
		const macro = `macro done [ booking ana 2026-01-06 ]\nmacro n [ note "x" ]\n`;
		expect(why(macro + other('${done}'))).toMatchObject({ reason: 'macro-in-body' });
		expect(why(macro + other('${n}')).status).toBe('edit');
		expect(why(plan(EFFORT + '  ${nobody}\n'))).toMatchObject({ reason: 'macro-in-body' });
	});

	it('allows what only a scenario that does not take the record refuses, and a group with a start', () => {
		const body = `${EFFORT}  late:end 2026-02-20\n`;
		expect(why(plan(body), { scenario: 'actual' }).status).toBe('edit');
		const tracked = HEAD.replace('  now', '  trackingscenario plan\n  now');
		const text = `${tracked}task a "A" {\n${EFFORT}}\n`;
		// `actual` has a scenario below it, so TaskJuggler lets it have bookings of its own.
		expect(why(text, { scenario: 'actual' }).status).toBe('edit');
		expect(why(text, { scenario: 'late' })).toMatchObject({ reason: 'inherits-bookings' });
		const group = `${HEAD}task g "G" {\n  start 2026-01-12\n  task a "A" {\n${EFFORT}}\n}\n`;
		expect(why(group, { task: 'g.a' }).status).toBe('edit');
	});

	it('a purge of the bookings, a task that is not there, text that is no date', () => {
		expect(why(plan(EFFORT + '  purge booking\n'))).toMatchObject({ reason: 'unsupported-form' });
		expect(why(plan(EFFORT + '  purge flags\n')).status).toBe('edit');
		expect(why(plan(EFFORT), { task: 'x' })).toMatchObject({ reason: 'unknown-target' });
		expect(why(plan(EFFORT), { resource: 'x' })).toMatchObject({ reason: 'unknown-target' });
		expect(why(plan(EFFORT), { scenario: 'x' })).toMatchObject({ reason: 'unknown-target' });
		for (const end of ['soon', '', '2026-01-07 { overtime 2 }', '2026-01-07, 2026-01-08'])
			expect(why(plan(EFFORT), { end })).toMatchObject({ reason: 'invalid-value' });
	});

	it('a task in a file the plan reads twice', () => {
		const s = setup({
			'plan.tjp': `${HEAD}task g "G"\ntask h "H"\ninclude "t.tji" { taskprefix g }\ninclude "t.tji" { taskprefix h }\n`,
			't.tji': `task a "A" {\n${EFFORT}}\n`,
		});
		expect(applyIntent(s.snap, s.index, record({ task: 'g.a' }))).toMatchObject({
			reason: 'shared-declaration',
		});
	});
});

describe('removeBooking', () => {
	const two =
		'  booking ana 2026-01-05 { sloppy 2 }\n  booking ana 2026-01-07, 2026-01-09 +1d { sloppy 2 } # c\n';

	it('takes the line, or one interval with its comma, and Undo gives the text back', () => {
		const s = setup(plan(EFFORT + two));
		const [first, second] = s.index.bookings;
		const cases = [
			[first?.statement, two.split('\n')[1] + '\n'],
			[first?.intervals?.[0]?.at, two.split('\n')[1] + '\n'],
			[second?.intervals?.[0]?.at, two.replace('2026-01-07, ', '')],
			[second?.intervals?.[1]?.at, two.replace(', 2026-01-09 +1d', '')],
		] as const;
		for (const [booking, left] of cases) {
			const w = setup(plan(EFFORT + two));
			if (!booking) throw new Error('no booking');
			const r = applyIntent(w.snap, w.index, {
				type: 'removeBooking',
				task: 'a',
				booking,
				basedOn: w.index.version,
			});
			if (r.status !== 'edit') throw new Error(r.reason);
			expect(textsAfter(w.snap, r)['plan.tjp']).toBe(plan(EFFORT + left));
			const applied = applyEdit(w.workspace, r.edit);
			const undo = applied === 'stale' ? null : undoEdit(applied, w.workspace.snapshot());
			if (!undo) throw new Error('no undo');
			applyEdit(w.workspace, undo);
			expect(w.workspace.snapshot().files.get('plan.tjp')?.text.toString()).toBe(
				plan(EFFORT + two),
			);
		}
	});

	it("takes one written in the person's body, and refuses what is not the task's", () => {
		const text = `${plan(EFFORT)}supplement resource ana {\n  booking a 2026-01-05 { sloppy 2 }\n}\ntask b "B"\n`;
		const s = setup(text);
		const booking = s.index.bookings[0]?.statement;
		if (!booking) throw new Error('no booking');
		const go = (task: string, basedOn = s.index.version): EditResult =>
			applyIntent(s.snap, s.index, { type: 'removeBooking', task, booking, basedOn });
		expect(textsAfter(s.snap, go('a'))['plan.tjp']).not.toContain('booking');
		expect(go('b')).toMatchObject({ reason: 'unknown-target' });
		expect(go('a', s.index.version - 1)).toMatchObject({ reason: 'target-changed' });
		// A range carried here from an older version, of a booking that has changed since.
		const moved = { ...booking, to: booking.to - 2 };
		expect(
			applyIntent(s.snap, s.index, {
				type: 'removeBooking',
				task: 'a',
				booking: moved,
				basedOn: s.index.version,
			}),
		).toMatchObject({ reason: 'target-changed' });
	});

	it('leaves lines alone whose block comments would join and hide the rest', () => {
		const s = setup(
			plan(`${EFFORT}  booking ana /* w */ 2026-01-05 ,\n    2026-01-07 { sloppy 2 } /* c */\n`),
		);
		const booking = s.index.bookings[0]?.intervals?.[1]?.at;
		if (!booking) throw new Error('no booking');
		const basedOn = s.index.version;
		const intent = { type: 'removeBooking', task: 'a', booking, basedOn } as const;
		expect(applyIntent(s.snap, s.index, intent)).toMatchObject({ reason: 'unsupported-form' });
	});

	it('refuses one written with a macro', () => {
		const s = setup(plan(EFFORT + '  booking ana ${days} { sloppy 2 }\n'));
		const booking = s.index.bookings[0]?.statement;
		if (!booking) throw new Error('no booking');
		expect(
			applyIntent(s.snap, s.index, {
				type: 'removeBooking',
				task: 'a',
				booking,
				basedOn: s.index.version,
			}),
		).toMatchObject({ reason: 'text-only', textOnly: 'macro-call' });
	});
});

describe('the scenario recorded work belongs to', () => {
	const of = (line: string): string | null => {
		const s = setup(
			`project p "P" 2026-01-05 +1m {\n  scenario plan "P" { scenario actual "A" }\n  ${line}\n}\n`,
		);
		return bookingScenario(s.snap, s.index);
	};
	it('is the tracking scenario, null for the top one or none', () => {
		expect(of('trackingscenario actual')).toBe('actual');
		expect(of('trackingscenario plan')).toBeNull();
		expect(of('')).toBeNull();
		expect(of('trackingscenario ${t}')).toBeNull();
	});
});
