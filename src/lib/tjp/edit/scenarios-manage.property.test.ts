// SPDX-License-Identifier: GPL-2.0-or-later
// Properties of deleteScenario and renameScenario on the golden plans and the T16 fixtures (text only;
// scenarios-manage.engine.test.ts schedules results):
// - addScenario, random edits in the new scenario, then deleteScenario give the text back, with the top
//   declaration addScenario wrote where the plan had none, and maybe without the braces of an empty body;
// - deleting a scenario of the plan takes away its statements only: every other statement is as it was, in
//   order, nothing names the scenario any more, and no syntax error is new;
// - renaming changes the name only. Each edit is undone byte for byte.
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createWorkspace, type WorkspaceSnapshot } from '../../workspace/workspace';
import { buildIndex, type SymbolIndex } from '../index';
import { syntaxIssues } from '../tree';
import { applyIntent } from './apply';
import './bookings';
import { linkCorpora } from './links-testing';
import { scenarioUses } from './scenario-uses';
import './scenarios-manage';
import { textsAfter } from './testing';
import type { EditIntent, EditResult, TaskAttr } from './types';

vi.setConfig({ testTimeout: 120_000 });
const SEED = process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };
const RUNS = { numRuns: Number(process.env['SCENARIO_RUNS'] ?? 150), ...SEED };
const CORPUS = linkCorpora().filter((c) => c.tasks.length < 400);

interface Plan {
	readonly snap: WorkspaceSnapshot;
	readonly index: SymbolIndex;
}
type Texts = Record<string, string>;
const textsOf = ({ snap }: Plan): Texts =>
	Object.fromEntries([...snap.files].map(([k, f]) => [k, f.text.toString()]));
const errors = ({ snap }: Plan): number =>
	[...snap.files.values()].reduce((n, f) => n + syntaxIssues(f.tree, f.text).length, 0);

/** The plan after an edit, checked to have no new syntax error and to be undone byte for byte. */
function next(p: Plan, r: EditResult): Plan {
	if (r.status !== 'edit') throw new Error(r.reason);
	for (const [file, cs] of Object.entries(r.edit.changes)) {
		const text = p.snap.files.get(file)?.text;
		if (!text) throw new Error(file);
		expect(r.edit.inverse[file]?.apply(cs.apply(text)).toString()).toBe(text.toString());
	}
	const files = textsAfter(p.snap, r);
	const snap = createWorkspace({ entry: p.snap.entry, files }).snapshot();
	const then = { snap, index: buildIndex(snap) };
	expect(errors(then)).toBeLessThanOrEqual(errors(p));
	return then;
}
const run = (p: Plan, i: EditIntent): EditResult => applyIntent(p.snap, p.index, i);

const VALUES: ReadonlyArray<readonly [TaskAttr, string]> = [
	['effort', '3d'],
	['length', '2d'],
	['duration', '4d'],
	['start', '2026-01-13'],
	['end', '2026-02-20'],
	['complete', '40'],
	['priority', '700'],
];
/** The files with the top declaration addScenario wrote, which stays, and without the rest of the edit. */
function declaredTop({ snap }: Plan, added: Extract<EditResult, { status: 'edit' }>): Texts {
	const out: Texts = {};
	for (const [k, cs] of Object.entries(added.edit.changes)) {
		let [text, at] = ['', 0];
		const was = snap.files.get(k)?.text.toString() ?? '';
		cs.iterChanges((from, _to, _fromB, _toB, insert) => {
			const x = insert.toString();
			if (/fresh:\s*booking/.test(x)) return;
			text += was.slice(at, from) + x.replace(' { scenario fresh "Fresh" }', '');
			at = from;
		});
		out[k] = text + was.slice(at);
	}
	return out;
}
const EMPTY = /[ \t]*\{\s*\}/g;

