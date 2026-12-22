// SPDX-License-Identifier: GPL-2.0-or-later
// Custom attribute values as the index reads them (custom-value.ts), for each type and each form.
import { describe, expect, it } from 'vitest';
import { setup } from '../edit/testing';
import type { CustomAttributeUse } from './types';

const DECLS =
	'reference Issue "Issue" text Team "Team" richtext About "About" number Points "Points" date Seen "Seen"';

const usesOf = (body: string, before = ''): readonly CustomAttributeUse[] =>
	setup(
		`${before}project p "P" 2026-01-05 +6m {\n  extend task { ${DECLS} }\n}\ntask a "A" {\n  ${body}\n}\n`,
	).index.customAttributeUses;

const valueOf = (body: string, before = ''): CustomAttributeUse['value'] => {
	const uses = usesOf(body, before);
	expect(uses).toHaveLength(1);
	return (uses[0] as CustomAttributeUse).value;
};

describe('the value of a custom attribute use', () => {
	it('reads a reference with and without its label', () => {
		expect(valueOf('Issue "https://x/1"')).toEqual({ type: 'reference', url: 'https://x/1' });
		expect(valueOf('Issue "https://x/1" { label "#1" }')).toEqual({
			type: 'reference',
			url: 'https://x/1',
			label: '#1',
		});
		expect(valueOf("Issue 'https://x/1' { # why\n label 'a \"b\"' }")).toEqual({
			type: 'reference',
			url: 'https://x/1',
			label: 'a "b"',
		});
		expect(valueOf('Issue "u" { }')).toEqual({ type: 'reference', url: 'u' });
	});

	it('takes the first of two labels, as TaskJuggler does', () => {
		expect(valueOf('Issue "u" { label "one" label "two" }')).toMatchObject({ label: 'one' });
	});

	it('reads the other types, numbers and dates as written', () => {
		expect(valueOf('Team "a \\"b\\""')).toEqual({ type: 'text', text: 'a "b"' });
		expect(valueOf('About "=== Hi ==="')).toEqual({ type: 'richtext', text: '=== Hi ===' });
		expect(valueOf('Points 5')).toEqual({ type: 'number', text: '5' });
		expect(valueOf('Points 2.5')).toEqual({ type: 'number', text: '2.5' });
		expect(valueOf('Seen 2026-03-02')).toEqual({ type: 'date', text: '2026-03-02' });
	});

	it('is null where a macro writes it, or it does not fit the declared type', () => {
		expect(valueOf('Issue "https://${host}/1"', 'macro host [x]\n')).toBeNull();
		expect(valueOf('Issue "u" { label "${n}" }', 'macro n [x]\n')).toBeNull();
		expect(valueOf('Issue 5')).toBeNull();
		expect(valueOf('Points "5"')).toBeNull();
		expect(valueOf('Team "a" { label "b" }')).toBeNull();
	});

	it('is null when nothing declares the attribute, and keeps the scenario prefix', () => {
		expect(usesOf('Other "x"')[0]).toMatchObject({ declared: false, value: null, scenario: null });
		expect(usesOf('plan:Team "x"')[0]).toMatchObject({
			scenario: 'plan',
			value: { type: 'text', text: 'x' },
		});
	});

	it('reads a person by the resource declaration, not the task one', () => {
		const { index } = setup(
			'project p "P" 2026-01-05 +6m {\n  extend task { number X "X" }\n  extend resource { text X "X" }\n}\nresource r "R" { X "login" }\ntask a "A" { X 3 }\n',
		);
		expect(index.customAttributeUses.map((u) => [u.scope, u.owner, u.value])).toEqual([
			['resource', 'r', { type: 'text', text: 'login' }],
			['task', 'a', { type: 'number', text: '3' }],
		]);
	});
});
