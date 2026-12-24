// SPDX-License-Identifier: GPL-2.0-or-later
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { JournalResult } from '../../engine/protocol';
import { currentStatus, levelLine, levelSource, noteText, noteWhen } from './notes';
import { createTimeZoneHost } from '../../engine/timezone';
import { statusNotes } from '../tjp/edit/status-read';
import { setup } from '../tjp/edit/testing';
import { buildIndex } from '../tjp/index';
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

it('takes the latest date, and of one date the worst level', () => {
	const j = journal({ a: 'red' }, [
		entry('a', 200, 'red', 'Bad'),
		entry('a', 200, 'green', 'Fine'),
		entry('a', 100, 'red', 'Old'),
	]);
	expect(levelSource(j, 'a')?.entry.headline).toBe('Bad');
});

it('counts no note without a headline, which also hides the older ones', () => {
	const j = journal({ a: 'red' }, [entry('a', 100, 'red', 'Old'), entry('a', 200, 'red', '')]);
	expect(levelSource(j, 'a')).toBeNull();
	const two = journal({ a: 'yellow' }, [
		entry('a', 200, 'yellow', 'Counted'),
		entry('a', 200, 'red', ''),
	]);
	expect(levelSource(two, 'a')?.entry.headline).toBe('Counted');
});

it('works out the sources once for a journal, however many tasks ask', () => {
	const n = 2_000;
	const ids = Array.from({ length: n }, (_, i) => `p.k${i % 20}.t${i}`);
	const groups = ['p', ...Array.from({ length: 20 }, (_, i) => `p.k${i}`)];
	const j = journal(
		Object.fromEntries([...groups, ...ids].map((id) => [id, 'red'])),
		ids.map((id, i) => entry(id, i, 'red', id)),
	);
	let reads = 0;
	const entries = j.entries;
	const counted = Object.defineProperty({ ...j }, 'entries', {
		get: () => (reads++, entries),
	});
	expect(levelSource(counted, 'p')).toMatchObject({ task: ids.at(-1) });
	expect(levelSource(counted, 'p.k3')).toMatchObject({ task: ids.at(-17) });
	for (const id of ids) expect(levelSource(counted, id)?.task).toBe(id);
	expect(reads).toBe(1);
});

describe("the engine's own journal (golden plan 29-status-notes)", () => {
	const file = new URL('../../../engine/golden/expected/syn-29-status-notes.json', import.meta.url);
	const golden = JSON.parse(readFileSync(file, 'utf8')) as {
		result: { journal: JournalResult; project: { start: string } };
	};
	const real = golden.result.journal;
	const plan = new URL('../../../engine/golden/plans/synthetic/29-status-notes/', import.meta.url);
	const { snap } = setup(readFileSync(new URL('plan.tjp', plan), 'utf8'));
	const index = buildIndex(snap, undefined, { cache: null, zones: createTimeZoneHost() });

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
				start: undefined,
				fresh: true,
				newest: { epoch: null, alert, headline },
				lowest: 'fine',
			});
		expect(at('ship.pack', 'stop', '')).toMatchObject({ level: 'fine', from: null });
	});

	it('says the same of an older text with the same notes', () => {
		const { start } = golden.result.project;
		const lowest = real.levels[0]!.id;
		let seen = 0;
		for (const id of index.tasks.keys()) {
			const newest = statusNotes(snap, index, id).at(-1) ?? null;
			const o = { task: id, journal: real, start, newest, lowest };
			const fresh = currentStatus({ ...o, fresh: true });
			// The engine leaves a note without a headline out, which the text alone cannot know.
			if (newest?.headline === '') continue;
			expect(currentStatus({ ...o, fresh: false }), id).toEqual(fresh);
			if (newest) seen++;
		}
		expect(seen).toBeGreaterThan(3);
	});
});

describe('currentStatus', () => {
	/** The journal counts minutes from the project's start, the text's notes are instants. */
	const START = '2026-01-04T23:00:00Z';
	const at0 = (minutes: number) => Date.parse(START) / 1000 + minutes * 60;
	const at = (task: string, o: Partial<Parameters<typeof currentStatus>[0]> = {}) =>
		currentStatus({
			task,
			journal: group,
			start: START,
			fresh: true,
			newest: null,
			lowest: 'green',
			...o,
		});

	it('is null without a note and without a level', () => {
		expect(at('z')).toBeNull();
		expect(at('z', { journal: undefined })).toBeNull();
	});

	it('says whose a group level is', () => {
		expect(at('a')).toEqual({ level: 'red', from: 'a.b.c', headline: 'Server down' });
	});

	it("says the text's newest note until the result is of that text", () => {
		const newest = { epoch: at0(300), alert: 'green', headline: 'Sorted' };
		expect(at('a.d', { fresh: false, newest })).toEqual({
			level: 'green',
			from: null,
			headline: 'Sorted',
		});
		expect(at('a.d', { newest })).toMatchObject({ level: 'yellow', headline: 'Slow' });
	});

	it('keeps the level from below while a run is on, or the plan has an error', () => {
		const j = journal({ g: 'red', 'g.a': 'red' }, [
			entry('g', 100, 'green', 'All fine'),
			entry('g.a', 200, 'red', 'Stuck'),
		]);
		const of = (newest: { epoch: number | null; alert: string | null; headline: string } | null) =>
			at('g', { journal: j, fresh: false, newest });
		const below = { level: 'red', from: 'g.a', headline: 'Stuck' };
		expect(of({ epoch: at0(100), alert: 'green', headline: 'All fine' })).toEqual(below);
		expect(of({ epoch: at0(100), alert: null, headline: 'All fine' })).toEqual(below);
		expect(of({ epoch: null, alert: 'green', headline: 'All fine' })).toEqual(below);
		expect(of(null)).toEqual(below);
		// A note that the result does not have yet counts at once.
		for (const newest of [
			{ epoch: at0(300), alert: 'green', headline: 'All fine' },
			{ epoch: at0(100), alert: 'yellow', headline: 'All fine' },
			{ epoch: at0(100), alert: 'green', headline: 'Changed' },
		])
			expect(of(newest)).toEqual({ level: newest.alert, from: null, headline: newest.headline });
	});

	it('goes back to the older note, or to none, when the newest is removed', () => {
		const j = journal({ a: 'red' }, [
			entry('a', 100, 'yellow', 'Slow'),
			entry('a', 200, 'red', 'Stuck'),
		]);
		const older = { epoch: at0(100), alert: 'yellow', headline: 'Slow' };
		expect(at('a', { journal: j, fresh: false, newest: older })).toMatchObject({ level: 'yellow' });
		expect(at('a', { journal: j, fresh: false, newest: null })).toBeNull();
	});

	it('takes a note without a level, or one at the lowest, as the lowest', () => {
		const newest = { epoch: at0(300), alert: null, headline: 'A remark' };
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
