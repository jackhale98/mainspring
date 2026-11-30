// SPDX-License-Identifier: GPL-2.0-or-later
// Properties of addInclude on the golden plans and the T16 fixtures (phase-1.md 9.3, text only;
// include-add.engine.test.ts schedules the results): for a file added with `Workspace.addFile`
// under a random folder, with random text, and a random kind,
// - the edit is one insertion in the entry, inside its declared target, of `include "<name>"`
//   whose name resolves to the file; the inverse restores the entry byte for byte (P1, P6);
// - the new text has no more error nodes than the old (P2);
// - the include graph then reaches the file, and asking again is the no-op `already-set` (P3).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { notIncluded } from '../../workspace/includes';
import { resolveIncludePath, pathLookup } from '../../workspace/paths';
import { createWorkspace } from '../../workspace/workspace';
import { buildIndex } from '../index';
import { syntaxIssues } from '../tree';
import { applyEdit, applyIntent } from './apply';
import { linkCorpora } from './links-testing';
import type { IncludeKind } from './types';

const CORPUS = linkCorpora();
const RUNS = Number(process.env['INCLUDE_RUNS'] ?? 120);
const SEED = Number(process.env['INCLUDE_SEED'] ?? process.env['FC_SEED'] ?? 2111);

describe('addInclude on the corpora', () => {
	it('one insertion, invertible, still parses, reaches the file', () => {
		const counts = new Map<string, number>();
		fc.assert(
			fc.property(
				fc.integer({ min: 0, max: CORPUS.length - 1 }),
				fc.constantFrom<IncludeKind>('people', 'tasks'),
				fc.constantFrom('', 'parts/', 'x/y/', 'Ä b/'),
				fc.constantFrom('', '\n', 'resource fc_r "R"\n', 'task fc_t "T"\r\n'),
				(i, kind, folder, text) => {
					const c = CORPUS[i];
					if (!c) return;
					const entry = c.snap.entry;
					const files = Object.fromEntries(
						[...c.snap.files].map(([p, f]) => [p, f.text.toString()]),
					);
					const ws = createWorkspace({ entry, files });
					const file = `${folder}mainspring-new.tji`;
					if (ws.addFile(file, text) !== 'added') return;
					const snap = ws.snapshot();
					const index = buildIndex(snap, undefined, { cache: null });
					const r = applyIntent(snap, index, { type: 'addInclude', file, kind });
					const why = r.status === 'edit' ? 'edit' : r.reason;
					counts.set(why, (counts.get(why) ?? 0) + 1);
					if (r.status !== 'edit') return;
					expect(Object.keys(r.edit.changes)).toEqual([entry]);
					const cs = r.edit.changes[entry];
					const base = snap.files.get(entry);
					if (!cs || !base) throw new Error('no change');
					const inserted: string[] = [];
					cs.iterChanges((from, to, _a, _b, ins) => {
						expect(to).toBe(from);
						const t = r.edit.targets[entry] ?? [];
						expect(t.some((x) => x.from <= from && to <= x.to)).toBe(true);
						inserted.push(ins.toString());
					});
					expect(inserted).toHaveLength(1);
					const name = /include "((?:[^"\\]|\\.)*)"/.exec(inserted[0] ?? '')?.[1];
					expect(name && resolveIncludePath(entry, name, pathLookup(snap.files.keys()))).toEqual({
						ok: true,
						path: file,
					});
					expect(r.edit.inverse[entry]?.apply(cs.apply(base.text)).toString()).toBe(
						base.text.toString(),
					);
					const errors = (s: typeof snap): number =>
						[...s.files.values()].reduce((n, f) => n + syntaxIssues(f.tree, f.text).length, 0);
					expect(applyEdit(ws, r.edit)).not.toBe('stale');
					const after = ws.snapshot();
					expect(errors(after), `${c.name} ${kind} ${file}`).toBeLessThanOrEqual(errors(snap));
					expect(notIncluded(after).files).not.toContain(file);
					const again = applyIntent(after, buildIndex(after, undefined, { cache: null }), {
						type: 'addInclude',
						file,
						kind,
					});
					expect(again).toEqual({ status: 'noop', reason: 'already-set' });
				},
			),
			{ numRuns: RUNS, seed: SEED },
		);
		console.log(`addInclude: ${JSON.stringify(Object.fromEntries(counts))}`);
		expect(counts.get('edit') ?? 0).toBeGreaterThanOrEqual(RUNS / 2);
	}, 180_000);
});
