// SPDX-License-Identifier: GPL-2.0-or-later
// Several intents as one edit (batch.ts): on plans written here, and on the golden plans, where a batch
// must give the text the same steps give one after another, and be undone byte for byte.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createTimeZoneHost } from '../../../engine/timezone';
import { createWorkspace, type Workspace, type WorkspaceSnapshot } from '../../workspace/workspace';
import { buildIndex, type SymbolIndex } from '../index';
import { applyEdit, applyIntent, undoEdit } from './apply';
import './batch';
import './bookings';
import { linkCorpora } from './links-testing';
import { textsAfter } from './testing';
import type { BatchIntent, EditIntent, EditOptions, EditResult } from './types';

const ZONES = createTimeZoneHost();
const indexOf = (snap: WorkspaceSnapshot): SymbolIndex =>
	buildIndex(snap, undefined, { cache: null, zones: ZONES });

const PLAN = [
	'project p "P" 2026-01-05 +3m {',
	'  timezone "Europe/Berlin"',
	'  now 2026-01-14',
	'}',
	'resource ana "Ana"',
	'include "a.tji"',
	'include "b.tji"',
	'',
].join('\n');
const FILES = {
	'plan.tjp': PLAN,
	'a.tji': 'task a "A" {\n  task one "One" {\n    effort 5d\n    allocate ana\n  }\n}\n',
	'b.tji': 'task b "B" {\n  effort 3d\n  allocate ana\n  depends !a\n}\n',
};
const complete = (task: string, value: string): BatchIntent => ({
	type: 'setAttr',
	task,
	attr: 'complete',
	value,
});
const worked = (task: string, start: string, end: string): BatchIntent => ({
	type: 'addBooking',
	task,
	resource: 'ana',
	start,
	end,
	scenario: null,
});

function run(
	files: Record<string, string>,
	intents: readonly BatchIntent[],
	opts?: EditOptions,
): { workspace: Workspace; snap: WorkspaceSnapshot; result: EditResult } {
	const workspace = createWorkspace({ entry: 'plan.tjp', files });
	const snap = workspace.snapshot();
	return {
		workspace,
		snap,
		result: applyIntent(snap, indexOf(snap), { type: 'batch', intents }, opts),
	};
}

