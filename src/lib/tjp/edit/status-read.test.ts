// SPDX-License-Identifier: GPL-2.0-or-later
// The status notes of a task read from the text, and the date for a new one (status-read.ts).
import { describe, expect, it } from 'vitest';
import { createTimeZoneHost } from '../../../engine/timezone';
import { alertLevels, alertNames, noteDate, statusNotes, type NoteFrame } from './status-read';
import { setup } from './testing';

const HEAD =
	'project x "X" 2026-12-01 +4m {\n  timezone "UTC"\n}\nmacro m [ red ]\nresource bob "Bob"\n';
const read = (body: string) => {
	const s = setup(HEAD + body);
	return statusNotes(s.snap, s.index, 'a');
};

describe('statusNotes', () => {
	it('gives every part of a note, by date, from the declaration and its supplements', () => {
		const body = `task a "A" {
  journalentry 2026-12-05-09:00 "Second" {
    author bob # who
    alert red
    alert yellow
    flags f, g
    summary "S"
    details -8<-
      <nowiki>One
        two</nowiki>
    ->8-
  }
  journalentry 2026-12-01 'First'
  task k "K" { journalentry 2026-12-02 "of k" }
}
supplement task a { journalentry %{2026-12-05 + 1d} "Third" { details "see [[x]]" } }
`;
		const [first, second, third, more] = read(body);
		expect(more).toBeUndefined();
		const none = {
			alert: null,
			author: null,
			details: null,
			markup: false,
			summary: null,
			flags: [],
			locked: null,
		};
		expect(first).toMatchObject({ ...none, date: '2026-12-01', headline: 'First' });
		expect(second).toMatchObject({
			date: '2026-12-05-09:00',
			epoch: Date.UTC(2026, 11, 5, 9) / 1000,
			headline: 'Second',
			alert: 'yellow',
			author: 'bob',
			details: 'One\n  two',
			markup: false,
			summary: 'S',
			flags: ['f', 'g'],
			locked: null,
		});
		expect(third).toMatchObject({
			...none,
			epoch: Date.UTC(2026, 11, 6) / 1000,
			details: 'see [[x]]',
			markup: true,
		});
		const at = second?.at;
		expect((HEAD + body).slice(at?.from, at?.to)).toMatch(/^journalentry 2026-12-05[^]*->8-\s*\}$/);
	});

	it('says why the app cannot change one, with what can be read', () => {
		expect(read('task a "A" { journalentry 2026-12-05 "x" { alert ${m} } }\n')).toMatchObject([
			{ locked: 'macro', headline: 'x', date: '2026-12-05', alert: '${m}', epoch: null },
		]);
		for (const odd of ['alert red green', 'depends b'])
			expect(read(`task a "A" { journalentry 2026-12-05 "x" { ${odd} } }\n`)).toMatchObject([
				{ locked: 'form', headline: 'x' },
			]);
		const s = setup({
			'plan.tjp': `${HEAD}task p "P"\ntask q "Q"\ninclude "a.tji" { taskprefix p }\ninclude "a.tji" { taskprefix q }\n`,
			'a.tji': 'task a "A" { journalentry 2026-12-05 "x" }\n',
		});
		expect(statusNotes(s.snap, s.index, 'p.a')).toMatchObject([{ locked: 'shared' }]);
	});

	it('gives the full id of an author read with a resourceprefix', () => {
		const s = setup({
			'plan.tjp': `${HEAD}resource t "T" { resource t.x "X" }\ninclude "a.tji" { resourceprefix t }\n`,
			'a.tji': 'task a "A" { journalentry 2026-12-05 "x" { author x } }\n',
		});
		expect(statusNotes(s.snap, s.index, 'a')).toMatchObject([{ author: 't.x' }]);
	});

	it('is empty for a task without notes, or no task', () => {
		expect(read('task b "B"\n')).toEqual([]);
		expect(read('task a "A"\n')).toEqual([]);
	});
});

it("alertLevels gives the plan's own, TaskJuggler's, or null when a macro may write them", () => {
	const levels = (text: string) => {
		const s = setup(text);
		return alertLevels(s.snap, s.index);
	};
	expect(levels(HEAD)).toEqual(['green', 'yellow', 'red']);
	const own = 'alertlevels ok "Fine" "#0F0", bad "Bad" "#F00"';
	expect(levels(HEAD.replace('"UTC"', `"UTC"\n  ${own}`))).toEqual(['ok', 'bad']);
	expect(levels(`macro l [ ${own} ]\n${HEAD.replace('"UTC"', '"UTC"\n  ${l}')}`)).toBeNull();
	const odd = `alertlevels ok "Fine" "#0F0" /* or "Good" */, bad "Bad" "#F00"`;
	expect(levels(HEAD.replace('"UTC"', `"UTC"\n  ${odd}`))).toBeNull();
});

