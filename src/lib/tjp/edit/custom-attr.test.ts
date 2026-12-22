// SPDX-License-Identifier: GPL-2.0-or-later
// setCustomAttr (custom-attr.ts): setting, rewriting and removing; the header is in custom-declare.test.ts.
import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../../workspace/workspace';
import { applyEdit, applyIntent, undoEdit } from './apply';
import { setup, setupWorkspace, textsAfter } from './testing';
import type { CustomValue, EditIntent } from './types';

const HEAD =
	'project p "P" 2026-01-05 +6m {\n  extend task { reference Issue "Issue" number Points "Points" date Seen "Seen" text Up "Up" { inherit } }\n  extend resource { text Login "Login" }\n}\n';
type Set = Extract<EditIntent, { type: 'setCustomAttr' }>;

const LINK: CustomValue = { type: 'reference', url: 'https://x/1', label: '#1' };
const setTask = (value: CustomValue | null, attr = 'Issue', id = 'a'): Set => ({
	type: 'setCustomAttr',
	kind: 'task',
	id,
	attr,
	value,
});

/** The plan below the header after the intent, or the reason nothing changed. */
function run(body: string, intent: Set, head = HEAD): string {
	const s = setup(head + body);
	const r = applyIntent(s.snap, s.index, intent);
	return r.status === 'edit'
		? (textsAfter(s.snap, r)['plan.tjp'] as string).slice(head.length)
		: r.reason;
}

describe('setCustomAttr writes a new statement', () => {
	it('first in the body, before attributes and children', () => {
		expect(run('task a "A" {\n  effort 2d\n  task b "B"\n}\n', setTask(LINK))).toBe(
			'task a "A" {\n  Issue "https://x/1" { label "#1" }\n  effort 2d\n  task b "B"\n}\n',
		);
	});

	it('after the custom attributes that lead it', () => {
		expect(run('task a "A" {\n\tPoints 3\n\tduration 1d\n}\n', setTask(LINK))).toBe(
			'task a "A" {\n\tPoints 3\n\tIssue "https://x/1" { label "#1" }\n\tduration 1d\n}\n',
		);
	});

	it('above a macro call, which stays a statement of its own', () => {
		const m = HEAD + 'macro m [ duration 1d ]\n';
		const linked = 'task a "A" {\n  Issue "https://x/1" { label "#1" }\n  ${m}\n}\n';
		expect(run('task a "A" {\n  ${m}\n}\n', setTask(LINK), m)).toBe(linked);
		expect(run(linked, setTask(null), m)).toBe('task a "A" {\n  ${m}\n}\n');
	});

	it('in a declaration without a body, and in a one-line body', () => {
		expect(run('task a "A"\n', setTask(LINK))).toBe(
			'task a "A" {\n  Issue "https://x/1" { label "#1" }\n}\n',
		);
		expect(
			run('task a "A" { duration 1d }\n', setTask({ type: 'number', text: '5' }, 'Points')),
		).toBe('task a "A" { Points 5 duration 1d }\n');
	});

	it('on a person', () => {
		expect(
			run('resource ana "Ana"\n', {
				type: 'setCustomAttr',
				kind: 'resource',
				id: 'ana',
				attr: 'Login',
				value: { type: 'text', text: 'ana-dev' },
			}),
		).toBe('resource ana "Ana" {\n  Login "ana-dev"\n}\n');
	});

	it('selects the value, not the header', () => {
		const text = 'project p "P" 2026-01-05 +6m\ntask a "A"\n';
		const s = setup(text);
		const r = applyIntent(s.snap, s.index, {
			...setTask(LINK),
			declare: { id: 'Issue', name: 'Issue', type: 'reference' },
		});
		if (r.status !== 'edit' || !r.edit.select) throw new Error('no edit');
		const { from, to } = r.edit.select;
		expect((textsAfter(s.snap, r)['plan.tjp'] as string).slice(from, to)).toBe(
			'"https://x/1" { label "#1" }',
		);
	});
});

describe('setCustomAttr rewrites the statement', () => {
	const issue = (s: string): string => `task a "A" {\n  Issue ${s}\n  duration 1d\n}\n`;

	it('changes the parts that differ, in their quote style', () => {
		expect(run(issue("'u' { label 'l' } # c"), setTask(LINK))).toBe(
			issue("'https://x/1' { label '#1' } # c"),
		);
		expect(run(issue('"https://x/1"'), setTask(LINK))).toBe(issue('"https://x/1" { label "#1" }'));
		expect(run(issue('"https://x/1" { }'), setTask(LINK))).toBe(
			issue('"https://x/1" { label "#1" }'),
		);
		expect(run(issue('"u" { label "#1" }'), setTask({ type: 'reference', url: 'u' }))).toBe(
			issue('"u"'),
		);
	});

	it('is a no-op when the text says it already', () => {
		expect(run(issue("'https://x/1' { label '#1' }"), setTask(LINK))).toBe('already-set');
	});

	it('changes a number and a date', () => {
		expect(run('task a "A" { Points 3 }\n', setTask({ type: 'number', text: '5' }, 'Points'))).toBe(
			'task a "A" { Points 5 }\n',
		);
		expect(
			run(
				'task a "A" { Seen 2026-02-02 }\n',
				setTask({ type: 'date', text: '2030-02-03' }, 'Seen'),
			),
		).toBe('task a "A" { Seen 2030-02-03 }\n');
	});

	it('changes the last of several, the one TaskJuggler takes', () => {
		expect(
			run(
				'task a "A" {\n  Points 1\n  Points 2\n}\n',
				setTask({ type: 'number', text: '5' }, 'Points'),
			),
		).toBe('task a "A" {\n  Points 1\n  Points 5\n}\n');
	});
});