describe('batch', () => {
	it('writes to several files as one edit, and one Undo takes all of it back', () => {
		const { workspace, snap, result } = run(FILES, [
			complete('a.one', '60'),
			worked('a.one', '2026-01-06', '2026-01-08'),
			complete('b', '10'),
			{ type: 'setAttr', task: 'a.one', attr: 'effort', value: '6d' },
		]);
		if (result.status !== 'edit') throw new Error(result.reason);
		expect(textsAfter(snap, result)).toEqual({
			'plan.tjp': PLAN,
			'a.tji':
				'task a "A" {\n  task one "One" {\n    effort 6d\n    allocate ana\n    complete 60\n    booking ana 2026-01-06 - 2026-01-08 { sloppy 2 }\n  }\n}\n',
			'b.tji': 'task b "B" {\n  effort 3d\n  allocate ana\n  depends !a\n  complete 10\n}\n',
		});
		const applied = applyEdit(workspace, result.edit);
		if (applied === 'stale') throw new Error('stale');
		const undo = undoEdit(applied, workspace.snapshot());
		if (!undo) throw new Error('no undo');
		applyEdit(workspace, undo);
		for (const [path, text] of Object.entries(FILES)) {
			expect(workspace.snapshot().files.get(path)?.text.toString()).toBe(text);
		}
	});

	it('lets a step build on the one before: two runs of days that touch are one interval', () => {
		const { snap, result } = run(FILES, [
			worked('a.one', '2026-01-06', '2026-01-07'),
			worked('a.one', '2026-01-07', '2026-01-09'),
		]);
		if (result.status !== 'edit') throw new Error(result.reason);
		expect(textsAfter(snap, result)['a.tji']).toContain('booking ana 2026-01-06 - 2026-01-09 {');
		expect(textsAfter(snap, result)['a.tji']?.match(/booking/g)).toHaveLength(1);
	});

	it('is refused whole when a step is, with the place in the text before it', () => {
		const files = { ...FILES, 'b.tji': 'task b "B" {\n  effort 3d\n  ${More}\n}\n' };
		const alone = applyIntent(
			createWorkspace({ entry: 'plan.tjp', files }).snapshot(),
			indexOf(createWorkspace({ entry: 'plan.tjp', files }).snapshot()),
			complete('gone', '10') as EditIntent,
		);
		expect(alone.status).toBe('refused');
		const { result } = run(files, [complete('a.one', '60'), complete('gone', '10')]);
		expect(result).toMatchObject({ status: 'refused', reason: 'unknown-target' });
		// Refused by the second step, at a place the first one moved.
		const overlap = run(FILES, [
			complete('a.one', '60'),
			worked('a.one', '2026-01-05', '2026-01-08'),
			worked('b', '2026-01-06', '2026-01-07'),
		]);
		expect(overlap.result).toMatchObject({ status: 'refused', reason: 'booking-overlap' });
		if (overlap.result.status !== 'refused') return;
		for (const at of overlap.result.at) {
			const length = FILES[at.file as keyof typeof FILES].length;
			expect(at.from).toBeLessThanOrEqual(at.to);
			expect(at.to).toBeLessThanOrEqual(length);
		}
	});

	it('has nothing to do when no step has, or when they take each other back', () => {
		const files = { ...FILES, 'b.tji': 'task b "B" {\n  complete 10\n}\n' };
		expect(run(files, []).result).toEqual({ status: 'noop', reason: 'already-set' });
		expect(run(files, [complete('b', '10')]).result.status).toBe('noop');
		expect(run(files, [complete('b', '20'), complete('b', '10')]).result.status).toBe('noop');
	});

	it('asks about text that is read several times, as a step of its own would', () => {
		const files = {
			'plan.tjp':
				'project p "P" 2026-01-05 +3m\ntask x "X"\ntask y "Y"\ninclude "s.tji" { taskprefix x }\ninclude "s.tji" { taskprefix y }\ntask z "Z" { duration 1d }\n',
			's.tji': 'task s "S" {\n  duration 2d\n  complete 10\n}\n',
		};
		const steps = [complete('z', '5'), complete('x.s', '30')];
		expect(run(files, steps).result).toMatchObject({ reason: 'shared-declaration' });
		// Asked once, about everything that would change.
		const more = {
			...files,
			'plan.tjp':
				files['plan.tjp'] +
				'task u "U"\ntask v "V"\ninclude "t.tji" { taskprefix u }\ninclude "t.tji" { taskprefix v }\n',
			't.tji': 'task t "T" {\n  duration 2d\n}\n',
		};
		const asked = run(more, [...steps, complete('u.t', '30')]).result;
		expect(asked.status === 'refused' ? [...(asked.affects ?? [])].sort() : asked).toEqual([
			'u.t',
			'v.t',
			'x.s',
			'y.s',
		]);
		const r = run(files, steps, { confirmShared: true });
		if (r.result.status !== 'edit') throw new Error(r.result.reason);
		expect(textsAfter(r.snap, r.result)['s.tji']).toContain('complete 30');
	});

	it('gives what the steps give one after another, on the golden plans', () => {
		const corpus = linkCorpora()
			.filter((c) => c.tasks.length > 0 && c.resources.length > 0 && c.tasks.length < 400)
			.map((c) => ({ ...c, index: indexOf(c.snap) }));
		let edits = 0;
		const pick = fc.nat();
		const step = fc.record({
			task: pick,
			resource: pick,
			day: fc.nat(20),
			kind: fc.nat(3),
			n: fc.nat(100),
		});
		fc.assert(
			fc.property(pick, fc.array(step, { minLength: 2, maxLength: 5 }), (which, picks) => {
				const c = corpus[which % corpus.length];
				if (!c) return;
				const from = Number(c.index.contextAt(c.snap.entry, 0).start ?? 0);
				const steps = picks.map((p): BatchIntent => {
					const task = c.tasks[p.task % c.tasks.length] as string;
					const day = (n: number) =>
						new Date((from + n * 86_400) * 1000).toISOString().slice(0, 10);
					if (p.kind === 0) {
						const resource = c.resources[p.resource % c.resources.length] as string;
						const at = { start: day(p.day), end: day(p.day + 2) };
						return { type: 'addBooking', task, resource, ...at, scenario: null };
					}
					if (p.kind === 1) return { type: 'removeAttr', task, attr: 'complete' };
					return complete(task, String(p.n));
				});
				const files = Object.fromEntries([...c.snap.files].map(([k, f]) => [k, f.text.toString()]));
				const one = createWorkspace({ entry: c.snap.entry, files });
				let refusal: string | null = null;
				for (const s of steps) {
					const snap = one.snapshot();
					const r = applyIntent(snap, indexOf(snap), s, { confirmShared: true });
					if (r.status === 'refused') {
						refusal = r.reason;
						break;
					}
					if (r.status === 'edit') applyEdit(one, r.edit);
				}
				const r = applyIntent(
					c.snap,
					c.index,
					{ type: 'batch', intents: steps },
					{ confirmShared: true },
				);
				if (refusal !== null) {
					expect(r).toMatchObject({ status: 'refused', reason: refusal });
					return;
				}
				if (r.status === 'noop') {
					for (const [k, t] of Object.entries(files))
						expect(one.snapshot().files.get(k)?.text.toString()).toBe(t);
					return;
				}
				if (r.status !== 'edit') throw new Error(r.reason);
				edits++;
				const after = textsAfter(c.snap, r);
				for (const [k, f] of one.snapshot().files) expect(after[k]).toBe(f.text.toString());
				for (const [k, cs] of Object.entries(r.edit.changes)) {
					const text = c.snap.files.get(k)?.text;
					if (!text) throw new Error(k);
					expect(r.edit.inverse[k]?.apply(cs.apply(text)).toString()).toBe(text.toString());
				}
			}),
			{ numRuns: 150, seed: 24 },
		);
		expect(edits).toBeGreaterThan(30);
	}, 120_000);
});
