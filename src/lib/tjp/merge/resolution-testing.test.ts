// SPDX-License-Identifier: GPL-2.0-or-later
// The resolution check itself (resolution-testing.ts), on merge results written out by hand: what
// it must report (T6 review round 5: mask4 and mask1d were hidden by counting a statement's text
// over the whole file or by owning block alone; two values of one attribute were not seen), and
// the correct merges it must not report.
import { describe, expect, it } from 'vitest';
import { resolutionProblems } from './resolution-testing';
import type { WorkspaceMerge } from './types';

const H = 'project p "P" 2027-01-04 +3m\nflags a, f\nresource dev "Dev"\n';
const t = (b: string): string => `task t "T" {\n  effort 1d\n  allocate dev\n${b}}\n`;
const u = (b: string): string => `task u "U" {\n  effort 1d\n  allocate dev\n${b}}\n`;
const nest = (p: string, b: string): string =>
	`task ${p} "${p}" {\n  task x "X" {\n    effort 1d\n    allocate dev\n${b}  }\n}\n`;

/** The problems of a clean merge whose result is `merged`. */
function clean(ours: string, theirs: string, merged: string, base = H): string[] {
	const m: WorkspaceMerge = { files: new Map([['plan.tjp', merged]]), conflicts: [] };
	const f = (text: string): Record<string, string> => ({ 'plan.tjp': text });
	return resolutionProblems('plan.tjp', f(base), f(ours), f(theirs), m);
}

describe('what the resolution check reports', () => {
	it('a statement doubled in its block, though another block lost its copy (mask4)', () => {
		const p = clean(
			`${H}${t('  note "k"\n  flags a\n')}${u('')}`,
			`${H}${t('  flags a\n  note "k"\n  flags f\n')}${u('  note "k"\n')}`,
			`${H}${t('  note "k"\n  flags a\n  note "k"\n  flags f\n')}${u('')}`,
		);
		expect(p).toContain('clean: doubled plan.tjp/task:task:t|note "k"');
		expect(p).toContain('clean: said twice plan.tjp/task:task:t|note');
	});

	it('a statement doubled in one of two blocks with the same id under other parents (mask1d)', () => {
		const p = clean(
			`${H}${nest('p1', '    note "k"\n    flags a\n')}${nest('p2', '    note "k"\n')}`,
			`${H}${nest('p1', '    flags a\n    note "k"\n    flags f\n')}${nest('p2', '')}`,
			`${H}${nest('p1', '    note "k"\n    flags a\n    note "k"\n    flags f\n')}${nest('p2', '')}`,
		);
		expect(p).toContain('clean: doubled plan.tjp/task:task:p1/task:task:x|note "k"');
	});

	it('one attribute said twice with two values (moveDiff)', () => {
		const p = clean(
			`${H}${t('  priority 700\n  flags a\n')}`,
			`${H}${t('  flags a\n  priority 900\n  flags f\n')}`,
			`${H}${t('  priority 700\n  flags a\n  priority 900\n  flags f\n')}`,
		);
		expect(p).toEqual(['clean: said twice plan.tjp/task:task:t|priority']);
	});

	it('a resource declared where neither side has it', () => {
		const rev = (inner: string): string =>
			`${H}resource rev "Rev" {\n  resource a "A"\n${inner}}\n`;
		const p = clean(
			`${rev('')}resource joe "Joe"\n`,
			rev('  resource joe "Joe K"\n'),
			`${rev('')}resource joe "Joe K"\n`,
		);
		expect(p).toContain('clean: misplaced plan.tjp|resource joe "Joe K"');
	});
});

describe('a token glued to a line only one side holds (review round 6, fab2)', () => {
	const P = 'project p "P" 2027-01-04 +3m\n';
	const z = 'task z "Z" {\n  effort 1d\n}\n';
	const cases: Record<string, [string, string, string, string]> = {
		breaksToken: [`${P}flags a, f`, `${P}flags a, f`, `${P}flags a, f\n${z}`, `${P}flags a, f${z}`],
		afterQuote: [
			`${P}resource a "A"`,
			`${P}resource a "A"`,
			`${P}resource a "A"\n${z}`,
			`${P}resource a "A"${z}`,
		],
		oneSided: [P, `${P}flags a, f`, `${P}${z}`, `${P}flags a, f${z}`],
		secondCopy: [
			`${P}task t "T" {\n  flags a\n}\n`,
			`${P}task t "T" {\n  flags a\n  flags a\n}\n`,
			`${P}task t "T" {\n  flags a\n  flags a\n}\n`,
			`${P}task t "T" {\n  flags a\n  flags aflags a\n}\n`,
		],
	};
	for (const [name, [o, a, b, merged]] of Object.entries(cases)) {
		it(name, () => {
			expect(clean(a, b, merged, o)).not.toEqual([]);
		});
	}
});

describe('what it does not report', () => {
	it('a statement edited by one side in a task the other renamed', () => {
		const p = clean(
			`${H}task t2 "T" {\n  effort 1d\n  note "n"\n}\n`,
			`${H}task t "T" {\n  effort 1d\n  note "k"\n}\n`,
			`${H}task t2 "T" {\n  effort 1d\n  note "k"\n}\n`,
		);
		expect(p).toEqual([]);
	});

	it('a resource one side alone moved into another (seed 993733630)', () => {
		const at = (team: string, dee: string): string =>
			`${H}resource team "Team" {\n${team}}\nresource dee "Dee" {\n${dee}}\n`;
		const cy = '  resource cy "Cy"\n';
		const base = at(cy, '');
		expect(
			clean(
				at('', cy),
				base.replace('flags a, f', 'flags a'),
				at('', cy).replace('flags a, f', 'flags a'),
				base,
			),
		).toEqual([]);
	});

	it('two edits to different lines of one statement, merged', () => {
		const leaves = (a: string, b: string): string =>
			`${H}leaves holiday "${a}" 2027-01-05,\n       holiday "${b}" 2027-02-01\n`;
		expect(clean(leaves('X', 'B'), leaves('A', 'Y'), leaves('X', 'Y'))).toEqual([]);
	});
});
