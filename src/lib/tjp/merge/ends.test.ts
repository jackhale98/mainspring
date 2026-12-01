// SPDX-License-Identifier: GPL-2.0-or-later
// The ends of a run inside a block's plan (ends.ts), through whole merges both ways round: each
// case must give the same conflicts in both orders, and take ours and take theirs must each keep
// what both sides hold and double nothing (swap-testing.ts `both`). The T6 review of the swap
// fixes found a copy the plan kept of an identical addition, or ours' held statement, inside a
// conflict whose other side lacked it, so taking that side lost what both sides wrote.
// The property at the end edits one task body in place on both sides from a small shared pool, so
// identical and clashing additions are frequent; FC_SEED fixes its seed, MERGE_RUNS sizes it.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { both, count, H, kinds } from './swap-testing';
import { merge1, resolveEach } from './testing';
import { resolutionProblems } from './resolution-testing';

const T = (body: string): string => `${H}task t "T" {\n${body}}\n`;
const P = (body: string): string => `project p "P" 2027-01-04 +3m {\n${body}}\n`;
const sub = (id: string): string => `  task ${id} "${id}" {\n    effort 1d\n  }\n`;

describe('a kept copy of an identical addition in a run that conflicts, its twin elsewhere', () => {
	it('stays outside the conflicts beside held and changed statements (review blocker)', () => {
		const r = both(
			T('  effort 1d\n  note "n"\n'),
			T('  priority 100\n  flags f\n  note "m"\n'),
			T('  note "k"\n  flags f\n  priority 200\n'),
		);
		expect(kinds(r.c)).toEqual(['attribute|note', 'attribute|priority']);
		for (const text of [r.ab, r.ba]) expect(count(text, /flags f/g)).toBe(1);
	});

	it('stays outside a conflict on the statement it replaced on one side (review C1)', () => {
		const r = both(
			P('  now 2027-01-04\n  timezone "UTC"\n  weekstartsmonday\n'),
			P('  now 2027-01-04\n  currency "EUR"\n  weekstartsmonday\n'),
			P('  currency "EUR"\n  now 2027-01-04\n  timezone "Europe/Berlin"\n  weekstartsmonday\n'),
		);
		expect(kinds(r.c)).toEqual(['attribute|timezone']);
		for (const text of [r.ab, r.ba]) expect(count(text, /currency "EUR"/g)).toBe(1);
	});

	it('stays outside the deletion conflict of the block beside it (review t2)', () => {
		const review = (e: string): string =>
			`task review "Review" {\n  task a "A" {\n    effort ${e}\n  }\n}\n`;
		const zed = 'task zed "New task" {\n  duration 9h\n}\n';
		const demo = 'task demo "Demo" {\n  duration 6h\n}\n';
		const r = both(
			`${H}${review('1d')}${demo}`,
			`${H}${zed}${review('2d')}${demo}`,
			`${H}${demo}${zed}`,
		);
		expect(kinds(r.c)).toEqual(['block|deleted-theirs']);
		for (const text of [r.ab, r.ba]) expect(count(text, /task zed/g)).toBe(1);
	});

	it('inside a run both sides added, is offered on both sides of its conflict (review A1)', () => {
		const at = (add: string): string => T(`  effort 1d\n${add}`);
		const r = both(at(''), at(`${sub('x1')}  flags f\n${sub('x2')}`), at(`  flags f\n${sub('y')}`));
		expect(kinds(r.c)).toEqual(['block|both-edited']);
		for (const text of [r.ab, r.ba]) expect(count(text, /flags f/g)).toBe(1);
	});

	it('with a comment on one copy only, is still never lost or doubled', () => {
		const at = (add: string): string => T(`  effort 1d\n${add}`);
		const r = both(
			at(''),
			at(`${sub('x1')}  flags f # why\n${sub('x2')}`),
			at(`  flags f\n${sub('y')}`),
		);
		for (const text of [r.ab, r.ba]) expect(count(text, /flags f/g)).toBe(1);
	});

	it('added at the top level in crossed order with other additions (seed 1619760066)', () => {
		const top = `${H}resource ann "Ann"\n`;
		const t = 'task t "T" {\n  effort 1d\n}\n';
		const r = both(
			`${top}${t}`,
			`${top}leaves holiday "Retreat" 2027-02-03 +3d\nflags extra\n${t}`,
			`${top}flags extra\nleaves holiday "Offsite" 2027-01-20 - 2027-01-22\n${t}`,
		);
		expect(kinds(r.c)).toEqual(['text|']);
		for (const text of [r.ab, r.ba]) expect(count(text, /flags extra/g)).toBe(1);
	});

	it('inside a conflicting run with its twin in another run fails the plan both ways round', () => {
		const r = both(
			T(`  effort 1d\n${sub('a')}`),
			T(`  effort 1d\n${sub('x1')}  flags f\n${sub('x2')}${sub('a')}`),
			T(`  effort 1d\n${sub('y')}${sub('a')}  flags f\n`),
		);
		expect(kinds(r.c)).toEqual(['block|both-edited']);
	});
});