describe('setCustomAttr removes', () => {
	it('every own statement, with its line', () => {
		expect(
			run(
				'task a "A" {\n  Issue "u" { label "l" }\n  duration 1d\n  Issue "v"\n}\n',
				setTask(null),
			),
		).toBe('task a "A" {\n  duration 1d\n}\n');
	});

	it('nothing: not-present, or inherited from the parent', () => {
		const nested = 'task a "A" {\n  Up "x"\n  Issue "u"\n  task b "B"\n}\n';
		expect(run('task a "A"\n', setTask(null))).toBe('not-present');
		expect(run(nested, setTask(null, 'Issue', 'a.b'))).toBe('not-present');
		expect(run(nested, setTask(null, 'Up', 'a.b'))).toBe('inherited');
	});
});

describe('setCustomAttr refuses', () => {
	it('an attribute nothing declares, and a declaration for another attribute or type', () => {
		const other: CustomValue = { type: 'text', text: 'x' };
		expect(run('task a "A"\n', setTask(other, 'Other'))).toBe('undeclared-attribute');
		const declare = { id: 'Elsewhere', name: 'E', type: 'text' } as const;
		expect(run('task a "A"\n', { ...setTask(other, 'Other'), declare })).toBe('invalid-value');
		expect(
			run('task a "A"\n', {
				...setTask(other, 'Other'),
				declare: { id: 'Other', name: 'E', type: 'number' },
			}),
		).toBe('invalid-value');
	});

	it('a value of another type than declared', () => {
		expect(run('task a "A"\n', setTask({ type: 'text', text: 'x' }))).toBe('declared-otherwise');
	});

	it('a date off the timing resolution', () => {
		expect(run('task a "A"\n', setTask({ type: 'date', text: '2026-01-05-10:07' }, 'Seen'))).toBe(
			'invalid-value',
		);
	});

	it('an unknown task', () => {
		expect(run('task a "A"\n', setTask(LINK, 'Issue', 'zz'))).toBe('unknown-target');
	});

	it('text that a macro writes', () => {
		const m = 'macro m [ Issue "u" ]\nmacro h [x]\n';
		expect(run('task a "A" {\n  ${m}\n}\n', setTask(LINK), HEAD + m)).toBe('macro-in-body');
		expect(run('task a "A" {\n  Issue "${h}"\n}\n', setTask(LINK), HEAD + m)).toBe('text-only');
		expect(run('task a "A" {\n  Issue "${h}"\n}\n', setTask(null), HEAD + m)).toBe('text-only');
		expect(run('task a "A" {\n  Issue "u" { label "${h}" }\n}\n', setTask(LINK), HEAD + m)).toBe(
			'text-only',
		);
	});
});

it('is one edit across files, and one undo', () => {
	const files = {
		'plan.tjp': 'project p "P" 2026-01-05 +6m\ninclude "t.tji"\n',
		't.tji': 'task a "A" {\n\tduration 1d\n}\n',
	};
	const ws = createWorkspace({ entry: 'plan.tjp', files });
	const s = setupWorkspace(ws);
	const r = applyIntent(s.snap, s.index, {
		...setTask(LINK),
		declare: { id: 'Issue', name: 'Issue', type: 'reference' },
	});
	if (r.status !== 'edit') throw new Error(r.reason);
	expect(Object.keys(r.edit.changes).sort()).toEqual(['plan.tjp', 't.tji']);
	const applied = applyEdit(ws, r.edit);
	if (applied === 'stale') throw new Error('stale');
	const undo = undoEdit(applied, ws.snapshot());
	expect(undo && ws.apply(undo)).toBe('applied');
	for (const [p, f] of ws.snapshot().files)
		expect(f.text.toString()).toBe(files[p as keyof typeof files]);
});

describe('what TaskJuggler would read otherwise', () => {
	const run = (body: string, text = 'x'): string => {
		const s = setup(
			`project p "P" 2026-01-05 +6m { extend task { richtext R "R" } }\ntask a "A" { ${body} }\n`,
		);
		const r = applyIntent(s.snap, s.index, {
			type: 'setCustomAttr',
			kind: 'task',
			id: 'a',
			attr: 'R',
			value: { type: 'richtext', text },
		});
		return r.status === 'edit' ? 'edit' : r.reason;
	};
	it('is refused: a value taken off with purge, a query in a rich text', () => {
		expect(run('R "u"')).toBe('edit');
		expect(run('R "u"\npurge R')).toBe('unsupported-form');
		expect(run('', 'a <-query-> b')).toBe('unsafe-text');
	});
});
