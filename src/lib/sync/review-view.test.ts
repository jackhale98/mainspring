// SPDX-License-Identifier: GPL-2.0-or-later
// What the review of a merge shows (review-view.ts; phase-4.md 26; T14 part two).
import { describe, expect, it } from 'vitest';
import type { TjpDiagnostic } from '../tjp/diagnostics-types';
import { SHOWN_LINES, bySeverity, changeOf, messageLine, placeOf, rowsOf } from './review-view';

const text = (...lines: string[]) => lines.join('\n');
const BASE = text('task x "X" {', '  effort 3d', '  allocate dev', '}', '');

describe('what a side changed in a file', () => {
	it('is nothing for the same text', () => {
		expect(changeOf(BASE, BASE)).toBeNull();
		expect(changeOf(null, null)).toBeNull();
	});

	it('is the lines between what it shares with the base at both ends', () => {
		const c = changeOf(BASE, BASE.replace('effort 3d', 'effort 8d'));
		expect(c).toEqual({
			kind: 'lines',
			line: 2,
			removed: ['  effort 3d'],
			added: ['  effort 8d'],
			hidden: 0,
		});
	});

	it('is an insertion or a deletion when only one side has lines', () => {
		const added = changeOf(
			BASE,
			BASE.replace('  effort 3d\n', '  effort 3d\n  maxend 2027-01-07\n'),
		);
		expect(added).toMatchObject({
			kind: 'lines',
			line: 3,
			removed: [],
			added: ['  maxend 2027-01-07'],
		});
		const removed = changeOf(BASE, BASE.replace('  allocate dev\n', ''));
		expect(removed).toMatchObject({
			kind: 'lines',
			line: 3,
			removed: ['  allocate dev'],
			added: [],
		});
	});

	it('does not count the same line at both ends twice (repeated lines)', () => {
		const a = text('a', 'a', 'a');
		const b = text('a', 'a', 'a', 'a');
		const c = changeOf(a, b);
		expect(c?.kind).toBe('lines');
		if (c?.kind === 'lines') expect(c.added.length - c.removed.length).toBe(1);
	});

	it('is the file added or removed when a side has none', () => {
		expect(changeOf(null, 'x')).toEqual({ kind: 'added' });
		expect(changeOf('x', null)).toEqual({ kind: 'removed' });
	});

	it('shows only the first lines of a long block and says how many it left out', () => {
		const long = Array.from({ length: SHOWN_LINES + 4 }, (_, i) => `line ${i}`).join('\n');
		const c = changeOf('start\nend', `start\n${long}\nend`);
		expect(c).toMatchObject({ kind: 'lines', line: 2 });
		if (c?.kind === 'lines') {
			expect(c.added).toHaveLength(SHOWN_LINES);
			expect(c.hidden).toBe(4);
		}
	});
});

describe('the files a side changed', () => {
	it('lists each file one side or the other changed, with each side', () => {
		const rows = rowsOf([
			{ file: 'plan.tjp', base: BASE, ours: BASE.replace('3d', '8d'), theirs: BASE },
			{ file: 'team.tji', base: 'a', ours: 'a', theirs: 'a' },
			{ file: 'new.tji', base: null, ours: null, theirs: 'x' },
			{ file: 'both.tji', base: 'a\n', ours: 'b\n', theirs: 'c\n' },
		]);
		expect(rows.map((r) => r.file)).toEqual(['plan.tjp', 'new.tji', 'both.tji']);
		expect(rows[0]?.mine?.kind).toBe('lines');
		expect(rows[0]?.theirs).toBeNull();
		expect(rows[1]).toMatchObject({ mine: null, theirs: { kind: 'added' } });
		expect(rows[2]?.mine).not.toBeNull();
		expect(rows[2]?.theirs).not.toBeNull();
	});
});

describe('the messages', () => {
	const d = (severity: 'error' | 'warning', over: Partial<TjpDiagnostic> = {}): TjpDiagnostic => ({
		file: 'plan.tjp',
		from: 3,
		to: 9,
		severity,
		source: 'engine',
		messageId: 'm',
		message: 'The end is too late.',
		hint: null,
		scenario: null,
		precision: 'statement',
		line: 4,
		column: 1,
		revision: 1,
		stale: false,
		...over,
	});

	it('splits errors from warnings, keeping the order', () => {
		const list = [d('warning'), d('error'), d('warning', { messageId: 'n' })];
		const { errors, warnings } = bySeverity(list);
		expect(errors).toHaveLength(1);
		expect(warnings.map((w) => w.messageId)).toEqual(['m', 'n']);
	});

	it('reads as the message and its hint', () => {
		expect(messageLine(d('error'))).toBe('The end is too late.');
		expect(messageLine(d('error', { hint: 'Did you mean 5d?' }))).toBe(
			'The end is too late. Did you mean 5d?',
		);
	});

	it('has a place for "Show in text" only when the message has a file and a position', () => {
		expect(placeOf(d('error'))).toEqual({ file: 'plan.tjp', from: 3, to: 9 });
		expect(placeOf(d('error', { file: null }))).toBeNull();
		expect(placeOf(d('error', { precision: 'none' }))).toBeNull();
	});
});