describe('a declaration taken off a run’s end (review round 5, alloc)', () => {
	const head = `${H}flags a, f\nresource dev "Dev"\n`;
	const task = (id: string, body: string): string => `task ${id} "${id}" {\n${body}}\n`;
	const u = task('u', '  effort 1d\n  allocate dev\n');
	const sides = [
		`${head}resource a "A"\n${task('t', '  effort 1d\n  allocate dev\n')}${u}`,
		`${head}resource a "A"\n${task('t2', '  effort 1d\n  allocate a\n')}resource r "R"\n${u}`,
		`${head}resource r "R"\nresource a "A"\n${task('t', '  effort 3d\n  allocate r\n')}${u}`,
	] as const;

	it('goes before the run’s conflict, so no choice uses it before it is declared', () => {
		const r = both(...sides);
		expect(kinds(r.c)).toEqual(['text|']);
		for (const [x, y] of [
			[1, 2],
			[2, 1],
		] as const) {
			const m = merge1(sides[0], sides[x], sides[y]);
			for (const take of ['ours', 'theirs'] as const) {
				const text = resolveEach(m, take).get('plan.tjp') ?? '';
				expect(count(text, /resource r "R"/g)).toBe(1);
				const use = text.indexOf('allocate r');
				if (use >= 0) expect(text.indexOf('resource r "R"')).toBeLessThan(use);
			}
		}
	});
});

describe('a held statement at a run’s end', () => {
	it('is its own conflict beside the run’s, before it as it declares a resource (review: the end of ours’ run)', () => {
		const top = `${H}resource ann "Ann"\n`;
		const t = 'task t "T" {\n  effort 1d\n}\n';
		const kim = (body: string): string => `resource kim "Kim" {\n  ${body}\n}\n`;
		const r = both(
			`${top}${t}`,
			`${top}resource gus "Gus"\n${kim('email "k@example.org"')}${t}`,
			`${top}leaves holiday "Offsite" 2027-02-08\n${t}${kim('efficiency 1.2')}`,
		);
		expect(kinds(r.c)).toEqual(['block|added-twice', 'text|']);
		for (const text of [r.ab, r.ba]) expect(count(text, /resource kim/g)).toBe(1);
	});
});

