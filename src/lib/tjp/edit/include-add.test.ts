// SPDX-License-Identifier: GPL-2.0-or-later
// addInclude (phase-4.md 21): the place for each kind, on plans with and without includes; the
// name relative to the entry; layout (indentation, line breaks, blank lines); the no-op and the
// refusals; and the inverse, applied through the workspace.
import { describe, expect, it } from 'vitest';
import { notIncluded } from '../../workspace/includes';
import { createWorkspace } from '../../workspace/workspace';
import { applyEdit, applyIntent, undoEdit } from './apply';
import { canInclude } from './include-check';
import { setupWorkspace, textsAfter } from './testing';
import type { EditResult, IncludeKind } from './types';

const HEADER = 'project p "P" 2026-01-05 +1m {\n  timezone "UTC"\n}\n';

function run(
	files: Record<string, string>,
	file: string,
	kind: IncludeKind,
	entry = 'plan.tjp',
): { r: EditResult; after: () => string } {
	const ws = createWorkspace({ entry, files });
	const s = setupWorkspace(ws);
	const r = applyIntent(s.snap, s.index, { type: 'addInclude', file, kind });
	return { r, after: () => textsAfter(s.snap, r)[entry] ?? '' };
}

describe('addInclude: the place', () => {
	it('people: right after the project header, a blank line after a header with a body', () => {
		const plan = `${HEADER}\nresource r "R"\ntask t "T" { effort 1d allocate r }\n`;
		const { after } = run({ 'plan.tjp': plan, 'people.tji': '' }, 'people.tji', 'people');
		expect(after()).toBe(
			`${HEADER}\ninclude "people.tji"\n\nresource r "R"\ntask t "T" { effort 1d allocate r }\n`,
		);
	});

	it('people: no blank line after a one-line header', () => {
		const plan = 'project p "P" 2026-01-05 +1m\ntask t "T" { effort 1d }\n';
		const { after } = run({ 'plan.tjp': plan, 'people.tji': '' }, 'people.tji', 'people');
		expect(after()).toBe(
			'project p "P" 2026-01-05 +1m\ninclude "people.tji"\ntask t "T" { effort 1d }\n',
		);
	});

	it('people: after the includes that follow the header, before one that holds tasks', () => {
		const plan = [
			HEADER,
			'include "calendar.tji"',
			'# the team',
			'include "lib/team.tji"',
			'include "tasks.tji"',
			'',
		].join('\n');
		const files = {
			'plan.tjp': plan,
			'calendar.tji': 'leaves holiday "New year" 2026-01-01\n',
			'lib/team.tji': 'resource a "A"\n',
			'tasks.tji': 'task t "T" { effort 1d allocate a }\n',
			'people.tji': '',
		};
		const { after } = run(files, 'people.tji', 'people');
		expect(after()).toBe(
			plan.replace('include "tasks.tji"', 'include "people.tji"\ninclude "tasks.tji"'),
		);
	});

	it('people: the run stops at an include whose own includes hold tasks, or a macro call', () => {
		const plan = `${HEADER}include "a.tji"\ninclude "b.tji"\n`;
		const nested = {
			'plan.tjp': plan,
			'a.tji': 'resource r "R"\n',
			'b.tji': 'include "deep/t.tji"\n',
			'deep/t.tji': 'task t "T" { effort 1d }\n',
			'new.tji': '',
		};
		expect(run(nested, 'new.tji', 'people').after()).toBe(
			`${HEADER}include "a.tji"\ninclude "new.tji"\ninclude "b.tji"\n`,
		);
		const macro = {
			'plan.tjp': `macro t [task t "T" { effort 1d }]\n${plan}`,
			'a.tji': '${t}\n',
			'b.tji': 'resource r "R"\n',
			'new.tji': '',
		};
		expect(run(macro, 'new.tji', 'people').after()).toBe(
			`macro t [task t "T" { effort 1d }]\n${HEADER}\ninclude "new.tji"\ninclude "a.tji"\ninclude "b.tji"\n`,
		);
	});

	it('tasks: after the last statement, its trailing comment and before the comments below it', () => {
		const plan = `${HEADER}\ntask t "T" {\n  effort 1d\n} # last\n# notes\n`;
		const { after } = run({ 'plan.tjp': plan, 'more.tji': '' }, 'more.tji', 'tasks');
		expect(after()).toBe(
			`${HEADER}\ntask t "T" {\n  effort 1d\n} # last\n\ninclude "more.tji"\n# notes\n`,
		);
	});

	it('tasks: after an include, with no blank line; a file without a final break keeps none', () => {
		const plan = `${HEADER}include "a.tji"`;
		const { after } = run(
			{ 'plan.tjp': plan, 'a.tji': 'task a "A"\n', 'b.tji': '' },
			'b.tji',
			'tasks',
		);
		expect(after()).toBe(`${HEADER}include "a.tji"\ninclude "b.tji"`);
	});

	it('both kinds go after the header of a plan with nothing else', () => {
		const files = { 'plan.tjp': HEADER, 'x.tji': '' };
		expect(run(files, 'x.tji', 'tasks').after()).toBe(`${HEADER}\ninclude "x.tji"\n`);
		expect(run(files, 'x.tji', 'people').after()).toBe(`${HEADER}\ninclude "x.tji"\n`);
	});
});

