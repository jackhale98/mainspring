// SPDX-License-Identifier: GPL-2.0-or-later
// checkMove: the answer for a file that is not there yet, and whether the reading order changes.
import { describe, expect, it } from 'vitest';
import type { PropertyKind } from '../index';
import { checkMove } from './file-move-check';
import { setup } from './testing';

const FILES = {
	'plan.tjp':
		'project p "P" 2026-01-05 +2m\nresource r "R"\ntask a "A" { task b "B" { duration 1d } }\ntask c "C" { duration 1d }\ninclude "x.tji"\n',
	'x.tji': 'task x "X" { duration 1d }\n',
};
const check = (
	kind: PropertyKind,
	id: string,
	file: string,
	files: Record<string, string> = FILES,
) => {
	const s = setup(files);
	const r = checkMove(s.snap, s.index, { type: 'moveToFile', kind, id, file });
	expect(s.snap.files.size).toBe(Object.keys(files).length);
	return [r.refusal?.reason ?? 'ok', r.reordered];
};

describe('checkMove', () => {
	it('answers for a new file, which keeps a top-level task in its place', () => {
		expect(check('task', 'a', 'new.tji')).toEqual(['ok', false]);
		expect(check('resource', 'r', 'new.tji')).toEqual(['ok', false]);
	});
	it('says when the tasks are read in another order', () => {
		expect(check('task', 'a', 'x.tji')).toEqual(['ok', true]);
	});
	it('says when they are not', () => {
		const files = { ...FILES, 'x.tji': '' };
		expect(check('task', 'c', 'x.tji', files)).toEqual(['ok', false]);
	});
	it('gives the refusal', () => {
		expect(check('task', 'a', 'plan.tjp')).toEqual(['already-set', false]);
		expect(check('task', 'gone', 'x.tji')).toEqual(['unknown-target', false]);
	});
});