describe('a kept copy standing in for its twin on the side that changed nothing else', () => {
	it('theirs keeps its commented copy and the base, ours deletes a statement there (standIn yields ours)', () => {
		// Ours' copy is elsewhere (at the top), so twinEnds cannot pair it with theirs at the run.
		const r = both(
			T('  effort 1d\n  note "n"\n'),
			T('  flags f\n  effort 1d\n'),
			T('  effort 1d\n  flags f # why\n  note "n"\n'),
		);
		expect(r.c).toEqual([]);
		for (const text of [r.ab, r.ba]) {
			expect(count(text, /flags f # why/g)).toBe(1);
			expect(count(text, /flags f/g)).toBe(1);
			expect(text).not.toContain('note');
		}
	});
});

describe(
	'both sides edit and move statements of one task body from a shared pool (property)',
	{ timeout: 300_000 },
	() => {
		const BASE = ['effort 1d', 'note "n"', 'priority 300', 'flags a', 'maxend 2027-03-01'];
		const POOL = [
			'flags f',
			'flags g',
			'flags f # why',
			'priority 100',
			'priority 200',
			'note "m"',
			'note "k"',
			'complete 50',
			'complete 60',
			'task x "X" {\n    effort 1d\n  }',
			'task x "X2" {\n    effort 2d\n  }',
			'task y "Y" {\n    effort 1d\n  }',
			'depends !x',
			'allocate ann',
			'workinghours mon 9:00 - 12:00',
			'workinghours mon, tue 13:00 - 17:00',
		];
		type Op = readonly ['del' | 'rep' | 'ins' | 'mov', number, number];
		const op = fc.tuple(
			fc.constantFrom('del', 'rep', 'ins', 'mov'),
			fc.nat(10),
			fc.nat(POOL.length - 1),
		);
		const edits = fc.array(op, { minLength: 0, maxLength: 4 });
		const apply = (base: readonly string[], ops: readonly Op[]): string[] => {
			const out = [...base];
			for (const [kind, i, j] of ops) {
				const at = out.length === 0 ? 0 : i % (out.length + (kind === 'ins' ? 1 : 0));
				const st = POOL[j] as string;
				if (kind === 'mov' && out.length > 1) {
					// A statement moved elsewhere (review round 5: moves past repeatable statements).
					const [moved] = out.splice(i % out.length, 1);
					out.splice(j % (out.length + 1), 0, moved as string);
				} else if (kind === 'mov') continue;
				else if (kind === 'del' && out.length > 0) out.splice(at, 1);
				else if (kind === 'rep' && out.length > 0) out.splice(at, 1, st);
				else out.splice(at, 0, st);
			}
			return out;
		};
		/** What a line sets: repeatable ones and tasks by their text, others by keyword. */
		const slot = (l: string): string =>
			/^(flags|task|depends|allocate|workinghours)\b/.test(l)
				? (l.split('\n')[0] ?? '').replace(/ #.*/, '')
				: (l.split(' ')[0] ?? '');
		/**
		 * The file: task t's body, then the file's last task as each side left it (kept, deleted,
		 * edited, or followed by another), with or without a final line break (review round 6: a
		 * side deleting the last block joined the line before it to the other side's block).
		 */
		const TAILS = {
			keep: 'task z "Z" {\n  effort 1d\n}',
			drop: '',
			edit: 'task z "Z" {\n  effort 5d\n}',
			more: 'task z "Z" {\n  effort 1d\n}\ntask w "W" {\n  effort 2d\n}',
		} as const;
		type Tail = keyof typeof TAILS;
		const tail = fc.record({
			end: fc.constantFrom<Tail>('keep', 'drop', 'edit', 'more'),
			nl: fc.boolean(),
		});
		const body = (ls: readonly string[], t: { end: Tail; nl: boolean }): string => {
			const text = `${H}resource ann "Ann"\ntask t "T" {\n${ls.map((l) => `  ${l}\n`).join('')}}\n${TAILS[t.end]}`;
			const trimmed = text.replace(/\n+$/, '');
			return t.nl ? `${trimmed}\n` : trimmed;
		};
		const SEED =
			process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };

		it('take ours and take theirs, both ways round, keep what both sides hold and double nothing', () => {
			fc.assert(
				fc.property(
					fc.subarray(BASE, { minLength: 1 }),
					edits,
					edits,
					fc.boolean(),
					tail,
					tail,
					(base, ea, eb, nl, za, zb) => {
						const [a, b] = [apply(base, ea), apply(base, eb)];
						// A side that says one value twice (two `priority`s), which no edit makes.
						const once = (ls: readonly string[]): boolean =>
							new Set(ls.map(slot)).size === ls.length;
						fc.pre(once(a) && once(b));
						const [to, ta, tb] = [body(base, { end: 'keep', nl }), body(a, za), body(b, zb)];
						const f = (t: string): Record<string, string> => ({ 'plan.tjp': t });
						const why = `${to}---\n${ta}---\n${tb}`;
						expect(
							resolutionProblems('plan.tjp', f(to), f(ta), f(tb), merge1(to, ta, tb)),
							why,
						).toEqual([]);
						expect(
							resolutionProblems('plan.tjp', f(to), f(tb), f(ta), merge1(to, tb, ta)),
							why,
						).toEqual([]);
					},
				),
				{ ...SEED, numRuns: Number(process.env['MERGE_RUNS'] ?? 60) * 5 },
			);
		});
	},
);
