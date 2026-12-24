// SPDX-License-Identifier: GPL-2.0-or-later
// Random changes of a task's status notes on two devices (notes.ts): removed, changed, added, a comment
// written above, or the whole list turned round. A clean merge has exactly the notes both sides kept and
// the ones either added, once each; whether it is clean does not depend on which side is ours, and
// without a list turned round nor does its text, which is then in date order.
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { applyIntent } from '../edit/apply';
import '../edit/status-notes';
import { statusNotes } from '../edit/status-read';
import { setup, textsAfter } from '../edit/testing';
import { syntaxIssues } from '../tree';
import { merge1 } from './testing';

const N = 8;
const plan = (notes: string): string =>
	`project x "X" 2026-12-01 +4m\ntask a "A" {\n  priority 5\n${notes}}\n`;
const line = (k: number, more: string, comment = false): string =>
	`${comment ? `  # c${k}\n` : ''}  journalentry 2026-12-${10 + k} "n${k}${more}"\n`;
const heads = (text: string): string[] =>
	[...text.matchAll(/"(n\d.?)"/g)].map((m) => m[1] as string);

/** What a side does at each date: to a note there (`-` removes, x and y change), or where none is (p, q). */
const side = fc.record({
	acts: fc.array(fc.constantFrom('=', '=', '=', '-', 'x', 'y', '#', 'p', 'q'), {
		minLength: N,
		maxLength: N,
	}),
	turned: fc.oneof({ weight: 4, arbitrary: fc.constant(false) }, fc.constant(true)),
});
type Side = typeof side extends fc.Arbitrary<infer T> ? T : never;

const changed = (base: readonly boolean[], { acts, turned }: Side): string => {
	const lines = base.map((there, k) => {
		const act = acts[k] ?? '=';
		if (!there) return /[pq]/.test(act) ? line(k, act) : '';
		if (act === '-') return '';
		return line(k, /[xy]/.test(act) ? act : '', act === '#');
	});
	return (turned ? lines.reverse() : lines).join('');
};

it('notes merge as a set, the same both ways round', () => {
	let clean = 0;
	const there = fc.array(fc.boolean(), { minLength: N, maxLength: N });
	fc.assert(
		fc.property(there, side, side, (base, x, y) => {
			const o = plan(base.map((h, k) => (h ? line(k, '') : '')).join(''));
			const [a, b] = [plan(changed(base, x)), plan(changed(base, y))];
			const [m, n] = [merge1(o, a, b), merge1(o, b, a)];
			expect(m.conflicts.length > 0).toBe(n.conflicts.length > 0);
			const [O, A, B] = [heads(o), heads(a), heads(b)];
			// Gone on both sides, or gone on one with a new comment above it on the other.
			const lost = O.some((h) => {
				const [p, q] = [A.includes(h), B.includes(h)];
				const said = `# c${h[1]}\n`;
				return (!p && !q) || (!p && b.includes(said)) || (!q && a.includes(said));
			});
			if (!x.turned && !y.turned && !lost) expect(m.conflicts).toEqual([]);
			if (m.conflicts.length > 0) return;
			clean++;
			const text = m.files.get('plan.tjp') ?? '';
			const kept = O.filter((h) => A.includes(h) && B.includes(h));
			const fresh = new Set([...A, ...B].filter((h) => !O.includes(h)));
			expect(heads(text).sort()).toEqual([...kept, ...fresh].sort());
			if (x.turned || y.turned) return;
			expect(n.files.get('plan.tjp')).toBe(text);
			const dates = heads(text).map((h) => h[1]);
			expect(dates).toEqual([...dates].sort());
		}),
		{ numRuns: 600, seed: Number(process.env['FC_SEED'] ?? 43) },
	);
	expect(clean).toBeGreaterThan(100);
}, 60_000);

/** Ways to write task `a` with the notes at these days; the app writes the lines, people the rest. */
const NOTE = (k: number): string => `journalentry 2026-12-${10 + k} "n${k}"`;
const FORMS: ReadonlyArray<(days: readonly number[]) => string> = [
	(d) => `task a "A" {\n${d.map((k) => `  ${NOTE(k)}\n`).join('')}}\n`,
	(d) => `task a "A" { ${d.map((k) => `${NOTE(k)}\n`).join('  ')}}\n`,
	(d) => `task a "A" { ${d.map(NOTE).join(' ')} }\n`,
	(d) => `task a "A" { priority 5 ${d.map(NOTE).join(' ')} }\n`,
	(d) => `task a "A" {\n  priority 5\n${d.map((k) => `  ${NOTE(k)} { }\n`).join('')}}\n`,
	(d) =>
		d.length > 0
			? `task a "A" { ${d.map((k) => `${NOTE(k)} {\n}`).join('\n')}\n}\n`
			: 'task a "A"\n',
];
const edits = fc.array(
	fc.record({ act: fc.constantFrom('add', 'remove', 'change'), k: fc.nat(3), day: fc.nat(8) }),
	{ minLength: 1, maxLength: 2 },
);

it('no form of a task puts a note elsewhere, breaks the plan or loses one', () => {
	const id = 'z.a';
	const notes = (text: string): string[] => {
		const s = setup(text);
		expect(syntaxIssues(s.file().tree, s.file().text)).toEqual([]);
		return statusNotes(s.snap, s.index, id).map((n) => n.headline);
	};
	const after = (
		text: string,
		side: string,
		list: typeof edits extends fc.Arbitrary<infer T> ? T : never,
	) =>
		list.reduce((t, { act, k, day }, i) => {
			const s = setup(t);
			const there = statusNotes(s.snap, s.index, id);
			const n = there[k % Math.max(1, there.length)];
			const note = {
				date: `2026-12-${10 + day}`,
				headline: `${side}${i}`,
				alert: null,
				author: null,
				details: null,
			};
			const at = n && { task: id, at: n.at, basedOn: s.index.version };
			const intent =
				act === 'add' || !at
					? ({ type: 'addStatusNote', task: id, note } as const)
					: act === 'remove'
						? ({ type: 'removeStatusNote', ...at } as const)
						: ({ type: 'setStatusNote', ...at, note } as const);
			return textsAfter(s.snap, applyIntent(s.snap, s.index, intent))['plan.tjp'] ?? t;
		}, text);
	let clean = 0;
	const days = fc.uniqueArray(fc.nat(6), { maxLength: 3 }).map((d) => d.sort());
	fc.assert(
		fc.property(fc.constantFrom(...FORMS), days, edits, edits, (form, d, x, y) => {
			const a = form(d).trimEnd().replace(/\n/g, '\n  ');
			const o = `project x "X" 2026-12-01 +4m\ntask z "Z" {\n  ${a}\n}\n`;
			const [p, q] = [after(o, 'x', x), after(o, 'y', y)];
			const m = merge1(o, p, q);
			expect(merge1(o, q, p).conflicts.length > 0).toBe(m.conflicts.length > 0);
			if (m.conflicts.length > 0) return;
			clean++;
			const [O, A, B] = [notes(o), notes(p), notes(q)];
			const want = [...new Set([...O, ...A, ...B])].filter((h) =>
				O.includes(h) ? A.includes(h) && B.includes(h) : true,
			);
			expect(notes(m.files.get('plan.tjp') ?? '').sort()).toEqual(want.sort());
		}),
		{ numRuns: Number(process.env['FC_RUNS'] ?? 400), seed: Number(process.env['FC_SEED'] ?? 43) },
	);
	expect(clean).toBeGreaterThan(100);
}, 60_000);
