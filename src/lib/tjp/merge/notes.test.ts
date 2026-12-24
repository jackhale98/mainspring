// SPDX-License-Identifier: GPL-2.0-or-later
// Two devices that change the status notes of one task (notes.ts; ADR-0029). Every case is merged both
// ways round: which side is ours must not change a clean result.
import { describe, expect, it } from 'vitest';
import { applyIntent } from '../edit/apply';
import '../edit/status-notes';
import { statusNotes } from '../edit/status-read';
import { setup, textsAfter, type Setup } from '../edit/testing';
import type { EditIntent, StatusNote } from '../edit/types';
import { syntaxIssues } from '../tree';
import { merge1 } from './testing';

const HEAD = 'project x "X" 2026-12-01 +4m {\n  timezone "UTC"\n}\nresource bob "Bob"\n';
const OLD = '  journalentry 2026-12-10 "old"\n';
const MID = '  journalentry 2026-12-12 "mid" {\n    author bob\n    alert red\n  }\n';
const KID = '  task k "K" {\n    duration 1d\n  }\n';
type Change = (text: string) => string;

const note = (date: string, headline: string, more: Partial<StatusNote> = {}): StatusNote => ({
	date,
	headline,
	alert: null,
	author: null,
	details: null,
	...more,
});
const EARLY = note('2026-12-20-09:00', 'early');
const LATE = note('2026-12-21-09:00', 'late', { author: 'bob', alert: 'red', details: 'a\nb' });

const run = (text: string, f: (s: Setup) => EditIntent): string => {
	const s = setup(text);
	return textsAfter(s.snap, applyIntent(s.snap, s.index, f(s)))['plan.tjp'] ?? '';
};
const at = (s: Setup, headline: string) => {
	const n = statusNotes(s.snap, s.index, 'a').find((x) => x.headline === headline);
	if (!n) throw new Error(`no note ${headline}`);
	return { task: 'a', at: n.at, basedOn: s.index.version };
};
const add =
	(n: StatusNote): Change =>
	(t) =>
		run(t, () => ({ type: 'addStatusNote', task: 'a', note: n }));
const del =
	(headline: string): Change =>
	(t) =>
		run(t, (s) => ({ type: 'removeStatusNote', ...at(s, headline) }));
const set =
	(headline: string, n: StatusNote): Change =>
	(t) =>
		run(t, (s) => ({ type: 'setStatusNote', ...at(s, headline), note: n }));

function merged(base: string, x: Change, y: Change) {
	const text = HEAD + base;
	const m = merge1(text, x(text), y(text));
	return { conflicts: m.conflicts, text: m.files.get('plan.tjp') ?? '' };
}

/** The headlines after a clean merge, in the order of the text, the same both ways round. */
function clean(base: string, x: Change, y: Change): string[] {
	const [one, two] = [merged(base, x, y), merged(base, y, x)];
	expect(one.conflicts).toEqual([]);
	expect(two.conflicts).toEqual([]);
	expect(two.text).toBe(one.text);
	const s = setup(one.text);
	expect(syntaxIssues(s.file().tree, s.file().text)).toEqual([]);
	const notes = [...statusNotes(s.snap, s.index, 'a')].sort((a, b) => a.at.from - b.at.from);
	expect(notes.every((n) => n.locked === null)).toBe(true);
	return notes.map((n) => n.headline);
}

const conflicts = (base: string, x: Change, y: Change) =>
	[merged(base, x, y), merged(base, y, x)].map((m) => m.conflicts.map((c) => c.subject.kind));

describe('two notes added to one task', () => {
	const BASES: ReadonlyArray<readonly [string, string, readonly string[]]> = [
		['no body', 'task a "A"\ntask b "B"\n', []],
		['a comment behind the header', 'task a "A" # c\n', []],
		['an attribute', 'task a "A" {\n  duration 5d\n}\n', []],
		['a one-line body', 'task a "A" { duration 5d }\ntask b "B"\n', []],
		['a note', `task a "A" {\n  duration 5d\n${OLD}}\n`, ['old']],
		['two notes', `task a "A" {\n${OLD}${MID}}\n`, ['old', 'mid']],
		['a subtask', `task a "A" {\n${KID}}\n`, []],
		['a note and a subtask', `task a "A" {\n${OLD}${KID}}\n`, ['old']],
	];
	it.each(BASES)('%s: both are there, in date order', (_, base, there) => {
		expect(clean(base, add(LATE), add(EARLY))).toEqual([...there, 'early', 'late']);
	});

	it('notes dated before ones that are there go above them', () => {
		const base = `task a "A" {\n${OLD}${MID}}\n`;
		const [first, between] = [note('2026-12-09', 'first'), note('2026-12-11', 'between')];
		expect(clean(base, add(between), add(first))).toEqual(['first', 'old', 'between', 'mid']);
		// The other side wrote a comment above the later one.
		const comment: Change = (t) => t.replace(MID, `  # why\n${MID}`);
		expect(clean(base, add(between), comment)).toEqual(['old', 'between', 'mid']);
		expect(merged(base, add(between), comment).text).toContain(`  # why\n${MID}`);
	});

	it('the same note is there once, and two of one date both stay', () => {
		const base = 'task a "A" {\n  duration 5d\n}\n';
		expect(clean(base, add(LATE), add(LATE))).toEqual(['late']);
		const [one, two] = [note('2026-12-20', 'one'), note('2026-12-20', 'two')];
		expect(clean(base, add(two), add(one))).toEqual(['one', 'two']);
	});

	it('leaves an order written by hand', () => {
		const base = `task a "A" {\n${MID}${OLD}}\n`;
		expect(clean(base, add(LATE), add(EARLY))).toEqual(['mid', 'old', 'early', 'late']);
	});
});