describe('addInclude: layout and names', () => {
	it('keeps CRLF line breaks and the indentation of the line it follows', () => {
		const plan = 'project p "P" 2026-01-05 +1m\r\n\tinclude "a.tji"\r\n';
		const { after } = run(
			{ 'plan.tjp': plan, 'a.tji': 'resource a "A"\r\n', 'b.tji': '' },
			'b.tji',
			'people',
		);
		expect(after()).toBe(`${plan}\tinclude "b.tji"\r\n`);
	});

	it('writes the name relative to the entry directory, as TaskJuggler resolves it', () => {
		const plan = `${HEADER}task t "T"\n`;
		const files = {
			'plans/main.tjp': plan,
			'plans/parts/build.tji': '',
			'shared/people.tji': '',
		};
		const down = run(files, 'plans/parts/build.tji', 'tasks', 'plans/main.tjp');
		expect(down.after()).toBe(`${plan}include "parts/build.tji"\n`);
		const up = run(files, 'shared/people.tji', 'people', 'plans/main.tjp');
		expect(up.after()).toContain('include "../shared/people.tji"\n');
	});

	it('escapes a quote in the name, and the include then resolves', () => {
		const files = { 'plan.tjp': HEADER, 'a"b.tji': 'task q "Q"\n' };
		const ws = createWorkspace({ entry: 'plan.tjp', files });
		const s = setupWorkspace(ws);
		const r = applyIntent(s.snap, s.index, { type: 'addInclude', file: 'a"b.tji', kind: 'tasks' });
		expect(textsAfter(s.snap, r)['plan.tjp']).toBe(`${HEADER}\ninclude "a\\"b.tji"\n`);
		if (r.status !== 'edit') throw new Error('no edit');
		applyEdit(ws, r.edit);
		expect(ws.snapshot().includes.tops.has('a"b.tji')).toBe(true);
	});

	it('selects the name in the new line', () => {
		const files = { 'plan.tjp': HEADER, 'x.tji': '' };
		const { r, after } = run(files, 'x.tji', 'tasks');
		if (r.status !== 'edit') throw new Error('no edit');
		const sel = r.edit.select;
		expect(sel && after().slice(sel.from, sel.to)).toBe('x.tji');
	});
});

