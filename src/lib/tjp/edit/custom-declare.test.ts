// SPDX-License-Identifier: GPL-2.0-or-later
// Declaring custom attributes in the project header (custom-declare.ts), through setCustomAttr: where
// the `extend` line goes, and the headers that refuse it. custom-attr.engine.test.ts schedules them.
import { describe, expect, it } from 'vitest';
import { applyIntent } from './apply';
import { customDeclared, declareCustom } from './custom-declare';
import { setup, textsAfter } from './testing';
import type { CustomDecl } from './types';

const ISSUE: CustomDecl = { id: 'Issue', name: 'Issue', type: 'reference' };
const LINE = 'extend task { reference Issue "Issue" }';
const HEAD = 'project p "P" 2026-01-05 +6m';

/** Every file after a first link on task `a`, or the reason it was refused. */
function linked(
	files: Record<string, string> | string,
	declare: CustomDecl = ISSUE,
): Record<string, string> | string {
	const s = setup(files);
	const r = applyIntent(s.snap, s.index, {
		type: 'setCustomAttr',
		kind: 'task',
		id: 'a',
		attr: 'Issue',
		value: { type: 'reference', url: 'https://x/1' },
		declare,
	});
	return r.status === 'edit' ? textsAfter(s.snap, r) : r.reason;
}
/** The header after it, for a plan of one file. */
function header(head: string, before = ''): string {
	const r = linked(`${before}${head}\ntask a "A"\n`);
	const text = typeof r === 'string' ? r : (r['plan.tjp'] as string);
	return text.replace(before, '').replace(/\ntask a[^]*/, '');
}

