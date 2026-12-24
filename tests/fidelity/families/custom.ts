// SPDX-License-Identifier: GPL-2.0-or-later
// setCustomAttr (phase-5.md 5.4): a custom attribute of a task or a person, on plans that do not declare
// it yet, so an edit changes two places: one insertion in the declaration, before any child of it, and
// one in the project header (or a file included there) with the `extend` line. Changing and removing a
// value that is there is covered by src/lib/tjp/edit/custom-attr.property.test.ts.
import type { CustomDecl, CustomValue, EditIntent } from '../../../src/lib/tjp/edit/types';
import { lineEndOf, type Facts, type PropSem, type Rg, type TaskF } from '../gen/facts';
import type { Rng } from '../gen/rng';
import type { Change, Drawn, Family } from './types';

type Set = Extract<EditIntent, { type: 'setCustomAttr' }>;

const ATTR = 'FidelityLink';
const VALUES: readonly CustomValue[] = [
	{ type: 'reference', url: 'https://example.org/i/12', label: '#12' },
	{ type: 'reference', url: 'https://example.org/i/12' },
	{ type: 'text', text: 'a "quoted" word' },
	{ type: 'number', text: '5' },
	{ type: 'date', text: '2026-03-02' },
];
const DECLARED = /^\s*(\{\s*)?(extend (task|resource) \{\s*)?\w+ FidelityLink "Link"[\s}]*$/;

/** A value as the oracle reads it: the statement's text after the keyword (`normValue`). */
export function customText(v: CustomValue): string {
	if (v.type !== 'reference') return v.text;
	return v.label ? `"${v.url}" { label "${v.label}" }` : v.url;
}

function draw(f: Facts, rng: Rng): Drawn | null {
	const kind = f.resTree.length > 0 && rng.chance(0.4) ? 'resource' : 'task';
	const t = rng.pick(kind === 'task' ? f.tasks : f.resTree);
	if (!t) return null;
	const base = { type: 'setCustomAttr', kind, id: t.id, attr: ATTR } as const;
	const value = rng.pick(VALUES);
	const written = ['text-only', 'macro-in-body', 'unknown-target'];
	if (rng.chance(0.1))
		return { intent: { ...base, value }, mustRefuse: ['undeclared-attribute', ...written] };
	const declare: CustomDecl = { id: ATTR, name: 'Link', type: value.type };
	if (rng.chance(0.1)) {
		const unsafe: CustomValue = { type: 'text', text: 'cost ${x}' };
		return {
			intent: { ...base, value: unsafe, declare: { ...declare, type: 'text' } },
			mustRefuse: ['unsafe-text', ...written],
		};
	}
	return { intent: { ...base, value, declare } };
}

const holds = (r: Rg, c: Change): boolean => r.file === c.file && r.from <= c.from && c.to <= r.to;

/** From the declaration's `{` to its first statement of another kind; its line's end without a body. */
function leading(f: Facts, t: TaskF): Rg {
	const text = f.texts[t.block.file] ?? '';
	if (!t.body) return { file: t.block.file, from: t.block.to, to: lineEndOf(text, t.block.to) + 2 };
	// By its text: in a plan of the corpus the element of a custom attribute has no keyword.
	const first = t.body.elems.find((e) => !/^[A-Z]/.test(text.slice(e.from, e.to)));
	return { file: t.body.file, from: t.body.open, to: first ? first.from : t.body.close };
}

function allowed(i: Set, f: Facts, c: Change): boolean {
	const t = (i.kind === 'task' ? f.byId : f.resById).get(i.id);
	if (!t || !f.project) return false;
	if (c.insert.includes(' "Link"')) {
		const p = f.project.block;
		const text = f.texts[p.file] ?? '';
		const header = { ...p, to: lineEndOf(text, p.to) + 2 };
		return DECLARED.test(c.insert) && (holds(header, c) || !(f.topElems[c.file] ?? []).length);
	}
	return holds(leading(f, t), c);
}

export const customFamily: Family = {
	name: 'custom',
	types: ['setCustomAttr'],
	draw: (_type, f, _sem, rng, aim) => (aim ? null : draw(f, rng)),
	region: (intent, f) => (c) => intent.type === 'setCustomAttr' && allowed(intent, f, c),
	expect(sem, _f, intent) {
		const out = structuredClone(sem);
		if (intent.type !== 'setCustomAttr' || !intent.value) return out;
		const list: PropSem[] = intent.kind === 'task' ? out.tasks : out.resources;
		const item = list.find((x) => x.id === intent.id);
		if (item) item.attrs[intent.attr] = [customText(intent.value)];
		return out;
	},
};
