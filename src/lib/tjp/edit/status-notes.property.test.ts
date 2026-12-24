// SPDX-License-Identifier: GPL-2.0-or-later
// Properties of the three status-note intents on the golden plans and the T16 fixtures (text only;
// status-notes.engine.test.ts schedules results). For a random task and random words, a note is added,
// changed and removed. Each step
// - changes text only in the task's declaration, and a change or a removal only in the entry;
// - leaves no more error nodes than before;
// - reads back as the note asked for, with every other statement and every other note as it was;
// - is undone byte for byte;
// and the removal gives back the text from before the note, byte for byte.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import { createWorkspace } from '../../workspace/workspace';
import { buildIndex, type SymbolIndex } from '../index';
import { syntaxIssues } from '../tree';
import { dateFromEpoch, printTjDate } from '../values';
import { applyIntent } from './apply';
import { linkCorpora } from './links-testing';
import './status-notes';
import { statusNotes, type WrittenNote } from './status-read';
import { typed, typedLines } from './status-testing';
import { detailsWords, headlineWords } from './status-text';
import { textsAfter } from './testing';
import type { EditIntent, SourceRange, StatusNote } from './types';

const CORPUS = linkCorpora();
const RUNS = Number(process.env['STATUS_RUNS'] ?? 150);
const SEED = Number(process.env['STATUS_SEED'] ?? process.env['FC_SEED'] ?? 29);

interface Plan {
	readonly snap: WorkspaceSnapshot;
	readonly index: SymbolIndex;
}

const words = typed.filter((s) => headlineWords(s) !== '');
/** A note's parts; the date and the author are numbers that a plan turns into its own. */
const parts = fc.record({
	hour: fc.nat(4000),
	headline: words,
	alert: fc.constantFrom(null, 'green', 'yellow', 'red'),
	author: fc.option(fc.nat()),
	details: fc.option(typedLines),
});
type Parts = typeof parts extends fc.Arbitrary<infer T> ? T : never;

/** The parts as a note of the task; null when the plan's dates or levels cannot be read. */
function noteOf({ index }: Plan, task: string, p: Parts): StatusNote | null {
	const block = index.tasks.get(task)?.decl.block;
	const c = block && index.contextAt(block.file, block.from);
	if (!c || c.start === null || c.end === null || c.unknown.size > 0) return null;
	const steps = Math.floor((c.end - c.start) / c.granularity) + 1;
	const d = dateFromEpoch(c.start + (p.hour % steps) * c.granularity, c);
	const date = d && printTjDate(d);
	const people = [...index.resources.keys()];
	const author = p.author === null ? null : (people[p.author % people.length] ?? null);
	return date?.ok ? { ...p, date: date.value, author } : null;
}

const errors = (s: WorkspaceSnapshot): number =>
	[...s.files.values()].reduce((n, f) => n + syntaxIssues(f.tree, f.text).length, 0);

/** Every statement of every task and person but the status notes, and what the index makes of them. */
function rest({ snap, index }: Plan): unknown[] {
	const out: unknown[] = [
		index.dependencies.map((d) => [d.pred, d.succ]),
		index.allocations.map((a) => [a.task, a.resource]),
	];
	for (const s of [...index.tasks.values(), ...index.resources.values()]) {
		out.push(s.id);
		for (const a of s.attrs) {
			const t = snap.files.get(a.statement.file)?.text;
			if (a.keyword !== 'journalentry')
				out.push(t?.sliceString(a.statement.from, a.statement.to) ?? '');
		}
	}
	return out;
}

const said = (n: WrittenNote): string => JSON.stringify({ ...n, at: null });
const notes = (p: Plan, task: string): readonly WrittenNote[] => statusNotes(p.snap, p.index, task);

