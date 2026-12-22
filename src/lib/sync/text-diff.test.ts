// SPDX-License-Identifier: GPL-2.0-or-later
// The lines that differ between two texts (text-diff.ts), as the Commit sheet shows them.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fileDiff, type FileDiff } from './text-diff';

const show = (d: FileDiff): string[][] =>
	d.hunks.map((h) =>
		h.map(
			(r) => `${{ same: ' ', del: '-', add: '+' }[r.kind]}${r.old ?? ''}:${r.now ?? ''} ${r.text}`,
		),
	);
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}\n`);

describe('fileDiff', () => {
	it('shows a changed line with three lines around it, and marks what differs in it', () => {
		const a = lines(10);
		a[4] = '  effort 3d\n';
		const b = [...a];
		b[4] = '  effort 5d\n';
		const d = fileDiff(a.join(''), b.join(''));
		expect([d.added, d.removed]).toEqual([1, 1]);
		expect(show(d)).toEqual([
			[
				' 2:2 line 2',
				' 3:3 line 3',
				' 4:4 line 4',
				'-5:   effort 3d',
				'+:5   effort 5d',
				' 6:6 line 6',
				' 7:7 line 7',
				' 8:8 line 8',
			],
		]);
		expect(d.hunks[0]!.filter((r) => r.kind !== 'same').map((r) => r.mark)).toEqual([
			[9, 10],
			[9, 10],
		]);
	});

	it('numbers both sides after an added line, joins near changes and parts far ones', () => {
		const a = lines(30);
		const b = [...a];
		b.splice(2, 0, 'new\n');
		b[8] = 'near\n';
		b[25] = 'far\n';
		const d = fileDiff(a.join(''), b.join(''));
		expect(d.hunks).toHaveLength(2);
		expect(show(d)[0]).toContain('+:3 new');
		expect(show(d)[0]).toContain(' 3:4 line 3');
		expect(show(d)[0]).toContain('+:9 near');
		expect(show(d)[1]!.at(-1)).toBe(' 28:29 line 28');
	});

	it('says a new file, a removed one, and nothing for equal texts', () => {
		expect(fileDiff(null, 'a\nb\n')).toMatchObject({ added: 2, removed: 0 });
		expect(fileDiff('a\nb\n', null)).toMatchObject({ added: 0, removed: 2 });
		expect(fileDiff('a\n', 'a\n')).toEqual({ added: 0, removed: 0, hunks: [] });
	});

	it('shows a change of line ends alone', () => {
		const end = fileDiff('a\nb', 'a\nb\n').hunks[0]!;
		expect(end.map((r) => [r.kind, r.noEnd])).toEqual([
			['same', false],
			['del', true],
			['add', false],
		]);
		expect(fileDiff('a\r\n', 'a\n').hunks[0]![0]!.text).toBe('a␍');
	});

	it('accounts for every changed line, in order', () => {
		const text = fc
			.array(fc.constantFrom('a', 'b', '}', 'task x'), { maxLength: 30 })
			.map((l) => l.map((s) => `${s}\n`).join(''));
		fc.assert(
			fc.property(text, text, (a, b) => {
				const d = fileDiff(a, b);
				const rows = d.hunks.flat();
				const o = a.split('\n');
				const x = b.split('\n');
				for (const r of rows) {
					if (r.old !== null) expect(o[r.old - 1]).toBe(r.text);
					if (r.now !== null) expect(x[r.now - 1]).toBe(r.text);
				}
				// Taking out the removed lines and putting in the added ones gives the new text.
				const gone = new Set(rows.filter((r) => r.kind === 'del').map((r) => r.old));
				const kept = o.slice(0, -1).filter((_, i) => !gone.has(i + 1));
				for (const r of rows) if (r.kind === 'add') kept.splice(r.now! - 1, 0, r.text);
				expect(kept).toEqual(x.slice(0, -1));
				expect(d.added - d.removed).toBe(x.length - o.length);
			}),
		);
	});
});
