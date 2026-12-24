// SPDX-License-Identifier: GPL-2.0-or-later
// Random changes of a task's status notes on two devices (notes.ts): removed, changed, added, a comment
// written above, or the whole list turned round. A clean merge has exactly the notes both sides kept and
// the ones either added, once each; whether it is clean does not depend on which side is ours, and
// without a list turned round nor does its text, which is then in date order.
import fc from 'fast-check';
import { expect, it } from 'vitest';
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