/** Applies one intent, checks what the module comment says of every step, and gives the plan after it. */
function step(p: Plan, intent: EditIntent, home: SourceRange): Plan | string {
	const r = applyIntent(p.snap, p.index, intent);
	if (r.status !== 'edit') return r.reason;
	expect(Object.keys(r.edit.changes)).toEqual([home.file]);
	for (const [file, cs] of Object.entries(r.edit.changes)) {
		const before = p.snap.files.get(file)?.text;
		if (!before) throw new Error(file);
		cs.iterChanges((from, to) => {
			// A header without a body gets its braces at the end of its line.
			expect(home.from <= from && to <= before.lineAt(home.to).to).toBe(true);
		});
		expect(r.edit.inverse[file]?.apply(cs.apply(before)).toString()).toBe(before.toString());
	}
	const snap = createWorkspace({ entry: p.snap.entry, files: textsAfter(p.snap, r) }).snapshot();
	const next = { snap, index: buildIndex(snap, undefined, { cache: null }) };
	expect(errors(snap)).toBeLessThanOrEqual(errors(p.snap));
	expect(rest(next)).toEqual(rest(p));
	return next;
}

/** The one note of `next` that `p` did not have, checked against what was asked for. */
function written(p: Plan, next: Plan, task: string, want: StatusNote): WrittenNote {
	const before = notes(p, task).map(said);
	const fresh = notes(next, task).filter((n) => {
		const i = before.indexOf(said(n));
		if (i >= 0) before.splice(i, 1);
		return i < 0;
	});
	expect(fresh).toHaveLength(1);
	const [n] = fresh as [WrittenNote];
	const person = want.author === null ? undefined : next.index.resources.get(want.author);
	const name = headlineWords(person?.name ?? '') || want.author;
	const line = headlineWords(want.headline);
	// A person declared later is named in the headline (ADR-0029).
	const named = want.author !== null && n.author === null && !line.startsWith(`${name}: `);
	expect({ ...n, at: null, epoch: null }).toEqual({
		at: null,
		epoch: null,
		date: want.date,
		headline: named ? `${name}: ${line}` : line,
		alert: want.alert,
		author: n.author === null ? null : want.author,
		details: detailsWords(want.details),
		markup: false,
		summary: null,
		flags: [],
		locked: null,
	});
	return n;
}

describe('status notes on the corpora', () => {
	it('add, change, remove: local, invertible, still parse, read back', () => {
		const counts = new Map<string, number>();
		const count = (k: string): void => void counts.set(k, (counts.get(k) ?? 0) + 1);
		fc.assert(
			fc.property(
				fc.integer({ min: 0, max: CORPUS.length - 1 }),
				fc.nat(),
				parts,
				parts,
				(i, n, first, second) => {
					const c = CORPUS[i];
					const task = c?.tasks[n % c.tasks.length];
					const one = c && task !== undefined ? noteOf(c, task, first) : null;
					if (!c || task === undefined || !one) return count('no dates');
					const home = (p: Plan): SourceRange =>
						p.index.tasks.get(task)?.decl.block ?? { file: '', from: 0, to: 0 };
					const a = step(c, { type: 'addStatusNote', task, note: one }, home(c));
					if (typeof a === 'string') return count(a);
					count('added');
					const at = written(c, a, task, one).at;

					const two = noteOf(a, task, second) as StatusNote;
					const target = { task, at, basedOn: a.index.version };
					const b = step(a, { type: 'setStatusNote', ...target, note: two }, at);
					if (typeof b === 'string') count(`set ${b}`);
					else {
						count('changed');
						expect(notes(b, task)).toHaveLength(notes(a, task).length);
						const mine = written(c, b, task, two);
						const cut = { task, at: mine.at, basedOn: b.index.version };
						const back = step(b, { type: 'removeStatusNote', ...cut }, home(b));
						expect(typeof back === 'string' ? back : textOf(back)).toEqual(textOf(c));
					}
					const back = step(a, { type: 'removeStatusNote', ...target }, home(a));
					expect(typeof back === 'string' ? back : textOf(back)).toEqual(textOf(c));
				},
			),
			{ numRuns: RUNS, seed: SEED },
		);
		console.log('status notes:', JSON.stringify([...counts].sort()));
		expect(counts.get('added') ?? 0).toBeGreaterThan(RUNS / 2);
		// Tasks macros make, plans that read a file twice, plans that are wrong already.
		const known = ['added', 'changed', 'no dates', 'text-only', 'unknown-target'];
		known.push('shared-declaration', 'syntax-error', 'set already-set');
		expect([...counts.keys()].filter((k) => !known.includes(k))).toEqual([]);
	}, 120_000);
});

const textOf = (p: Plan): Record<string, string> =>
	Object.fromEntries([...p.snap.files].map(([k, f]) => [k, f.text.toString()]));
