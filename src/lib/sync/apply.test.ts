// SPDX-License-Identifier: GPL-2.0-or-later
// Applying the provider's text (apply.ts; sync/types.ts "Applying remote text"; 18.8): one
// labelled undo step for the changed files, added files through addFile outside it, stale when the
// text moved, all or nothing on a path that differs only by case, nothing for equal text.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createHistory } from '../workspace/history';
import { createWorkspace } from '../workspace/workspace';
import { applyTexts, spanChange } from './apply';

const seed = () =>
	createWorkspace({
		entry: 'plan.tjp',
		files: {
			'plan.tjp': 'project p "P" 2027-01-04 +1m\ntask a "A" {\n  effort 1d\n}\n',
			'people.tji': 'resource r "R"\n',
		},
	});

describe('spanChange', () => {
	it('replaces exactly the span between the common ends', () => {
		fc.assert(
			fc.property(fc.string(), fc.string(), (a, b) => {
				const c = spanChange(a, b);
				expect(a.slice(0, c.from) + c.insert + a.slice(c.to)).toBe(b);
				expect(c.from).toBeLessThanOrEqual(c.to);
			}),
		);
		expect(spanChange('effort 1d', 'effort 2d')).toEqual({ from: 7, to: 8, insert: '2' });
	});
});

describe('applyTexts', () => {
	it('applies every changed file as one labelled undo step and adds new files outside it', () => {
		const ws = seed();
		const h = createHistory(ws);
		const from = ws.snapshot();
		const target = new Map([
			[
				'plan.tjp',
				from.files.get('plan.tjp')!.text.toString().replace('1d', '3d') + 'include "n.tji"\n',
			],
			['people.tji', 'resource r "R"\nresource s "S"\n'],
			['n.tji', 'task n "N"\n'],
		]);
		const r = applyTexts(ws, from, target, 'Merged changes from GitHub');
		expect(r).toMatchObject({ kind: 'applied', added: ['n.tji'] });
		expect(h.undoItems()).toHaveLength(1);
		expect(h.top()?.label).toBe('Merged changes from GitHub');
		h.undo();
		expect(ws.texts()['plan.tjp']).toBe(from.files.get('plan.tjp')!.text.toString());
		expect(ws.texts()['people.tji']).toBe('resource r "R"\n');
		expect(ws.texts()['n.tji']).toBe('task n "N"\n');
		h.dispose();
	});

	it('is no undo step without a label', () => {
		const ws = seed();
		const h = createHistory(ws);
		const target = new Map([['people.tji', 'resource s "S"\n']]);
		expect(applyTexts(ws, ws.snapshot(), target, null)).toMatchObject({ kind: 'applied' });
		expect(ws.texts()['people.tji']).toBe('resource s "S"\n');
		expect(h.canUndo).toBe(false);
		h.dispose();
	});

	it('is stale when the text moved since, adding nothing', () => {
		const ws = seed();
		const from = ws.snapshot();
		const s = ws.state('people.tji');
		ws.commit('people.tji', s.update({ changes: { from: 0, insert: '#\n' } }), 'typing');
		expect(applyTexts(ws, from, new Map([['n.tji', '']]), 'x')).toEqual({ kind: 'stale' });
		expect(ws.snapshot().files.has('n.tji')).toBe(false);
	});

	it('refuses paths that differ from a file only by case, with nothing changed', () => {
		const ws = seed();
		const from = ws.snapshot();
		const target = new Map([
			['plan.tjp', 'changed\n'],
			['People.tji', 'resource o "O"\n'],
		]);
		expect(applyTexts(ws, from, target, 'x')).toEqual({ kind: 'clash', paths: ['People.tji'] });
		expect(ws.snapshot().version).toBe(from.version);
	});

	it('applies nothing for the same text (no empty step)', () => {
		const ws = seed();
		const h = createHistory(ws);
		const from = ws.snapshot();
		expect(applyTexts(ws, from, new Map(Object.entries(ws.texts())), 'x')).toEqual({
			kind: 'unchanged',
		});
		expect(h.canUndo).toBe(false);
		h.dispose();
	});
});