describe('addInclude: no-op and refusals', () => {
	it('already-set when an include resolves to the file, by any spelling or from another file', () => {
		const cases: Array<Record<string, string>> = [
			{ 'plan.tjp': `${HEADER}include "lib/a.tji"\n` },
			{ 'plan.tjp': `${HEADER}include "./lib/../lib/a.tji"\n` },
			{ 'plan.tjp': `${HEADER}include "lib/b.tji"\n`, 'lib/b.tji': 'include "a.tji"\n' },
		];
		for (const files of cases) {
			const all = { 'lib/a.tji': 'resource a "A"\n', ...files };
			expect(run(all, 'lib/a.tji', 'people').r).toEqual({ status: 'noop', reason: 'already-set' });
		}
	});

	it('refuses a file that is not in the workspace, not a .tji file, or a plan with no header', () => {
		const files = { 'plan.tjp': HEADER, 'other.tjp': HEADER };
		expect(run(files, 'nope.tji', 'tasks').r).toMatchObject({ reason: 'unknown-target' });
		expect(run(files, 'other.tjp', 'tasks').r).toMatchObject({ reason: 'invalid-value' });
		const bare = { 'plan.tjp': 'task t "T"\n', 'x.tji': '' };
		expect(run(bare, 'x.tji', 'tasks').r).toMatchObject({ reason: 'unsupported-form' });
	});

	it('refuses a name that would expand a macro', () => {
		const files = { 'plan.tjp': HEADER, '${x}.tji': '' };
		expect(run(files, '${x}.tji', 'tasks').r).toMatchObject({ reason: 'unsafe-text' });
	});

	it('text-only next to a macro call: before one (people), after one (tasks)', () => {
		const macro = 'macro more [task m "M" { effort 1d }\n]\n';
		const before = { 'plan.tjp': `${macro}${HEADER}\${more}\n`, 'x.tji': '' };
		expect(run(before, 'x.tji', 'people').r).toMatchObject({
			status: 'refused',
			reason: 'text-only',
		});
		// A file-level call is never a safe one (the index cannot tell what it declares).
		const hol = {
			'plan.tjp': `macro hol [leaves holiday "X" 2026-01-06]\n${HEADER}\${hol}\n`,
			'x.tji': '',
		};
		expect(run(hol, 'x.tji', 'tasks').r).toMatchObject({ status: 'refused', reason: 'text-only' });
	});

	it('refuses when the last statement holds an error (tasks)', () => {
		const files = { 'plan.tjp': `${HEADER}task t "T" { effort }\n`, 'x.tji': '' };
		expect(run(files, 'x.tji', 'tasks').r).toMatchObject({ reason: 'syntax-error' });
	});
});

describe('addInclude: through the workspace', () => {
	it('applies as one change, reaches the file, and the inverse restores the text', () => {
		const plan = `${HEADER}task t "T" { effort 1d }\n`;
		const ws = createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': plan } });
		expect(ws.addFile('parts/people.tji', '')).toBe('added');
		expect(notIncluded(ws.snapshot()).files).toEqual(['parts/people.tji']);
		const s = setupWorkspace(ws);
		const r = applyIntent(s.snap, s.index, {
			type: 'addInclude',
			file: 'parts/people.tji',
			kind: 'people',
		});
		if (r.status !== 'edit') throw new Error(JSON.stringify(r));
		expect(Object.keys(r.edit.changes)).toEqual(['plan.tjp']);
		let n = 0;
		r.edit.changes['plan.tjp']?.iterChanges((from, to) => {
			n++;
			expect(from).toBe(to);
		});
		expect(n).toBe(1);
		const applied = applyEdit(ws, r.edit);
		if (applied === 'stale') throw new Error('stale');
		expect(notIncluded(ws.snapshot()).files).toEqual([]);
		const undo = undoEdit(applied, ws.snapshot());
		expect(undo && ws.apply(undo)).toBe('applied');
		expect(ws.texts()).toEqual({ 'plan.tjp': plan, 'parts/people.tji': '' });
		expect(notIncluded(ws.snapshot()).files).toEqual(['parts/people.tji']);
	});
});

