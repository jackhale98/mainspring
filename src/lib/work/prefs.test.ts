// SPDX-License-Identifier: GPL-2.0-or-later
import { expect, it } from 'vitest';
import {
	readWorkPerson,
	readIssueLayout,
	readWorkSegment,
	workSegmentKey,
	writeWorkPerson,
	writeIssueLayout,
	writeWorkSegment,
} from './prefs';

it('remembers the segment and the person per plan, and falls back to My work', () => {
	const map = new Map<string, string>();
	const s = {
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => void map.set(k, v),
	};
	expect(readWorkSegment(s, 'a')).toBe('mine');
	expect(readWorkPerson(s, 'a')).toBeNull();
	writeWorkSegment(s, 'a', 'board');
	writeWorkPerson(s, 'a', 'team.ana');
	expect([readWorkSegment(s, 'a'), readWorkPerson(s, 'a')]).toEqual(['board', 'team.ana']);
	expect([readWorkSegment(s, 'b'), readWorkPerson(s, 'b')]).toEqual(['mine', null]);
	expect(readIssueLayout(s, 'a')).toBe('list');
	writeIssueLayout(s, 'a', 'board');
	expect([readIssueLayout(s, 'a'), readIssueLayout(s, 'b')]).toEqual(['board', 'list']);
	map.set(workSegmentKey('a'), 'issues?');
	expect(readWorkSegment(s, 'a')).toBe('mine');
	expect(readWorkSegment(null, 'a')).toBe('mine');
});
