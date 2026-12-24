// SPDX-License-Identifier: GPL-2.0-or-later
// What both sides add alike is added once, and no comment goes with the copy left out (comments.ts): it is
// kept, or it is in a conflict. Fixed cases, then random ones. FC_SEED fixes their seed, MERGE_RUNS sizes them.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseTjp, syntaxIssues, textOf as docOf } from '../document';
import { statementsIn } from '../tree';
import { fuller } from './comments';
import { merge1, resolveEach } from './testing';

const SEED = process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };
const RUNS = Number(process.env['MERGE_RUNS'] ?? 60);

const P = 'project p "P" 2026-01-05 +2m\n';
const task = (id: string, body = 'effort 1d') => `task ${id} "${id}" {\n  ${body}\n}\n`;
const group = (body: string) => `task g "G" {\n${body}}\n`;
const NOTE = 'journalentry 2026-01-06 "n"';
const THREE = 'effort 1d\n  complete 3\n  note "n"';

/** What the sides start from, ours' text, and theirs' with the comment. */
const cases: ReadonlyArray<readonly [string, string, string, string]> = [
	['a task at one place', P, P + task('x'), `${P}# why\n${task('x')}`],
	['a task, then one more', P, P + task('x'), `${P}# why\n${task('x')}${task('z')}`],
	[
		'a task at two places in a group',
		P + group(task('m') + task('n')),
		P + group(task('x') + task('m') + task('n')),
		P + group(`${task('m')}${task('n')}# why\n${task('x')}`),
	],
	[
		'a dependency',
		P + task('a') + task('b'),
		P + task('a') + task('b', 'effort 1d\n  depends !a'),
		P + task('a') + task('b', 'effort 1d\n  /* why */\n  depends !a'),
	],
	[
		'a value at two places',
		P + task('b', THREE),
		P + task('b', `priority 7\n  ${THREE}`),
		P + task('b', `${THREE}\n  # why\n  priority 7`),
	],
	[
		'a value after which it stands',
		P + task('b'),
		P + task('b', 'effort 1d\n  priority 7'),
		P + task('b', 'effort 1d\n  priority 7 # why'),
	],
	[
		'in a task that had no braces',
		`${P}task b "B"\n`,
		P + task('b'),
		P + task('b', '# why\n  effort 1d'),
	],
	[
		'on one line',
		`${P}task b "B" { effort 1d }\n`,
		`${P}task b "B" { effort 1d priority 7 }\n`,
		`${P}task b "B" { effort 1d /* why */ priority 7 }\n`,
	],
	[
		'a status note',
		P + task('b'),
		P + task('b', `effort 1d\n  ${NOTE}`),
		P + task('b', `effort 1d\n  # why\n  ${NOTE}`),
	],
];
const textOf = (m: { files: ReadonlyMap<string, string> }): string => m.files.get('plan.tjp') ?? '';

describe('a comment only one side wrote beside what both added', () => {
	it.each(cases)('%s: is kept, whichever side is ours', (_, base, plain, commented) => {
		for (const [a, b] of [
			[plain, commented],
			[commented, plain],
		] as const) {
			const m = merge1(base, a, b);
			expect(m.conflicts).toEqual([]);
			expect(textOf(m)).toBe(commented);
		}
	});

	it.each(cases)('%s: another comment on each side is a question', (_, base, plain, commented) => {
		const other = commented.replace('why', 'because');
		const m = merge1(base, other, commented);
		expect(m.conflicts).toHaveLength(1);
		expect(textOf({ files: resolveEach(m, 'ours') })).toBe(other);
		expect(textOf({ files: resolveEach(m, 'theirs') })).toBe(commented);
		// Without their comments the two are the same.
		expect(merge1(base, plain, plain).conflicts).toEqual([]);
	});
});

