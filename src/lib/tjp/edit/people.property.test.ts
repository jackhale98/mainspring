// SPDX-License-Identifier: GPL-2.0-or-later
// replacePerson and setResourceFlag on random plans (depth-random-testing.ts), some with macros and some
// in two files: the text still parses, undo gives the text there was, asking again changes nothing, and
// only what was asked for changed. The checks read the text themselves, not with the code under test.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { flagOfResource } from '../index/flag-of';
import { applyIntent } from './apply';
import { listReader, allocationsByStatement } from './allocation-lists';
import { anyFlag, anySwap, anyTeamPlan } from './depth-random-testing';
import './replace-person';
import './resource-flags';
import { setup, textsAfter, type Setup } from './testing';
import type { EditIntent, TjpEdit } from './types';

const RUNS = {
	numRuns: Number(process.env['FC_RUNS'] ?? 1500),
	...(process.env['FC_SEED'] ? { seed: Number(process.env['FC_SEED']) } : {}),
};

interface Change {
	readonly was: string;
	readonly now: string;
}
const changesOf = (s: Setup, edit: TjpEdit): Change[] =>
	Object.entries(edit.changes).flatMap(([path, cs]) => {
		const out: Change[] = [];
		cs.iterChanges((from, to, _a, _b, now) =>
			out.push({ was: s.file(path).text.sliceString(from, to), now: now.toString() }),
		);
		return out;
	});

/** The edit applied, with what holds for every one: it parses, is undone, and is done. */
function done(s: Setup, intent: EditIntent): { after: Setup; changes: Change[] } | null {
	const r = applyIntent(s.snap, s.index, intent);
	if (r.status !== 'edit') return null;
	const texts = textsAfter(s.snap, r);
	const after = setup(texts);
	for (const [path, text] of Object.entries(texts)) {
		const was = s.file(path).text.toString();
		expect(r.edit.inverse[path]?.apply(after.file(path).text).toString() ?? was).toBe(was);
		expect(after.index.textOnly(path).filter((t) => t.reason === 'syntax-error')).toEqual([]);
		expect(text.match(/#.*/g)).toEqual(was.match(/#.*/g));
	}
	expect(applyIntent(after.snap, after.index, intent).status).toBe('noop');
	return { after, changes: changesOf(s, r.edit) };
}

/** The text of every `allocate` statement, macros aside. */
const allocations = (s: Setup): string[] =>
	[...s.index.tasks.values()].flatMap((t) =>
		t.attrs
			.filter((a) => a.keyword === 'allocate')
			.map(({ statement: r }) => s.file(r.file).text.sliceString(r.from, r.to)),
	);
const names = (text: string, id: string): boolean => new RegExp(`\\b${id}\\b`).test(text);

/** Who is on each task in each scenario, with `from` read as `to`. */
function onTasks(s: Setup, from: string, to: string): Record<string, string> {
	const read = listReader(s.ctx, allocationsByStatement(s.ctx));
	const out: Record<string, string> = {};
	for (const id of s.index.tasks.keys())
		for (const [sc, list] of read(id))
			out[`${sc}:${id}`] = [...new Set(list.map((r) => (r === from ? to : r)))].sort().join();
	return out;
}

describe('people, on a random plan', () => {
	it('puts one person in the place of another, everywhere or nowhere', () => {
		const seen = { edit: 0, refused: 0, dropped: 0 };
		fc.assert(
			fc.property(anyTeamPlan, anySwap, (files, intent) => {
				const s = setup(files);
				const { from, to } = intent;
				const r = done(s, intent);
				if (!r) {
					const no = applyIntent(s.snap, s.index, intent);
					if (no.status === 'noop') {
						expect(allocations(s).filter((t) => names(t, from))).toEqual([]);
						return;
					}
					seen.refused++;
					if (no.status !== 'refused') throw new Error('an edit');
					expect(no.at.length).toBeGreaterThan(0);
					for (const { file, from: a, to: b } of no.at) {
						const text = s.file(file).text.sliceString(a, b);
						expect(names(text, from) || text.includes('${who}'), text).toBe(true);
					}
					return;
				}
				seen.edit++;
				expect(allocations(r.after).filter((t) => names(t, from))).toEqual([]);
				for (const { was, now } of r.changes) {
					if (now !== '') expect([was, now]).toEqual([from, to]);
					else {
						seen.dropped++;
						// What goes: the person, and the words and punctuation around them.
						expect(names(was, from)).toBe(true);
						const rest = was.split(/[\s,:{}]+/).filter((w) => w !== '' && w !== from);
						expect(rest.filter((w) => !['act', 'allocate', 'alternative'].includes(w))).toEqual([]);
					}
				}
				expect(onTasks(r.after, from, to)).toEqual(onTasks(s, from, to));
			}),
			RUNS,
		);
		expect(seen.edit).toBeGreaterThan(RUNS.numRuns / 4);
		expect(Math.min(seen.refused, seen.dropped)).toBeGreaterThan(9);
	}, 120_000);

	it('sets a flag of a person and takes it off', () => {
		const seen = { on: 0, off: 0 };
		fc.assert(
			fc.property(anyTeamPlan, anyFlag, (files, intent) => {
				const s = setup(files);
				const { resource, flag, on } = intent;
				const was = flagOfResource(s.index, resource, flag);
				const r = done(s, intent);
				if (!r) {
					const no = applyIntent(s.snap, s.index, intent);
					expect(no).toMatchObject(
						on || was === null ? { status: 'noop' } : { reason: 'inherited' },
					);
					expect(on).toBe(was !== null && no.status === 'noop');
					return;
				}
				seen[on ? 'on' : 'off']++;
				expect(flagOfResource(r.after.index, resource, flag)).toBe(on ? 'own' : null);
				if (on) expect(r.changes.filter((c) => c.was !== '')).toEqual([]);
				else expect(r.changes.filter((c) => c.now !== '')).toEqual([]);
				for (const c of r.changes)
					expect(`${c.was}${c.now}`.replace(new RegExp(`\\b(flags|${flag})\\b`, 'g'), '')).toMatch(
						/^[\s,{}]*$/,
					);
				// Everyone else keeps the flags they had, but for the members of a group.
				for (const id of s.index.resources.keys())
					for (const f of ['ph', 'old', 'odd'])
						if (id !== resource && (f !== flag || resource !== 'team'))
							expect(flagOfResource(r.after.index, id, f)).toBe(flagOfResource(s.index, id, f));
			}),
			RUNS,
		);
		expect(Math.min(seen.on, seen.off)).toBeGreaterThan(9);
	}, 120_000);
});