it("alertNames gives the names of the plan's own levels, else null", () => {
	const names = (text: string) => {
		const s = setup(text);
		const map = alertNames(s.snap, s.index);
		return map && [...map];
	};
	expect(names(HEAD)).toBeNull();
	const own = 'alertlevels ok "All fine" "#0F0", bad "Bad" "#F00"';
	expect(names(HEAD.replace('"UTC"', `"UTC"\n  ${own}`))).toEqual([
		['ok', 'All fine'],
		['bad', 'Bad'],
	]);
	const quoted = `alertlevels ok "Not 'bad' at all"'#0F0', bad "Say \\"no\\" now" "#F00"`;
	expect(names(HEAD.replace('"UTC"', `"UTC"\n  ${quoted}`))).toEqual([
		['ok', "Not 'bad' at all"],
		['bad', 'Say "no" now'],
	]);
});

describe('noteDate', () => {
	const at = (iso: string): number => Date.parse(iso) / 1000;
	const FRAME: NoteFrame = {
		start: '2026-12-01T00:00:00Z',
		end: '2026-12-31T00:00:00Z',
		timezone: null,
		timingResolutionMin: 60,
	};
	const ZONES = createTimeZoneHost();
	const date = (now: string, notes: readonly string[] = [], frame: Partial<NoteFrame> = {}) =>
		noteDate(
			{ ...FRAME, ...frame },
			notes.map((n) => ({ epoch: n === '' ? null : at(n) })),
			at(now),
			ZONES,
		);

	it('is now, on the resolution and in the time zone of the plan', () => {
		expect(date('2026-12-24T14:47:31Z')).toEqual({
			date: '2026-12-24-14:00',
			epoch: at('2026-12-24T14:00:00Z'),
			tied: false,
		});
		const york = { timezone: 'America/New_York', timingResolutionMin: 15 };
		expect(date('2026-12-24T14:47:31Z', [], york)?.date).toBe('2026-12-24-09:45');
		// The hour the clock goes back is there twice: only the offset says which.
		const back = { start: '2026-10-01T00:00:00Z', timezone: 'America/New_York' };
		expect(date('2026-11-01T06:10:00Z', [], back)?.date).toBe('2026-11-01-01:00--0500');
	});

	it("is inside the plan's dates, which are the engine's", () => {
		expect(date('2026-11-01T00:00:00Z')?.date).toBe('2026-12-01');
		expect(date('2027-05-01T00:00:00Z')).toMatchObject({ date: '2026-12-31', tied: false });
		// TaskJuggler reads the project's dates in UTC: a plan of Berlin starts at 01:00.
		const berlin = { timezone: 'Europe/Berlin' };
		expect(date('2026-11-01T00:00:00Z', [], berlin)?.date).toBe('2026-12-01-01:00');
		expect(date('2027-05-01T00:00:00Z', [], berlin)?.date).toBe('2026-12-31-01:00');
	});

	it("is one step after the task's newest note when that is not earlier", () => {
		const now = '2026-12-24T14:47:31Z';
		expect(date(now, ['2026-12-24T13:00:00Z'])?.date).toBe('2026-12-24-14:00');
		expect(date(now, ['2026-12-24T14:00:00Z'])?.date).toBe('2026-12-24-15:00');
		const two = ['2026-12-28T00:00:00Z', '', '2026-12-02T00:00:00Z'];
		expect(date(now, two)?.date).toBe('2026-12-28-01:00');
	});

	it('shares the date of a note at the very end, and says so', () => {
		const end = { date: '2026-12-31', epoch: at(FRAME.end), tied: true };
		expect(date('2027-05-01T00:00:00Z', ['2026-12-31T00:00:00Z'])).toEqual(end);
		expect(date('2026-12-24T14:47:31Z', ['2026-12-31T00:00:00Z'])).toEqual(end);
		expect(date('2027-05-01T00:00:00Z', ['2026-12-30T23:00:00Z'])?.tied).toBe(false);
	});

	it('is null without the data of the zone', () => {
		const berlin = { ...FRAME, timezone: 'Europe/Berlin' };
		expect(noteDate(berlin, [], at('2026-12-24T00:00:00Z'))).toBeNull();
	});
});
