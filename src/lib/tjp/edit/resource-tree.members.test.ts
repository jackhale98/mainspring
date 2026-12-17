// SPDX-License-Identifier: GPL-2.0-or-later
// `addResource` with `members` (user, 2026-12-17): a group and its first members in one edit.
import { describe, expect, it } from 'vitest';
import { applyIntent } from './apply';
import { setup, textsAfter } from './testing';
import type { EditIntent, EditResult, IntentOf, NewMember } from './types';

const PLAN = `project p "P" 2026-01-05 - 2026-03-27

resource team "Team" {
  resource ann "Ann"
  resource bob "Bob"
}
resource cid "Cid" {
  managers ann
}

task t "T" {
  effort 3d
  allocate bob
}
`;

type Add = IntentOf<'addResource'>;

const intent = (members: readonly NewMember[], x: Partial<Add> = {}): Add => ({
	type: 'addResource',
	parent: null,
	index: 9,
	name: 'Developers',
	members,
	...x,
});

function run(i: EditIntent, text = PLAN) {
	const s = setup(text);
	return { s, r: applyIntent(s.snap, s.index, i) };
}

function after(i: EditIntent, text = PLAN): string {
	const { s, r } = run(i, text);
	return textsAfter(s.snap, r)['plan.tjp'] ?? '';
}

const status = (r: EditResult): string =>
	r.status === 'edit' ? 'edit' : `${r.status}:${r.reason}`;

/** The resource tree of `text`, as `id<parent` pairs in reading order. */
function tree(text: string): string[] {
	const { index } = setup(text);
	return [...index.resources.values()].map((r) => `${r.id}<${r.parent ?? ''}`);
}

