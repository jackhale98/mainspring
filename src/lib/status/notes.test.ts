// SPDX-License-Identifier: GPL-2.0-or-later
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { JournalResult } from '../../engine/protocol';
import { currentStatus, levelLine, levelSource, newestEntry, noteText, noteWhen } from './notes';
import { entry, journal } from './testing';

const group = journal({ a: 'red', 'a.b': 'red', 'a.b.c': 'red', 'a.d': 'yellow' }, [
	entry('a.b.c', 100, 'red', 'Server down'),
	entry('a.d', 200, 'yellow', 'Slow'),
]);

describe('levelSource', () => {
	it('finds the subtask a group level comes from, however deep', () => {
		expect(levelSource(group, 'a')).toMatchObject({ task: 'a.b.c' });
		expect(levelSource(group, 'a.d')).toMatchObject({ task: 'a.d' });
	});

	it("takes a group's own note when it is as new as its subtasks' and says the level", () => {
		const own = journal({ a: 'red', 'a.b': 'red' }, [
			entry('a', 100, 'red', 'Our own'),
			entry('a.b', 100, 'red', 'Theirs'),
		]);
		expect(levelSource(own, 'a')).toMatchObject({ task: 'a' });
		const older = journal({ a: 'red', 'a.b': 'red' }, [
			entry('a', 50, 'red', 'Our own'),
			entry('a.b', 100, 'red', 'Theirs'),
		]);
		expect(levelSource(older, 'a')).toMatchObject({ task: 'a.b' });
	});

	it('is null at the lowest level, also for a task named like a member of every object', () => {
		expect(levelSource(group, 'z')).toBeNull();
		expect(levelSource(group, 'constructor')).toBeNull();
		expect(levelSource(journal({ constructor: 'red' }, []), 'constructor')).toBeNull();
	});
});

it('newestEntry takes the latest date, and of one date the worst level', () => {
	const j = journal({}, [
		entry('a', 200, 'red', 'Bad'),
		entry('a', 200, 'green', 'Fine'),
		entry('a', 100, 'red', 'Old'),
	]);
	expect(newestEntry(j, 'a')?.headline).toBe('Bad');
});

it('newestEntry counts no note without a headline, which also hides the older ones', () => {
	const j = journal({}, [entry('a', 100, 'red', 'Old'), entry('a', 200, 'red', '')]);
	expect(newestEntry(j, 'a')).toBeNull();
	const two = journal({}, [entry('a', 200, 'yellow', 'Counted'), entry('a', 200, 'red', '')]);
	expect(newestEntry(two, 'a')?.headline).toBe('Counted');
});

describe("the engine's own journal (golden plan 29-status-notes)", () => {
	const file = new URL('../../../engine/golden/expected/syn-29-status-notes.json', import.meta.url);
	const golden = JSON.parse(readFileSync(file, 'utf8')) as { result: { journal: JournalResult } };
	const real = golden.result.journal;

	it('has, for every task above the lowest level, a note that says that level', () => {
		expect(Object.keys(real.alerts).length).toBeGreaterThan(5);
		for (const [task, level] of Object.entries(real.alerts))
			expect(levelSource(real, task)?.entry.alert, task).toBe(level);
		expect(levelSource(real, 'field')?.task).toBe('field.depot');
		expect(levelSource(real, 'core')?.task).toBe('core');
		expect(levelSource(real, 'field.site')?.entry.headline).toBe('Road is closed');
	});

	it('takes a task the engine gives no level as the lowest, whatever its note says', () => {
		const at = (task: string, alert: string, headline: string) =>
			currentStatus({
				task,
				journal: real,
				fresh: true,
				newest: { alert, headline },
				lowest: 'fine',
			});
		expect(at('ship.pack', 'stop', '')).toMatchObject({ level: 'fine', from: null });
	});
});

describe('currentStatus', () => {
	const at = (task: string, o: Partial<Parameters<typeof currentStatus>[0]> = {}) =>
		currentStatus({ task, journal: group, fresh: true, newest: null, lowest: 'green', ...o });

	it('is null without a note and without a level', () => {
		expect(at('z')).toBeNull();
		expect(at('z', { journal: undefined })).toBeNull();
	});

	it('says whose a group level is', () => {
		expect(at('a')).toEqual({ level: 'red', from: 'a.b.c', headline: 'Server down' });
	});

	it("says the text's newest note until the result is of that text", () => {
		const newest = { alert: 'green', headline: 'Sorted' };
		expect(at('a.d', { fresh: false, newest })).toEqual({
			level: 'green',
			from: null,
			headline: 'Sorted',
		});
		expect(at('a.d', { newest })).toMatchObject({ level: 'yellow', headline: 'Slow' });
	});

	it('takes a note without a level, or one at the lowest, as the lowest', () => {
		const newest = { alert: null, headline: 'A remark' };
		expect(at('z', { newest })).toEqual({ level: 'green', from: null, headline: 'A remark' });
	});
});

it('levelLine leaves out words that only repeat the level', () => {
	expect(levelLine('At risk', 'Waiting')).toBe('At risk · Waiting');
	expect(levelLine('At risk', 'At risk')).toBe('At risk');
	expect(levelLine('At risk', null)).toBe('At risk');
});

it('noteText puts a note back into one field, without a headline that is only the level', () => {
	expect(noteText({ headline: 'Late', details: null }, 'At risk')).toBe('Late');
	expect(noteText({ headline: 'Late', details: 'a\nb' }, 'At risk')).toBe('Late\na\nb');
	expect(noteText({ headline: 'At risk', details: null }, 'At risk')).toBe('');
});

describe('noteWhen', () => {
	const now = Date.UTC(2026, 11, 24) / 1000;
	const when = (written: string, iso: string, zone = 'UTC') =>
		noteWhen(Date.parse(iso) / 1000, written, zone, now, 'en-US');

	it('shows the time when the note has one, and the year when it is another', () => {
		expect(when('2026-03-16-09:30', '2026-03-16T09:30Z')).toMatch(/Mar 16.*09:30/);
		expect(when('2026-03-16', '2026-03-16T00:00Z')).toBe('Mar 16');
		expect(when('2026-03-16-00:00', '2026-03-16T00:00Z')).toBe('Mar 16');
		expect(when('2025-03-16', '2025-03-16T00:00Z')).toBe('Mar 16, 2025');
	});

	it('keeps the written text when it names no time, and reads an unknown zone as UTC', () => {
		expect(noteWhen(null, '${now}', 'UTC', now)).toBe('${now}');
		expect(when('2026-03-16', '2026-03-16T00:00Z', 'Nowhere/No')).toBe('Mar 16');
	});
});
