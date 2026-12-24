// SPDX-License-Identifier: GPL-2.0-or-later
// The words of a status note, and accounts, do not stand in the way of moving, renaming or deleting a
// task or a person (index/mentions.ts); the author of a note does.
import { describe, expect, it } from 'vitest';
import './costs'; // A plan with an account: its edits are loaded, as the app does.
import { applyIntent } from './apply';
import { setup } from './testing';
import type { EditIntent } from './types';

const H = `project p "P" 2026-01-05 +2m
account dev "Dev"
account rev "Rev"
balance dev rev
flags late
resource bob "Bob"
resource ann "Ann"
`;
const WORDS = 'journalentry 2026-01-06 "bob: ask ann about b, !b!" { details "dev late b"';
const why = (plan: string, i: EditIntent, x = ''): string => {
	const s = setup({ 'plan.tjp': H + plan, ...(x ? { 'x.tji': x } : {}) });
	const r = applyIntent(s.snap, s.index, i);
	return r.status === 'edit' ? 'edit' : r.reason;
};

describe('a task named in the words of a note', () => {
	const PLAN = `task a "A" { chargeset dev duration 1d ${WORDS} author bob } }\ntask b "B" { ${WORDS} } }\ntask c "C"\n`;
	it('is renamed, moved and deleted', () => {
		expect(why(PLAN, { type: 'renameTask', task: 'b', name: 'New', id: 'n' })).toBe('edit');
		expect(why(PLAN, { type: 'moveTask', task: 'b', parent: 'c', index: 0 })).toBe('edit');
		expect(why(PLAN, { type: 'deleteTask', task: 'b' })).toBe('edit');
	});

	it('is still held by a supplement or a report that names it', () => {
		for (const named of ['taskreport r "R" { taskroot b }', 'macro m [ b ]'])
			expect(why(`${PLAN}${named}\n`, { type: 'deleteTask', task: 'b' })).toBe(
				'unfixable-reference',
			);
	});
});

describe('a person', () => {
	it('named in words only is deleted; the author of a note is not', () => {
		const words = `task a "A" { ${WORDS} } }\n`;
		expect(why(words, { type: 'deleteResource', resource: 'ann' })).toBe('edit');
		const by = `task a "A" { ${WORDS} author ann } }\n`;
		expect(why(by, { type: 'deleteResource', resource: 'ann' })).toBe('unfixable-reference');
		expect(why(by, { type: 'deleteResource', resource: 'bob' })).toBe('edit');
	});
});

describe('moving to a file read earlier, above what is declared in between', () => {
	const move = { type: 'moveToFile', kind: 'task', id: 'a', file: 'x.tji' } as const;
	const plan = (body: string): string =>
		`include "x.tji"\nflags new\naccount kto "K"\nresource eve "Eve"\ntask a "A" { duration 1d ${body} }\n`;
	it.each([
		['words', 'journalentry 2026-01-06 "eve new kto" { summary "eve" }', 'edit'],
		['an author', 'journalentry 2026-01-06 "x" { author eve }', 'unfixable-reference'],
		['a flag of a note', 'journalentry 2026-01-06 "x" { flags new }', 'unfixable-reference'],
		['an account', 'chargeset kto', 'unfixable-reference'],
	])('%s', (_, body, want) => {
		expect(why(plan(body), move, 'task z "Z"\n')).toBe(want);
	});
});