describe('addResource with members', () => {
	it('writes a group with one member in one change, selecting the group header', () => {
		const { s, r } = run(intent([{ name: 'Jack' }]));
		if (r.status !== 'edit') throw new Error(status(r));
		const text = textsAfter(s.snap, r)['plan.tjp'] ?? '';
		expect(text).toContain(
			'resource cid "Cid" {\n  managers ann\n}\nresource developers "Developers" {\n  resource jack "Jack"\n}\n',
		);
		expect(Object.keys(r.edit.changes)).toEqual(['plan.tjp']);
		let count = 0;
		r.edit.changes['plan.tjp']?.iterChanges(() => count++);
		expect(count).toBe(1);
		const sel = r.edit.select;
		expect(sel && text.slice(sel.from, sel.to)).toBe('resource developers "Developers"');
		expect(tree(text)).toContain('jack<developers');
		expect(tree(text)).toContain('developers<');
	});

	it('writes two members in order, attributes first', () => {
		const text = after(
			intent([{ name: 'Jack' }, { name: 'Jill', id: 'jj' }], { attrs: [['efficiency', '2.0']] }),
		);
		expect(text).toContain(
			'resource developers "Developers" {\n  efficiency 2.0\n  resource jack "Jack"\n  resource jj "Jill"\n}',
		);
	});

	it('adds nothing for an empty list', () => {
		const { members: _none, ...plain } = intent([]);
		expect(after(intent([]))).toBe(after(plain));
		expect(after(intent([]))).toContain('resource developers "Developers"\n');
	});

	it('nests under a parent group with the file indent', () => {
		const text = after(intent([{ name: 'Jack' }], { parent: 'team', index: 2, name: 'Dev' }));
		expect(text).toContain(
			'  resource bob "Bob"\n  resource dev "Dev" {\n    resource jack "Jack"\n  }\n}',
		);
		expect(tree(text)).toEqual(expect.arrayContaining(['dev<team', 'jack<dev']));
	});

	it('follows a tab-indented file and keeps CRLF breaks', () => {
		const tabs = 'project p "P" 2026-01-05 +1m\nresource g "G" {\n\tresource a "A"\n}\n';
		expect(after(intent([{ name: 'B' }], { parent: 'g', index: 1, name: 'Sub' }), tabs)).toBe(
			'project p "P" 2026-01-05 +1m\nresource g "G" {\n\tresource a "A"\n\tresource sub "Sub" {\n\t\tresource b "B"\n\t}\n}\n',
		);
		const crlf = tabs.replace(/\n/g, '\r\n');
		expect(after(intent([{ name: 'B' }], { parent: 'g', index: 1, name: 'Sub' }), crlf)).toBe(
			'project p "P" 2026-01-05 +1m\r\nresource g "G" {\r\n\tresource a "A"\r\n\tresource sub "Sub" {\r\n\t\tresource b "B"\r\n\t}\r\n}\r\n',
		);
	});

	it('slugs member ids around existing resources, the group and each other', () => {
		const text = after(
			intent([{ name: 'Ann' }, { name: 'Dev' }, { name: 'Dev' }], { name: 'Dev' }),
		);
		expect(text).toContain(
			'resource dev "Dev" {\n  resource ann_2 "Ann"\n  resource dev_2 "Dev"\n  resource dev_3 "Dev"\n}',
		);
		// A given member id is kept; the group's slug goes around it.
		expect(after(intent([{ name: 'Lead', id: 'dev' }], { name: 'Dev' }))).toContain(
			'resource dev_2 "Dev" {\n  resource dev "Lead"\n}',
		);
	});

	it('refuses given ids that collide or are not ids', () => {
		const add = (members: readonly NewMember[], x: Partial<Add> = {}): EditResult =>
			run(intent(members, x)).r;
		const bob = add([{ name: 'B', id: 'bob' }]);
		expect(status(bob)).toBe('refused:id-collision');
		expect(bob.status === 'refused' && PLAN.slice(bob.at[0]?.from, bob.at[0]?.to)).toBe(
			'resource bob "Bob"',
		);
		expect(status(add([{ name: 'J', id: 'dev' }], { id: 'dev' }))).toBe('refused:id-collision');
		expect(
			status(
				add([
					{ name: 'J', id: 'j' },
					{ name: 'K', id: 'j' },
				]),
			),
		).toBe('refused:id-collision');
		expect(status(add([{ name: 'J', id: 'a.b' }]))).toBe('refused:invalid-value');
	});

	it('refuses unsafe member names', () => {
		const add = (name: string): string => status(run(intent([{ name: 'Ok' }, { name }])).r);
		expect(add('x ${y}')).toBe('refused:unsafe-text');
		expect(add('x $(y)')).toBe('refused:unsafe-text');
		expect(add('a\nb')).toBe('refused:unsafe-text');
		expect(after(intent([{ name: 'Zoë "Z"' }]))).toContain('resource zoe_z "Zoë \\"Z\\""');
	});

	it('keeps the parent checks: a leaf that must stay one is refused', () => {
		// manager_is_group: cid names ann as manager
		expect(status(run(intent([{ name: 'J' }], { parent: 'ann', index: 0 })).r)).toBe(
			'refused:conflicting-attribute',
		);
	});
	it('writes the members into the included file that declares the parent group', () => {
		const files = {
			'plan.tjp':
				'project p "P" 2026-01-05 - 2026-03-27\ninclude "people.tji"\ntask t "T" {\n  effort 3d\n  allocate ann\n}\n',
			'people.tji': 'resource team "Team" {\n    resource ann "Ann"\n}\n',
		};
		const s = setup(files);
		const r = applyIntent(s.snap, s.index, intent([{ name: 'Jack' }], { parent: 'team' }));
		if (r.status !== 'edit') throw new Error(status(r));
		const out = textsAfter(s.snap, r);
		expect(out['plan.tjp'] ?? files['plan.tjp']).toBe(files['plan.tjp']);
		expect(out['people.tji']).toBe(
			'resource team "Team" {\n    resource ann "Ann"\n    resource developers "Developers" {\n        resource jack "Jack"\n    }\n}\n',
		);
		const again = setup({ ...files, ...out });
		expect(again.index.resources.get('jack')?.parent).toBe('developers');
		expect(again.index.resources.get('developers')?.parent).toBe('team');
	});
});
