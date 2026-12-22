// SPDX-License-Identifier: GPL-2.0-or-later
// Two devices that each add the plan's first link (phase-5.md 5.4) merge without a conflict and keep
// one `extend` line, whatever the header looks like: TaskJuggler refuses an attribute declared twice.
import { describe, expect, it } from 'vitest';
import { applyIntent } from '../edit/apply';
import { setup, textsAfter } from '../edit/testing';
import type { CustomDecl, EditIntent } from '../edit/types';
import { syntaxIssues } from '../tree';
import { merge1 } from './testing';

const DECL: CustomDecl = { id: 'Issue', name: 'Issue', type: 'reference' };
const HEAD = 'project p "P" 2026-01-05 +6m';
const HEADERS: ReadonlyArray<readonly [string, string]> = [
	['no body', HEAD],
	['a comment and no body', `${HEAD} # c`],
	['a body', `${HEAD} {\n  timezone "UTC"\n}`],
	['a one-line body', `${HEAD} { timezone "UTC" }`],
	['an extend of the same kind', `${HEAD} {\n  extend task {\n    text X "X"\n  }\n}`],
	['a one-line extend of the same kind', `${HEAD} {\n  extend task { text X "X" }\n}`],
	['an extend of the other kind', `${HEAD} {\n  extend resource { text X "X" }\n}`],
];
const BODY =
	'resource ana "Ana"\ntask a "A" {\n  duration 1d\n}\ntask b "B" {\n  duration 1d\n}\ntask c "C" {\n  duration 1d\n}\n';

const link = (id: string, n: number): EditIntent => ({
	type: 'setCustomAttr',
	kind: 'task',
	id,
	attr: 'Issue',
	value: { type: 'reference', url: `https://x/${n}`, label: `#${n}` },
	declare: DECL,
});
const add = (index: number, n: number): EditIntent => ({
	type: 'addTask',
	parent: null,
	index,
	id: `t${n}`,
	name: `Task ${n}`,
	attrs: [['effort', '2d']],
	people: ['ana'],
	custom: [{ decl: DECL, value: { type: 'reference', url: `https://x/${n}`, label: `#${n}` } }],
});

const after = (text: string, intent: EditIntent): string => {
	const s = setup(text);
	return textsAfter(s.snap, applyIntent(s.snap, s.index, intent))['plan.tjp'] as string;
};

describe.each(HEADERS)('two first links, header with %s', (_name, header) => {
	const base = `${header}\n${BODY}`;
	it.each([
		['set on two tasks', link('a', 1), link('c', 2)],
		['two new tasks', add(0, 1), add(3, 2)],
		['one set, one new task', link('a', 1), add(3, 2)],
	])('%s', (_case, ours, theirs) => {
		const m = merge1(base, after(base, ours), after(base, theirs));
		expect(m.conflicts).toEqual([]);
		const text = m.files.get('plan.tjp') as string;
		expect(text.match(/reference Issue/g)).toHaveLength(1);
		// Both links, read back from a plan without errors: the same text as making both edits here.
		const s = setup(text);
		expect(syntaxIssues(s.file().tree, s.file().text)).toEqual([]);
		expect(s.index.customAttributeUses.map((u) => u.value)).toEqual([
			{ type: 'reference', url: 'https://x/1', label: '#1' },
			{ type: 'reference', url: 'https://x/2', label: '#2' },
		]);
		expect(text).toBe(after(after(base, ours), shifted(theirs, ours)));
	});
});

/** `theirs` after `ours`: a new task before it moves its place by one. */
const shifted = (theirs: EditIntent, ours: EditIntent): EditIntent =>
	theirs.type === 'addTask' && ours.type === 'addTask'
		? { ...theirs, index: theirs.index + 1 }
		: theirs;
