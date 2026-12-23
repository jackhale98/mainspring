// SPDX-License-Identifier: GPL-2.0-or-later
// Any change of any task, in any scenario, one after another (text only; scenarios.engine.test.ts
// schedules them, and tests/fidelity draws them on whole plans). Each edit
// - changes the task's own text only, and leaves the rest of its statements as they were, in order;
// - writes the value where nothing read later takes it back;
// - leaves no syntax error, and is undone byte for byte.
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createWorkspace } from '../../workspace/workspace';
import type { SymbolIndex } from '../index';
import { syntaxIssues } from '../tree';
import { applyEdit, applyIntent, undoEdit } from './apply';
import { anyEdits, change, planOf } from './task-attrs-scenario-testing';
import { setupWorkspace } from './testing';

const SEED = process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };
const SIZES = ['effort', 'length', 'duration'];

/** The statements of `a` as `scenario:keyword value`, without those `gone` says. */
const statements = (i: SymbolIndex, text: string, gone: (s: string) => boolean): string[] =>
	(i.tasks.get('a')?.attrs ?? [])
		.map((a) => text.slice(a.statement.from, a.statement.to))
		.filter((s) => !gone(s));

vi.setConfig({ testTimeout: 60_000 });

describe('edits per scenario', () => {
	it('change one statement of one scenario, and can be undone', () => {
		let edits = 0;
		fc.assert(
			fc.property(anyEdits, ({ body, changes }) => {
				const ws = createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': planOf(body) } });
				for (const c of changes) {
					const s = setupWorkspace(ws);
					const before = s.file().text.toString();
					const r = applyIntent(s.snap, s.index, change(c));
					if (r.status !== 'edit') continue;
					edits++;
					const applied = applyEdit(ws, r.edit);
					if (applied === 'stale') throw new Error(applied);
					const now = setupWorkspace(ws);
					const after = now.file().text.toString();
					expect(syntaxIssues(now.file().tree, now.file().text)).toEqual([]);
					const [, prefix = '', attr = ''] = /^(\w+:)?(\w+)/.exec(c) ?? [];
					const sizing = SIZES.includes(attr) && c !== prefix + attr;
					const family = sizing ? SIZES : [attr];
					const mine = (x: string): boolean =>
						family.some((k) => x === prefix + k || x.startsWith(`${prefix + k} `));
					expect(statements(now.index, after, mine)).toEqual(statements(s.index, before, mine));
					const own = statements(now.index, after, (x) => !mine(x));
					expect(own).toEqual(c === prefix + attr ? [] : [c]);
					const head = before.indexOf('task a');
					expect(after.slice(0, head)).toBe(before.slice(0, head));
					// In a plan that was in order, all statements still count: upper scenarios come first.
					const read = (i: SymbolIndex, t: string): boolean => {
						const all = statements(i, t, () => false).map((x) => /^(\w+:)?(\w+)/.exec(x) ?? []);
						const ranks = all
							.filter(([, , k = '']) =>
								(sizing
									? [...SIZES, 'milestone']
									: [attr, ...(attr === 'start' || attr === 'end' ? ['period'] : [])]
								).includes(k),
							)
							.map(([, p = '']) => ['', 'actual:', 'late:'].indexOf(p));
						return ranks.every((n, i) => i === 0 || n >= (ranks[i - 1] ?? 0));
					};
					if (prefix && read(s.index, before)) expect(read(now.index, after), after).toBe(true);
					const undo = undoEdit(applied, now.snap);
					if (!undo) throw new Error('no inverse');
					ws.apply(undo);
					expect(setupWorkspace(ws).file().text.toString()).toBe(before);
					// On with the edited text.
					const again = applyIntent(ws.snapshot(), setupWorkspace(ws).index, change(c));
					if (again.status !== 'edit') throw new Error(again.reason);
					applyEdit(ws, again.edit);
				}
			}),
			{ numRuns: Number(process.env['SCENARIO_RUNS'] ?? 300), ...SEED },
		);
		expect(edits).toBeGreaterThan(50);
	});
});
