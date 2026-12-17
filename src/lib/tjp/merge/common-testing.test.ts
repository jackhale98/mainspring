// SPDX-License-Identifier: GPL-2.0-or-later
// The common edits of two sides (common-testing.ts), and the nightly 2026-12-10 case
// (tests/fixtures/merge/shared-fix): a parent and its child renamed on adjacent header lines, one
// name with escaped quotes, and one `removeAttr note` made by both sides. The merge takes both
// renames and the common removal once; the property's reference for the counts is the base with
// that removal made.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { commonEdits, commonText } from './common-testing';
import { merge1 } from './testing';

const fixture = (name: string): string =>
	readFileSync(
		new URL(`../../../../tests/fixtures/merge/shared-fix/${name}.tjp`, import.meta.url),
		'utf8',
	);

const P = 'project p "P" 2027-01-04 +3m\n';
const plan = (t: string, u: string): string =>
	`${P}task t "T" {\n  effort 1d\n${t}}\ntask u "U" {\n  effort 2d\n${u}}\n`;

describe('commonText', () => {
	it('keeps a removal both sides made, and drops what only one side made', () => {
		const o = plan('  note "a"\n  priority 300\n', '  note "b"\n');
		const a = plan('  priority 300\n', '  note "b"\n  priority 9\n');
		const b = plan('  priority 300\n', '');
		expect(commonText(o, a, b)).toBe(plan('  priority 300\n', '  note "b"\n'));
	});

	it('keeps a line both sides changed alike, not one they changed differently', () => {
		const o = plan('  note "a"\n', '  note "b"\n');
		const a = plan('  note "k"\n', '  note "x"\n');
		const b = plan('  note "k"\n', '  note "y"\n');
		expect(commonText(o, a, b)).toBe(plan('  note "k"\n', '  note "b"\n'));
	});

	it('is the base when a side made nothing, and a side when both are equal', () => {
		const o = plan('', '');
		const a = plan('  note "k"\n', '');
		expect(commonText(o, a, o)).toBe(o);
		expect(commonText(o, o, a)).toBe(o);
		expect(commonText(o, a, a)).toBe(a);
	});

	it('keeps text without a final line break', () => {
		const o = `${P}task t "T" {\n  note "a"\n  effort 1d\n}`;
		const a = `${P}task t "T" {\n  effort 1d\n}`;
		expect(commonText(o, a, `${P}task t "T" {\n  effort 1d\n}\n`)).toBe(a);
	});
});

describe('commonEdits', () => {
	it('adds a file both sides added alike, and removes one both removed', () => {
		const base = { 'plan.tjp': P, 'gone.tji': 'x\n', 'kept.tji': 'y\n' };
		const a = { 'plan.tjp': P, 'new.tji': 'n\n', 'own.tji': 'o\n' };
		const b = { 'plan.tjp': P, 'new.tji': 'n\n', 'kept.tji': 'y\n' };
		expect(commonEdits(base, a, b)).toEqual({ 'plan.tjp': P, 'kept.tji': 'y\n', 'new.tji': 'n\n' });
	});
});

describe('the nightly 2026-12-10 case (seed 1130184382)', () => {
	const [base, ours, theirs] = [fixture('base'), fixture('ours'), fixture('theirs')];

	it('merges clean with both renames and the common removal once', () => {
		for (const [x, y] of [
			[ours, theirs],
			[theirs, ours],
		] as const) {
			const m = merge1(base, x, y);
			expect(m.conflicts).toEqual([]);
			expect(m.files.get('plan.tjp')).toBe(fixture('merged'));
		}
		const merged = fixture('merged');
		expect(merged).toContain('task test "Cafe au lait" {\n\ttask docs "Say \\"hi\\"" {\n');
		expect(merged.match(/note "added in a supplement"/g)).toHaveLength(1);
		expect(merged.match(/note "ask the owner"/g)).toHaveLength(1);
	});

	it('finds the common removal, and none of either side’s own edits', () => {
		const common = commonEdits({ 'plan.tjp': base }, { 'plan.tjp': ours }, { 'plan.tjp': theirs });
		const lines = base.split('\n');
		// The infra task's note (line 39) and its supplement's note (line 84), 1-based.
		expect(lines[38]).toBe('\t\t\t\tnote "ask the owner"');
		expect(lines[83]).toBe('\tnote "added in a supplement"');
		const want = lines.filter((_, i) => i !== 38 && i !== 83).join('\n');
		expect(common).toEqual({ 'plan.tjp': want });
	});
});

describe('similar shapes merge clean', () => {
	const tree = (p: string, c: string, body = ''): string =>
		`${P}task p ${p} {\n  task c ${c} {\n    effort 1d\n${body}  }\n}\n`;

	it('a parent and its child renamed on adjacent lines, names with escaped quotes', () => {
		const o = tree('"P"', '"C"');
		const a = tree('"P"', '"Say \\"hi\\""');
		const b = tree('"Caf\\"e\\" \\\\ au lait"', '"C"');
		const want = tree('"Caf\\"e\\" \\\\ au lait"', '"Say \\"hi\\""');
		for (const [x, y] of [
			[a, b],
			[b, a],
		] as const) {
			const m = merge1(o, x, y);
			expect(m.conflicts).toEqual([]);
			expect(m.files.get('plan.tjp')).toBe(want);
		}
	});

	it('both sides remove a note from a body and its supplement; one renames the parent', () => {
		const supp = 'supplement task p.c {\n  note "s"\n}\n';
		const o = tree('"P"', '"C"', '    note "n"\n') + supp;
		const a = tree('"P"', '"C"') + 'supplement task p.c {\n}\n';
		const b = tree('"Q"', '"C"') + 'supplement task p.c {\n}\n';
		const m = merge1(o, a, b);
		expect(m.conflicts).toEqual([]);
		expect(m.files.get('plan.tjp')).toBe(b);
	});
});
