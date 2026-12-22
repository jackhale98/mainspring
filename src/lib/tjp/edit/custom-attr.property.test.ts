// SPDX-License-Identifier: GPL-2.0-or-later
// Properties of setCustomAttr on the golden plans and the T16 fixtures (phase-1.md 9.3, text only;
// custom-attr.engine.test.ts schedules results). For a random task or person, attribute and value, a
// chain of three edits (a first value with its declaration, another value, the removal), each of which
// - changes text only in the declaration, and in the project header when it declares (P1);
// - leaves no more error nodes than before (P2);
// - reads back as the value asked for, with every other statement as it was (P3);
// - is undone byte for byte (P6).
// Random text either makes that edit or is refused as `unsafe-text` or `invalid-value`.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import { createWorkspace } from '../../workspace/workspace';
import { buildIndex, type SymbolIndex } from '../index';
import { syntaxIssues } from '../tree';
import { applyIntent } from './apply';
import { linkCorpora } from './links-testing';
import { textsAfter } from './testing';
import type { CustomValue, EditIntent } from './types';

const CORPUS = linkCorpora();
const RUNS = Number(process.env['CUSTOM_RUNS'] ?? 150);
const SEED = Number(process.env['CUSTOM_SEED'] ?? process.env['FC_SEED'] ?? 854);
const ATTR = 'FcAttr';

type Set = Extract<EditIntent, { type: 'setCustomAttr' }>;
interface Plan {
	readonly snap: WorkspaceSnapshot;
	readonly index: SymbolIndex;
}

const text = fc.oneof(
	fc.string({ maxLength: 12 }),
	fc.constantFrom('#12', 'a "b"', "it's", 'x ] y', 'ä ü', '${x}', '$(X)', 'a\\', 'two\nlines'),
);
const url = fc.oneof(
	fc.webUrl({ withQueryParameters: true, withFragments: true }),
	fc.constantFrom('', 'a b', 'https://x/${y}'),
);
/** Two values of one type. */
const values: fc.Arbitrary<readonly [CustomValue, CustomValue]> = fc.oneof(
	...[
		fc.record({ type: fc.constant('reference' as const), url, label: text }),
		fc.record({ type: fc.constant('reference' as const), url }),
		fc.record({ type: fc.constant('text' as const), text }),
		fc.record({ type: fc.constant('number' as const), text: fc.nat(999).map(String) }),
		fc.record({
			type: fc.constant('date' as const),
			text: fc.constantFrom('2026-01-05', '2026-03-02', '2031-12-24'),
		}),
	].map((v) => fc.tuple(v, v) as fc.Arbitrary<readonly [CustomValue, CustomValue]>),
);

const errors = (s: WorkspaceSnapshot): number =>
	[...s.files.values()].reduce((n, f) => n + syntaxIssues(f.tree, f.text).length, 0);

/** Every statement of every task and person but the attribute's own, as text. */
function rest({ snap, index }: Plan): string[] {
	const out: string[] = [];
	for (const s of [...index.tasks.values(), ...index.resources.values()]) {
		out.push(s.id);
		for (const a of s.attrs) {
			const t = snap.files.get(a.statement.file)?.text;
			if (a.keyword !== ATTR) out.push(t?.sliceString(a.statement.from, a.statement.to) ?? '');
		}
	}
	return out;
}

/** The value as the index reads it back: an empty label is none. */
const read = (v: CustomValue): CustomValue =>
	v.type === 'reference' && !v.label ? { type: v.type, url: v.url } : v;

/** Applies one intent, checks P1, P2, P3 and P6, and gives the plan after it or the reason. */
function step(p: Plan, intent: Set): Plan | string {
	const r = applyIntent(p.snap, p.index, intent);
	if (r.status !== 'edit') return r.reason;
	const sym = (intent.kind === 'task' ? p.index.tasks : p.index.resources).get(intent.id);
	const blocks = [sym?.decl.block, ...(intent.declare ? [p.index.project?.decl.block] : [])];
	for (const [file, cs] of Object.entries(r.edit.changes)) {
		const before = p.snap.files.get(file)?.text;
		if (!before) throw new Error(file);
		cs.iterChanges((from, to) => {
			// A declaration without a body gets its braces at the end of its line.
			const home = blocks.some(
				(b) => b?.file === file && b.from <= from && to <= before.lineAt(b.to).to + 2,
			);
			const included = p.snap.files.get(file)?.top === 'project';
			expect(home || (included && intent.declare !== undefined)).toBe(true);
		});
		expect(r.edit.inverse[file]?.apply(cs.apply(before)).toString()).toBe(before.toString());
	}
	const files = textsAfter(p.snap, r);
	const snap = createWorkspace({ entry: p.snap.entry, files }).snapshot();
	const next = { snap, index: buildIndex(snap, undefined, { cache: null }) };
	expect(errors(snap)).toBeLessThanOrEqual(errors(p.snap));
	expect(rest(next)).toEqual(rest(p));
	const uses = next.index.customAttributeUses.filter((u) => u.name === ATTR);
	expect(uses.map((u) => [u.scope, u.owner, u.value])).toEqual(
		intent.value ? [[intent.kind, intent.id, read(intent.value)]] : [],
	);
	expect(next.index.customAttributes.filter((a) => a.id === ATTR)).toHaveLength(1);
	return next;
}

describe('setCustomAttr on the corpora', () => {
	it('sets, changes and removes: local, invertible, still parses, reads back', () => {
		const counts = new Map<string, number>();
		const count = (r: Plan | string): void => {
			const k = typeof r === 'string' ? r : 'edit';
			counts.set(k, (counts.get(k) ?? 0) + 1);
		};
		fc.assert(
			fc.property(
				fc.integer({ min: 0, max: CORPUS.length - 1 }),
				fc.boolean(),
				fc.nat(),
				values,
				(i, person, n, [first, second]) => {
					const c = CORPUS[i];
					if (!c) return;
					const kind = person && c.resources.length > 0 ? 'resource' : 'task';
					const ids = kind === 'task' ? c.tasks : c.resources;
					const intent = {
						type: 'setCustomAttr',
						kind,
						id: ids[n % ids.length] as string,
						attr: ATTR,
					} as const;
					const declare = { id: ATTR, name: 'Fc "attr"', type: first.type };
					const a = step(c, { ...intent, value: first, declare });
					count(a);
					// Only text that is wrong already is refused as a syntax error.
					if (a === 'syntax-error') expect(errors(c.snap)).toBeGreaterThan(0);
					if (typeof a === 'string') return;
					const b = step(a, { ...intent, value: second });
					count(b);
					const removed = step(typeof b === 'string' ? a : b, { ...intent, value: null });
					expect(typeof removed).toBe('object');
				},
			),
			{ numRuns: RUNS, seed: SEED },
		);
		expect(counts.get('edit') ?? 0).toBeGreaterThan(RUNS / 2);
		const known = ['edit', 'already-set', 'unsafe-text', 'invalid-value'];
		// Plans whose header, or target, macros write, or that read a file twice.
		known.push(
			'text-only',
			'macro-in-body',
			'unknown-target',
			'syntax-error',
			'shared-declaration',
		);
		expect([...counts.keys()].filter((k) => !known.includes(k))).toEqual([]);
	});
});
