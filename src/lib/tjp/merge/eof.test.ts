// SPDX-License-Identifier: GPL-2.0-or-later
// Files without a final line break (review round 6): a side that deleted the file's last block
// ends on the line before it, without a line break. No merge and no choice may join that line to
// the other side's block (`…+1mtask a "A" {`, `}task z`): keyed.ts `deleted` puts the kept
// block on a line of its own (`emit`), and resolve.ts puts a line break between a chosen text
// and a token it would otherwise run into.
import { describe, expect, it } from 'vitest';
import { both, kinds } from './swap-testing';
import { merge1, resolveEach } from './testing';

const P = 'project p "P" 2027-01-04 +1m';
const task = (id: string, effort: string): string =>
	`\ntask ${id} "${id.toUpperCase()}" {\n  effort ${effort}\n}`;

/** Every resolution of both orders, by order and choice. */
function resolutions(o: string, a: string, b: string): string[] {
	const out: string[] = [];
	for (const [x, y] of [
		[a, b],
		[b, a],
	] as const) {
		const m = merge1(o, x, y);
		if (m.conflicts.length === 0) out.push(m.files.get('plan.tjp') ?? '');
		else
			for (const t of ['ours', 'theirs'] as const)
				out.push(resolveEach(m, t).get('plan.tjp') ?? '');
	}
	return out;
}

const glued = (t: string): boolean => /[^\s{]task /.test(t) || /\+1m\S/.test(t);

describe('a side deletes the last block of a file without a final line break', () => {
	it('the other side edited it: the block stays on its own line (review round 6)', () => {
		const [o, a, b] = [P + task('a', '3d'), P + task('a', '5d'), P];
		const r = both(o, a, b);
		expect(kinds(r.c)).toEqual(['block|deleted-theirs']);
		const all = resolutions(o, a, b);
		for (const t of all) expect(glued(t), t).toBe(false);
		expect(all).toContain(P + task('a', '5d'));
	});

	it('the other side kept it after another task', () => {
		const [o, a, b] = [
			P + task('t', '1d') + task('z', '1d'),
			P + task('t', '1d') + task('z', '5d'),
			P + task('t', '1d'),
		];
		both(o, a, b);
		for (const t of resolutions(o, a, b)) expect(glued(t), t).toBe(false);
	});

	it('the other side kept it and appended a block: Take theirs of an empty region', () => {
		const [o, a, b] = [
			P + task('t', '1d') + task('z', '1d'),
			P + task('t', '1d') + task('z', '1d') + task('w', '2d'),
			P + task('t', '1d'),
		];
		both(o, a, b);
		for (const t of resolutions(o, a, b)) expect(glued(t), t).toBe(false);
	});
});

describe('a choice in a one-line body is that side’s text exactly (review round 6, low)', () => {
	it('Keep mine and Take theirs put no line break after the `{`', () => {
		const H = 'project p "P" 2027-01-04 +1m\n';
		const [o, a, b] = [
			`${H}task t "T" {flags a}\n`,
			`${H}task t "T" {task x "X" {effort 1d}}\n`,
			`${H}task t "T" {task y "Y" {effort 2d}}\n`,
		];
		const m = merge1(o, a, b);
		expect(m.conflicts.length).toBeGreaterThan(0);
		expect(resolveEach(m, 'ours').get('plan.tjp')).toBe(a);
		expect(resolveEach(m, 'theirs').get('plan.tjp')).toBe(b);
	});
});