describe('addInclude before the file exists (review M1)', () => {
	const REPRO = 'project p "P" 2026-01-05 +1m\nresource dev "D"\ntask t "T" { effort }\n';

	it('canInclude gives the refusal before anything is created', () => {
		const ws = createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': REPRO } });
		const s = setupWorkspace(ws);
		expect(canInclude(s.snap, s.index, 'more.tji', 'tasks')).toMatchObject({
			status: 'refused',
			reason: 'syntax-error',
		});
		expect(canInclude(s.snap, s.index, 'more.tji', 'people')).toBeNull();
		expect(ws.texts()).toEqual({ 'plan.tjp': REPRO });
	});

	it('plans an intent marked `adding` as the intent on the added file plans it', () => {
		const plan = `${HEADER}task t "T" { effort 1d }\n`;
		const ws = createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': plan } });
		const s = setupWorkspace(ws);
		const early = applyIntent(s.snap, s.index, {
			type: 'addInclude',
			file: 'parts/more.tji',
			kind: 'tasks',
			adding: true,
		});
		expect(ws.addFile('parts/more.tji', '')).toBe('added');
		const s2 = setupWorkspace(ws);
		const late = applyIntent(s2.snap, s2.index, {
			type: 'addInclude',
			file: 'parts/more.tji',
			kind: 'tasks',
		});
		expect(textsAfter(s.snap, early)['plan.tjp']).toBe(textsAfter(s2.snap, late)['plan.tjp']);
	});

	it('without `adding`, a file not in the workspace is unknown-target', () => {
		const s = setupWorkspace(createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': HEADER } }));
		expect(
			applyIntent(s.snap, s.index, { type: 'addInclude', file: 'x.tji', kind: 'tasks' }),
		).toMatchObject({ reason: 'unknown-target' });
	});

	it('already-set for a new file an include already names (not found until now)', () => {
		const plan = `${HEADER}include "parts/people.tji"\n`;
		const s = setupWorkspace(createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': plan } }));
		expect(canInclude(s.snap, s.index, 'parts/people.tji', 'people')).toEqual({
			status: 'noop',
			reason: 'already-set',
		});
	});

	it('refuses a name it cannot write, or a plan without a header, before the file exists', () => {
		const s = setupWorkspace(createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': HEADER } }));
		expect(canInclude(s.snap, s.index, 'a${x}.tji', 'tasks')).toMatchObject({
			reason: 'unsafe-text',
		});
		const bare = setupWorkspace(
			createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': 'task t "T"\n' } }),
		);
		expect(canInclude(bare.snap, bare.index, 'x.tji', 'tasks')).toMatchObject({
			reason: 'unsupported-form',
		});
	});
});

describe('includes the graph cannot see (review L1)', () => {
	it('refuses text-only when an include name is a macro, and "Not included" is uncertain', () => {
		const plan = `macro f [tasks.tji]\n${HEADER}include "\${f}"\n`;
		const ws = createWorkspace({
			entry: 'plan.tjp',
			files: { 'plan.tjp': plan, 'tasks.tji': 'task t "T"\n' },
		});
		const s = setupWorkspace(ws);
		expect(notIncluded(s.snap)).toEqual({ files: ['tasks.tji'], uncertain: true });
		expect(
			applyIntent(s.snap, s.index, { type: 'addInclude', file: 'tasks.tji', kind: 'tasks' }),
		).toMatchObject({ status: 'refused', reason: 'text-only' });
	});

	it('refuses text-only when a macro body holds an include', () => {
		const plan = `macro inc [\ninclude "tasks.tji"\n]\n${HEADER}\${inc}\ntask a "A"\n`;
		const ws = createWorkspace({
			entry: 'plan.tjp',
			files: { 'plan.tjp': plan, 'tasks.tji': 'task t "T"\n' },
		});
		const s = setupWorkspace(ws);
		expect(notIncluded(s.snap).uncertain).toBe(true);
		expect(
			applyIntent(s.snap, s.index, { type: 'addInclude', file: 'tasks.tji', kind: 'tasks' }),
		).toMatchObject({ status: 'refused', reason: 'text-only' });
	});

	it('is certain on a plan whose includes are all plain', () => {
		const ws = createWorkspace({
			entry: 'plan.tjp',
			files: { 'plan.tjp': `${HEADER}include "a.tji"\n`, 'a.tji': '', 'b.tji': '' },
		});
		expect(notIncluded(ws.snapshot())).toEqual({ files: ['b.tji'], uncertain: false });
	});
});