describe('a note changed or removed beside another change', () => {
	const ONE = `task a "A" {\n  duration 5d\n${OLD}}\n`;
	const TWO = `task a "A" {\n  duration 5d\n${OLD}${MID}}\n`;
	const FRESH = set('old', note('2026-12-10', 'fresh'));

	it('one removed, one added', () => {
		expect(clean(ONE, del('old'), add(LATE))).toEqual(['late']);
		expect(clean(TWO, del('mid'), add(LATE))).toEqual(['old', 'late']);
		expect(clean(TWO, del('old'), add(note('2026-12-11', 'new')))).toEqual(['new', 'mid']);
	});

	it('one changed, one added; two notes changed or removed', () => {
		expect(clean(ONE, FRESH, add(LATE))).toEqual(['fresh', 'late']);
		expect(clean(ONE, FRESH, add(note('2026-12-05', 'first')))).toEqual(['first', 'fresh']);
		expect(clean(TWO, FRESH, set('mid', note('2026-12-12', 'new')))).toEqual(['fresh', 'new']);
		expect(clean(TWO, del('old'), del('mid'))).toEqual([]);
	});

	it('one note changed in two ways, or changed and removed, is a conflict', () => {
		const other = set('old', { ...note('2026-12-10', 'old'), alert: 'red' });
		for (const base of [ONE, TWO]) {
			expect(conflicts(base, FRESH, other)).toEqual([['attribute'], ['attribute']]);
			expect(conflicts(base, FRESH, del('old'))).toEqual([['attribute'], ['attribute']]);
		}
	});

	it('a comment that changed above a note comes with it', () => {
		const base = `task a "A" {\n  # why\n${OLD}}\n`;
		const said: Change = (t) => t.replace('# why', '# because');
		const m = merged(base, said, add(LATE));
		expect(m.conflicts).toEqual([]);
		expect(m.text).toContain(
			'# because\n  journalentry 2026-12-10 "old"\n  journalentry 2026-12-21',
		);
		// Taken away on the other side: neither change may be lost.
		expect(conflicts(base, said, del('old')).map((c) => c.length)).toEqual([1, 1]);
	});

	it.each([
		['one line', 'task a "A" { journalentry 2026-12-10 "old" }\n'],
		['the brace on the next line', 'task a "A" { journalentry 2026-12-10 "old"\n}\n'],
		['with a body', 'task a "A" { journalentry 2026-12-10 "old" { alert red } }\n'],
		['lines of its own', 'task a "A" {\n  journalentry 2026-12-10 "old"\n}\n'],
	])('the only note removed with its braces and one added is a conflict: %s', (_, a) => {
		const under = (s: string): string =>
			`task z "Z" {\n  priority 5\n  ${s.replace(/\n(?=.)/g, '\n  ')}}\n`;
		for (const base of [a, `${a}task b "B"\n`]) {
			expect(conflicts(base, del('old'), add(LATE)).map((c) => c.length)).toEqual([1, 1]);
			expect(conflicts(base, del('old'), FRESH).map((c) => c.length)).toEqual([1, 1]);
			expect(clean(base, add(EARLY), add(LATE))).toEqual(['old', 'early', 'late']);
		}
		const inner = (c: EditIntent['type'], s: Setup): EditIntent => {
			const n = statusNotes(s.snap, s.index, 'z.a')[0];
			const task = 'z.a';
			if (c === 'addStatusNote' || !n) return { type: 'addStatusNote', task, note: LATE };
			return { type: 'removeStatusNote', task, at: n.at, basedOn: s.index.version };
		};
		const gone: Change = (x) => run(x, (s) => inner('removeStatusNote', s));
		const more: Change = (x) => run(x, (s) => inner('addStatusNote', s));
		expect(conflicts(under(a), gone, more).map((c) => c.length)).toEqual([1, 1]);
	});

	it('a body taken away and changed is one conflict of the whole task', () => {
		const base = 'task z "Z"\ntask a "A" { priority 5 }\n';
		const bare: Change = (t) => t.replace(' { priority 5 }', '');
		const m = merged(base, bare, (t) => t.replace('5 }', '6 }'));
		expect(m.conflicts.map((c) => [c.ours?.trim(), c.theirs?.trim()])).toEqual([
			['task a "A"', 'task a "A" { priority 6 }'],
		]);
	});

	it('leaves a macro and other statements to the usual rules', () => {
		const macro = 'task a "A" {\n  journalentry 2026-12-10 "${old}"\n}\n';
		const gone: Change = (t) => t.replace('  journalentry 2026-12-10 "${old}"\n', '');
		expect(conflicts(macro, gone, add(LATE))[0]).not.toEqual([]);
		// A macro behind the date can hold more than one word.
		const who = 'task a "A" {\n  journalentry 2026-12-10 "old" { author ${who} }\n}\n';
		const line = '  journalentry 2026-12-10 "old" { author ${who} }\n';
		const more: Change = (t) =>
			t.replace(line, `${line}  journalentry 2026-12-20 "x" { author \${who} }\n`);
		const less: Change = (t) => t.replace(line, '  journalentry 2026-12-19 "y"\n');
		expect(conflicts(who, more, less)[0]).not.toEqual([]);
		const mixed: Change = (t) => t.replace('  duration 5d\n', '  duration 6d\n');
		expect(clean(ONE, mixed, add(LATE))).toEqual(['old', 'late']);
		const seven: Change = (t) => t.replace('  duration 5d\n', '  duration 7d\n');
		expect(conflicts(ONE, mixed, seven)).toEqual([['attribute'], ['attribute']]);
	});
});