describe('fuller', () => {
	const first = (text: string) => [statementsIn(parseTjp(text).topNode).at(-1)!, text] as const;
	const of = (a: string, b: string) => fuller(...first(a), ...first(b));

	it('is the side with the comments of both, above and after, whatever their order', () => {
		const t = 'task x "X"';
		expect(of(t, t)).toBe(1);
		expect(of(t, `# a\n${t}`)).toBe(2);
		expect(of(`# a\n\n// b\n${t}`, `// b\n# a\n${t}\n`)).toBe(1);
		expect(of(`# a\n${t}`, `# a\n${t} # b`)).toBe(2);
		expect(of(`# a\n${t}`, `# b\n${t}`)).toBeNull();
	});

	it('leaves out the comment that ends the line of the statement before', () => {
		expect(of('task a "A" # its own\ntask x "X"', 'task a "A"\ntask x "X"')).toBe(1);
		expect(of('task a "A"\ntask x "X"', 'task a "A" # its own\ntask x "X"')).toBe(1);
	});
});

interface Added {
	readonly what: number;
	readonly above: string;
	readonly after: string;
	readonly at: number;
}

it('no comment is lost without a question, and nothing is declared twice', () => {
	const values = [
		'priority 7',
		'note "n"',
		'depends !a',
		'depends !b',
		'allocate r',
		NOTE,
		'responsible r',
	];
	const added = fc.array(
		fc.record({
			what: fc.nat(values.length + 2),
			above: fc.constantFrom('', '', '# one', '# two', '/* three */', '// four'),
			after: fc.constantFrom('', '', '', ' # five'),
			at: fc.nat(6),
		}),
		{ maxLength: 4 },
	);
	const HEAD = `${P}resource r "R"\n`;
	const base = [
		HEAD,
		task('a'),
		task('b'),
		'task g "G" {\n',
		'  effort 1d\n',
		'  complete 3\n',
		'}\n',
	];
	const side = (
		s: string,
		list: readonly Added[],
		one: boolean,
	): { text: string; comments: string[] } => {
		const lines = base.map((l) => [l]);
		const seen = new Set<number>();
		const comments: string[] = [];
		list.forEach((x, i) => {
			if (seen.has(x.what)) return;
			seen.add(x.what);
			const inGroup = x.what < values.length;
			const indent = inGroup ? '  ' : '';
			const said = inGroup ? values[x.what]! : `task new${x.what} "N" { effort 2d }`;
			// The same comment from both sides now and then, else one of its own.
			const name = (c: string): string =>
				c === '' ? '' : `${c.replace(' */', '')}${i % 2 ? s : ''}${c.includes('*/') ? ' */' : ''}`;
			const [above, after] = [name(x.above), name(x.after)];
			for (const c of [above, after]) if (c) comments.push(c.trim());
			const at = inGroup ? 3 + (x.at % 3) : x.at % 3;
			lines[at]!.push(`${above ? `${indent}${above}\n` : ''}${indent}${said}${after}\n`);
		});
		const rows = lines.map((l) => l.join(''));
		// The group on one line. Not with comments in it: the merge can then say a dependency that both
		// added twice, which TaskJuggler refuses.
		const inside = rows.slice(3, 6).join('');
		if (one && !/#|\/[/*]/.test(inside))
			rows.splice(
				3,
				4,
				`task g "G" { ${inside.slice(inside.indexOf('\n') + 1).replace(/\s+/g, ' ')}}\n`,
			);
		return { text: rows.join(''), comments };
	};
	const met = { clean: 0, conflict: 0 };
	fc.assert(
		fc.property(added, added, fc.boolean(), (x, y, one) => {
			const [a, b] = [side('A', x, one), side('B', y, one)];
			for (const [ours, theirs] of [
				[a, b],
				[b, a],
			] as const) {
				const m = merge1(base.join(''), ours.text, theirs.text);
				met[m.conflicts.length > 0 ? 'conflict' : 'clean']++;
				const shown = [textOf(m), ...m.conflicts.flatMap((c) => [c.ours, c.theirs])].join('\n');
				for (const c of [...ours.comments, ...theirs.comments]) expect(shown).toContain(c);
				for (const take of ['ours', 'theirs'] as const) {
					const text = textOf({ files: resolveEach(m, take) });
					expect(syntaxIssues(parseTjp(text), docOf(text))).toEqual([]);
					for (const what of [
						...values,
						`task new${values.length} `,
						`task new${values.length + 1} `,
					])
						expect(text.split(what).length - 1, what).toBeLessThanOrEqual(1);
				}
			}
		}),
		{ ...SEED, numRuns: RUNS * 5 },
	);
	expect(met.clean).toBeGreaterThan(100);
	expect(met.conflict).toBeGreaterThan(20);
}, 60_000);
