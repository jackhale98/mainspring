// SPDX-License-Identifier: GPL-2.0-or-later
// addTask with `custom` and `people` (task-add-custom.ts).
import { describe, expect, it } from 'vitest';
import { applyIntent } from './apply';
import { setup, textsAfter } from './testing';
import type { CustomDecl, EditIntent } from './types';

const HEAD = 'project p "P" 2026-01-05 +6m\n';
const PEOPLE = 'resource ana "Ana"\nresource bo "Bo"\n';
const ISSUE: CustomDecl = { id: 'Issue', name: 'Issue', type: 'reference' };
type Add = Extract<EditIntent, { type: 'addTask' }>;

const add = (more: Partial<Add> = {}): Add => ({
	type: 'addTask',
	parent: null,
	index: 0,
	id: 'login',
	name: 'Fix the login page',
	attrs: [['effort', '2d']],
	people: ['ana'],
	custom: [{ decl: ISSUE, value: { type: 'reference', url: 'https://x/12', label: '#12' } }],
	...more,
});
function run(text: string, intent: Add): string {
	const s = setup(text);
	const r = applyIntent(s.snap, s.index, intent);
	return r.status === 'edit' ? (textsAfter(s.snap, r)['plan.tjp'] as string) : r.reason;
}

describe('addTask with a link and people', () => {
	it('writes the link, the attributes and the allocation, and declares the link', () => {
		expect(run(HEAD + PEOPLE, add())).toBe(
			`project p "P" 2026-01-05 +6m {
  extend task { reference Issue "Issue" }
}
${PEOPLE}task login "Fix the login page" {
  Issue "https://x/12" { label "#12" }
  effort 2d
  allocate ana
}
`,
		);
	});

	it('goes under a header that is the whole file, also without a last line end', () => {
		const nobody = add({ people: [], attrs: [['length', '2d']] });
		for (const [end, open] of [
			['', '{'],
			[' # c', '{ # c'],
		] as const) {
			const out = run(HEAD.trimEnd() + end, nobody);
			expect(out).toContain(`+6m ${open}\n  extend task { reference Issue "Issue" }\n}\n`);
			expect(out.indexOf('task login')).toBeGreaterThan(out.indexOf('}\n'));
		}
	});

	it('writes a person again whom the group took off with purge', () => {
		const group =
			'task g "G" {\n  allocate ana\n  purge allocate\n  task z "Z" { duration 1d }\n}\n';
		expect(run(HEAD + PEOPLE + group, add({ parent: 'g', index: 1 }))).toContain(
			'effort 2d\n    allocate ana\n',
		);
	});

	it('selects the header of the task', () => {
		const s = setup(HEAD + PEOPLE);
		const r = applyIntent(s.snap, s.index, add());
		if (r.status !== 'edit' || !r.edit.select) throw new Error('no edit');
		const { from, to } = r.edit.select;
		expect((textsAfter(s.snap, r)['plan.tjp'] as string).slice(from, to)).toBe(
			'task login "Fix the login page"',
		);
	});

	it('declares several attributes in one extend, and none that is declared', () => {
		const team = {
			decl: { id: 'Team', name: 'Team', type: 'text' },
			value: { type: 'text', text: 'A' },
		} as const;
		const out = run(HEAD + PEOPLE, add({ custom: [...(add().custom ?? []), team] }));
		expect(out.match(/extend/g)).toHaveLength(1);
		expect(out).toContain('  Issue "https://x/12" { label "#12" }\n  Team "A"\n  effort 2d\n');
		expect(run(out.replace('task login', 'task old'), add())).not.toMatch(/extend[^]*extend/);
	});

	it('goes under a parent, without the people it inherits', () => {
		const plan = `${HEAD}${PEOPLE}task top "Top" {\n  allocate ana\n  task x "X" { effort 1d }\n}\n`;
		expect(run(plan, add({ parent: 'top', index: 1, people: ['ana', 'bo', 'bo'] }))).toContain(
			'  task login "Fix the login page" {\n    Issue "https://x/12" { label "#12" }\n    effort 2d\n    allocate bo\n  }\n}\n',
		);
		expect(run(plan, add({ parent: 'top', index: 1 }))).toContain(
			'{ label "#12" }\n    effort 2d\n  }\n}\n',
		);
	});

	it('keeps a task without them as it was', () => {
		expect(run(HEAD, add({ attrs: [], people: [], custom: [] }))).toBe(
			`${HEAD}task login "Fix the login page"\n`,
		);
	});

	it('refuses the whole task when one part cannot be written', () => {
		const other = `project p "P" 2026-01-05 +6m {\n  extend task { text Issue "I" }\n}\n${PEOPLE}`;
		const value = { type: 'reference', url: 'u' } as const;
		expect(run(other, add())).toBe('declared-otherwise');
		expect(run(HEAD + PEOPLE, add({ people: ['zoe'] }))).toBe('unknown-target');
		expect(run(HEAD + PEOPLE, add({ people: [] }))).toBe('conflicting-attribute');
		expect(
			run(HEAD + PEOPLE, add({ custom: [{ decl: ISSUE, value: { ...value, label: '${x}' } }] })),
		).toBe('unsafe-text');
		expect(
			run(
				HEAD + PEOPLE,
				add({
					custom: [
						{ decl: ISSUE, value },
						{ decl: ISSUE, value },
					],
				}),
			),
		).toBe('invalid-value');
		expect(run(HEAD + PEOPLE, add({ custom: [{ decl: { ...ISSUE, type: 'text' }, value }] }))).toBe(
			'invalid-value',
		);
	});

	it('refuses people declared after the task', () => {
		expect(run(`${HEAD}task a "A" { duration 1d }\n${PEOPLE}`, add())).toBe('unknown-target');
	});
});
