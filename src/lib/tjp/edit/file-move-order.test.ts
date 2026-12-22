// SPDX-License-Identifier: GPL-2.0-or-later
// What the reading order refuses for moveToFile (file-move-order.ts). Each plan schedules before the
// move, and native TaskJuggler 3.8.4 rejects it, or reads other values, after it (checked 2026-12-22).
import { describe, expect, it } from 'vitest';
import type { PropertyKind } from '../index';
import { applyIntent } from './apply';
import { setup } from './testing';

const H = 'project p "P" 2026-01-05 +2m\n';
const X = 'include "x.tji"\n';

/** What the move of `id` to `file` answers. */
function answer(plan: string, x: string, kind: PropertyKind, id: string, file = 'x.tji'): string {
	const s = setup({ 'plan.tjp': H + plan, 'x.tji': x });
	const r = applyIntent(s.snap, s.index, { type: 'moveToFile', kind, id, file });
	return r.status === 'edit' ? 'edit' : r.reason;
}

describe('moveToFile: macros', () => {
	it.each([
		['its own', 'macro d [2026-01-10]\n', 'macro d [2026-01-20]\n', 'duration 1d start ${d}'],
		[
			'one another macro calls',
			'macro d [2026-01-10]\nmacro e [${d}]\n',
			'macro d [2026-01-20]\n',
			'duration 1d start ${e}',
		],
		['one in a string', 'macro d [x]\n', 'macro d [y]\n', 'duration 1d note "${d}"'],
	])('refuses to move past a new definition of a macro: %s', (_, first, second, body) => {
		const b = `task b "B" { ${body} }\n`;
		expect(answer(first + b + second + X, '', 'task', 'b')).toBe('reading-order');
		// A definition the block does not call says nothing about it.
		expect(answer(`${first}${b}macro other [z]\n${X}`, '', 'task', 'b')).toBe('edit');
	});

	it.each([
		['a person', '[ allocate r ]', 'effort 1d ${m}', 'resource r "R"\n'],
		['a person, as a value', '[r]', 'effort 1d allocate ${m}', 'resource r "R"\n'],
		['a flag', '[ flags f ]', 'duration 1d ${m}', 'flags f\n'],
		['an account', '[ chargeset k ]', 'duration 1d ${m}', 'account k "K"\n'],
	])('refuses to move above what a macro of the block names: %s', (_, macro, body, decl) => {
		const plan = `macro m ${macro}\n${X}${decl}task p "P" { task a "A" { ${body} } }\n`;
		expect(answer(plan, '', 'task', 'p')).toMatch(
			/^(reading-order|unfixable-reference|text-only)$/,
		);
	});
});

describe('moveToFile: declared in between', () => {
	it.each([
		['a flag in a condition', 'flags f\n', 'task b "B" { duration 1d warn f }\n'],
		[
			'a flag in a journal entry',
			'flags f\n',
			'task b "B" { duration 1d journalentry 2026-01-06 "J" { flags f } }\n',
		],
		['a project id', 'projectids q\n', 'task b "B" { duration 1d projectid q }\n'],
		[
			'an account in a supplement',
			'supplement account c { account d "D" }\n',
			'task b "B" { duration 1d chargeset d }\n',
		],
	])('refuses to move above %s', (_, decl, block) => {
		const first = decl.includes('supplement') ? 'account c "C"\n' : '';
		expect(answer(first + X + decl + block, '', 'task', 'b')).toBe('unfixable-reference');
		expect(answer(first + decl + X + block, '', 'task', 'b')).toBe('edit');
	});

	it('lets a dependency on a later task go: those are resolved at the end', () => {
		const plan = `${X}task a "A" { duration 1d }\ntask b "B" { duration 1d depends a }\n`;
		expect(answer(plan, '', 'task', 'b')).toBe('edit');
	});
});

describe('moveToFile: the parent and prefixes', () => {
	it('puts a child after the parent’s limits, which must come before its first child', () => {
		const s = setup({
			'plan.tjp': `${H}resource r "R"\ntask a "A" {\n}\n${X}`,
			'x.tji':
				'supplement task a {\n  limits { dailymax 2h }\n  task b "B" { effort 1d allocate r }\n}\n',
		});
		const r = applyIntent(s.snap, s.index, {
			type: 'moveToFile',
			kind: 'task',
			id: 'a.b',
			file: 'plan.tjp',
		});
		expect(r.status).toBe('edit');
		if (r.status !== 'edit') return;
		const text = r.edit.changes['plan.tjp']?.apply(s.snap.files.get('plan.tjp')!.text).toString();
		expect(text).toMatch(/include "x\.tji"\s+supplement task a \{\s+task b/);
	});

	it('refuses when a report under a task prefix names the task by its short id', () => {
		const s = setup({
			'plan.tjp': `${H}task a "A" { task b "B" { duration 1d } task c "C" { duration 1d } }\ninclude "y.tji" { taskprefix a }\n${X}`,
			'x.tji': '',
			'y.tji': 'taskreport "rr" { formats csv taskroot b }\n',
		});
		const move = (id: string) =>
			applyIntent(s.snap, s.index, { type: 'moveToFile', kind: 'task', id, file: 'x.tji' });
		expect(move('a.b')).toMatchObject({ status: 'refused', reason: 'unfixable-reference' });
		expect(move('a.c').status).toBe('edit');
	});

	it('refuses a file read under an account prefix', () => {
		const plan = 'account k "K" { account k1 "K1" }\ntask b "B" { duration 1d }\n';
		const under = `${plan}include "x.tji" { accountprefix k }\n`;
		expect(answer(under, '', 'task', 'b')).toBe('unsupported-form');
		expect(answer(plan + X, '', 'task', 'b')).toBe('edit');
	});

	it('keeps a supplement whose header has a comment', () => {
		for (const head of ['task a /* why */ {', 'task a # why\n{']) {
			const s = setup({
				'plan.tjp': `${H}task a "A" {\n}\n${X}`,
				'x.tji': `supplement ${head}\n  task b "B" { duration 1d }\n}\n`,
			});
			const r = applyIntent(s.snap, s.index, {
				type: 'moveToFile',
				kind: 'task',
				id: 'a.b',
				file: 'plan.tjp',
			});
			if (r.status !== 'edit') throw new Error(r.reason);
			const x = r.edit.changes['x.tji']?.apply(s.snap.files.get('x.tji')!.text).toString();
			expect(x).toContain('why');
			expect(x).not.toContain('task b');
		}
	});
});