describe('declareCustom', () => {
	it('gives a header without a body one, also behind a comment', () => {
		expect(header(HEAD)).toBe(`${HEAD} {\n  ${LINE}\n}`);
		expect(header(`${HEAD} # c`)).toBe(`${HEAD} { # c\n  ${LINE}\n}`);
	});

	it('goes at the end of a body, in its indentation', () => {
		expect(header(`${HEAD} {\n\ttimezone "UTC"\n}`)).toBe(
			`${HEAD} {\n\ttimezone "UTC"\n\t${LINE}\n}`,
		);
		expect(header(`${HEAD} { timezone "UTC" }`)).toBe(`${HEAD} { timezone "UTC" ${LINE} }`);
	});

	it('joins an extend of the same kind', () => {
		expect(header(`${HEAD} {\n  extend task { text X "X" }\n  now 2026-01-06\n}`)).toBe(
			`${HEAD} {\n  extend task { text X "X" reference Issue "Issue" }\n  now 2026-01-06\n}`,
		);
		expect(header(`${HEAD} {\n  extend task {\n    text X "X"\n  }\n}`)).toBe(
			`${HEAD} {\n  extend task {\n    text X "X"\n    reference Issue "Issue"\n  }\n}`,
		);
	});

	it('goes after an extend of the other kind', () => {
		expect(header(`${HEAD} {\n  extend resource { text X "X" }\n  now 2026-01-06\n}`)).toBe(
			`${HEAD} {\n  extend resource { text X "X" }\n  ${LINE}\n  now 2026-01-06\n}`,
		);
	});

	it('writes nothing when the attribute is declared', () => {
		const h = `${HEAD} {\n  extend task { reference Issue "Ticket" }\n}`;
		expect(header(h)).toBe(h);
	});

	it('joins an extend in a file the header includes', () => {
		expect(
			linked({
				'plan.tjp': `${HEAD} {\n  include "h.tji"\n}\ntask a "A"\n`,
				'h.tji': 'extend task {\n\ttext X "X"\n}\n',
			}),
		).toMatchObject({ 'h.tji': 'extend task {\n\ttext X "X"\n\treference Issue "Issue"\n}\n' });
	});

	it('keeps CRLF line ends', () => {
		expect(header(`${HEAD} {\r\n  timezone "UTC"\r\n}`)).toBe(
			`${HEAD} {\r\n  timezone "UTC"\r\n  ${LINE}\r\n}`,
		);
	});

	it('refuses another type, and an attribute with a value for each scenario', () => {
		expect(header(`${HEAD} {\n  extend task { text Issue "I" }\n}`)).toBe('declared-otherwise');
		expect(header(`${HEAD} {\n  extend task { reference Issue "I" { scenariospecific } }\n}`)).toBe(
			'declared-otherwise',
		);
	});

	it('refuses where a macro may declare it, and not where it cannot', () => {
		const inHeader = `${HEAD} {\n  \${x}\n}`;
		const inExtend = `${HEAD} {\n  extend task { \${x} }\n}`;
		expect(header(inHeader)).toBe('macro-in-body');
		expect(header(inHeader, `macro x [ ${LINE} ]\n`)).toBe('macro-in-body');
		expect(header(inExtend, 'macro x [ reference Issue "I" ]\n')).toBe('macro-in-body');
		expect(header(inHeader, 'macro x [ now 2026-01-06 ]\n')).toBe(
			`${HEAD} {\n  \${x}\n  ${LINE}\n}`,
		);
	});

	it('refuses where the declaration may stand behind a macro', () => {
		const lib = { 'lib/f.tji': `${LINE}\n` };
		const plan = (h: string, m: string): Record<string, string> => ({
			...lib,
			'plan.tjp': `${m}\n${HEAD} {\n  ${h}\n}\ntask a "A"\n`,
		});
		expect(linked(plan('include "${dir}/f.tji"', 'macro dir [lib]'))).toBe('text-only');
		expect(linked(plan('${hh}', 'macro hh [ include "lib/f.tji" ]'))).toBe('macro-in-body');
		expect(linked(plan('extend task { ${ref} Issue "I" }', 'macro ref [reference]'))).toBe(
			'macro-in-body',
		);
		expect(linked(plan('${e} task { reference Issue "I" }', 'macro e [extend]'))).toBe(
			'macro-in-body',
		);
		// Outside the header it cannot.
		expect(
			linked({
				'plan.tjp': `macro d [lib]\n${HEAD}\ntask a "A"\ninclude "\${d}/t.tji"\n`,
				'lib/t.tji': 'task b "B"\n',
			}),
		).toMatchObject({ 'plan.tjp': expect.stringContaining(LINE) as string });
		expect(
			linked(plan('extend task { reference Issue "I" ${o} }', 'macro o [{ scenariospecific }]')),
		).toBe('declared-otherwise');
	});

	it('refuses a header a macro writes, and a plan without one', () => {
		expect(header('project p "P" ${x} +6m', 'macro x [2026-01-05]\n')).toBe('text-only');
		expect(linked('task a "A"\n')).toBe('unknown-target');
	});

	it('refuses an id TaskJuggler would not take, and an unsafe name', () => {
		const s = setup(`${HEAD}\n`);
		const of = (d: Partial<CustomDecl>): unknown =>
			declareCustom(s.ctx, 'task', [{ ...ISSUE, ...d }]);
		expect(of({ id: 'issue' })).toMatchObject({ reason: 'invalid-value' });
		expect(of({ id: 'My-Issue' })).toMatchObject({ reason: 'invalid-value' });
		expect(of({ name: 'a ${b}' })).toMatchObject({ reason: 'unsafe-text' });
	});

	it('puts several on lines of their own', () => {
		const s = setup(`${HEAD}\n`);
		const ops = declareCustom(s.ctx, 'resource', [ISSUE, { id: 'Team', name: 'T', type: 'text' }]);
		expect(ops).toMatchObject([
			{
				insert: ' {\n  extend resource {\n    reference Issue "Issue"\n    text Team "T"\n  }\n}',
			},
		]);
	});
});

describe('customDeclared', () => {
	it('looks at one kind only', () => {
		const s = setup(`${HEAD} {\n  extend resource { text X "X" }\n}\n`);
		expect(customDeclared(s.ctx, 'resource', 'X', 'text')).toBe(true);
		expect(customDeclared(s.ctx, 'resource', 'X', null)).toBe(true);
		expect(customDeclared(s.ctx, 'task', 'X', 'text')).toBe(false);
	});
});