it('a scenario added, edited and deleted leaves the text as it was', () => {
	const seen = { edits: 0, exact: 0, plans: new Set<string>(), refused: new Set<string>() };
	fc.assert(
		fc.property(
			fc.nat(CORPUS.length - 1),
			fc.nat(),
			fc.array(fc.tuple(fc.nat(), fc.constantFrom(...VALUES)), { minLength: 1, maxLength: 8 }),
			(at, up, edits) => {
				const c = CORPUS[at];
				if (!c) return;
				const ids = c.index.scenarios.map((s) => s.id);
				const parent = ids[up % Math.max(1, ids.length)] ?? 'plan';
				const id = 'fresh';
				const added = run(c, { type: 'addScenario', id, name: 'Fresh', parent });
				if (added.status !== 'edit') return;
				let now = next(c, added);
				for (const [n, [attr, value]] of edits) {
					const task = c.tasks[n % c.tasks.length] ?? '';
					const r = run(now, { type: 'setAttr', task, attr, value, scenario: id });
					if (r.status !== 'edit') continue;
					now = next(now, r);
					seen.edits++;
				}
				const r = run(now, { type: 'deleteScenario', id });
				if (r.status === 'refused') {
					seen.refused.add(r.reason);
					return;
				}
				const then = textsOf(next(now, r));
				const was = textsOf(c);
				if (ids.length === 0) Object.assign(was, declaredTop(c, added));
				const bare = (t: Texts): Texts =>
					Object.fromEntries(Object.entries(t).map(([k, x]) => [k, x.replace(EMPTY, '')]));
				if (Object.values(was).some((x) => EMPTY.test(x))) expect(bare(then)).toEqual(bare(was));
				else {
					expect(then).toEqual(was);
					seen.exact++;
				}
				seen.plans.add(c.name);
			},
		),
		RUNS,
	);
	expect(seen.edits).toBeGreaterThan(100);
	expect(seen.exact).toBeGreaterThan(20);
	expect(seen.plans.size).toBeGreaterThan(15);
	// In a file read twice.
	expect([...seen.refused].filter((x) => x !== 'shared-declaration')).toEqual([]);
});

describe('the scenarios of the plans', () => {
	const all = CORPUS.flatMap((c) => c.index.scenarios.map((s) => [c.name, s.id, c] as const));
	/** Every statement of the tasks and people that is not of `id`. */
	const others = ({ snap, index }: Plan, id: string): string[] =>
		[...index.tasks.values(), ...index.resources.values()].flatMap((s) =>
			s.attrs
				.filter((a) => a.scenario !== id)
				.map((a) => {
					const { file, from, to } = a.statement;
					return `${s.id} ${snap.files.get(file)?.text.sliceString(from, to)}`;
				}),
		);

	it.each(all)('%s, %s: is deleted whole, or refused; renamed by its name only', (_n, id, c) => {
		const s = c.index.scenarios.find((x) => x.id === id);
		const named = next(c, run(c, { type: 'renameScenario', id, name: 'Other "x"' }));
		expect(named.index.scenarios.map((x) => (x.id === id ? s?.name : x.name))).toEqual(
			c.index.scenarios.map((x) => x.name),
		);
		expect(others(named, '')).toEqual(others(c, ''));
		const r = run(c, { type: 'deleteScenario', id });
		if (r.status !== 'edit') {
			expect(r).toMatchObject({ status: 'refused' });
			return;
		}
		const then = next(c, r);
		expect(then.index.scenarios.map((x) => x.id)).toEqual(
			c.index.scenarios.map((x) => x.id).filter((x) => x !== id),
		);
		expect(others(then, id)).toEqual(others(c, id));
		const { own, lists, ...left } = scenarioUses(
			{ ws: then.snap, index: then.index, opts: {} },
			id,
		);
		expect([own, lists, ...Object.values(left)].flat()).toEqual([]);
	});

	it('some can go', () => {
		const gone = all.filter(
			([, id, c]) => run(c, { type: 'deleteScenario', id }).status === 'edit',
		);
		expect(gone.length).toBeGreaterThan(3);
	});
});
