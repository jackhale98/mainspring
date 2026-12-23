// SPDX-License-Identifier: GPL-2.0-or-later
// The edits of a plan's baselines (baselines.ts), and the ids in them after a move (task-refs.ts).
import { describe, expect, it } from 'vitest';
import { parseBaselines } from '../../baselines/file';
import { applyIntent } from './apply';
import './baselines';
import { setup, textsAfter } from './testing';
import type { EditIntent } from './types';

const PLAN = `project p "P" 2026-01-05 +3m
task a "A" {
  task b "B" { duration 1d }
}
task c "C" { duration 1d depends a.b }
task d "D" { }
`;
const FILE = 'plan.baselines.tji';
const AT = Date.UTC(2026, 2, 2, 14, 30) / 60_000;
const set = (name: string): EditIntent => ({
	type: 'setBaseline',
	name,
	at: AT,
	tasks: ['a', 'a.b', 'c', 'd'].map((id) => ({
		id,
		name: id.toUpperCase(),
		start: AT,
		end: AT + 60,
	})),
});
const run = (files: Record<string, string>, i: EditIntent) => {
	const s = setup(files);
	return { s, r: applyIntent(s.snap, s.index, i) };
};
const after = (files: Record<string, string>, i: EditIntent): Record<string, string> => {
	const { s, r } = run(files, i);
	return textsAfter(s.snap, r);
};
const why = (files: Record<string, string>, i: EditIntent): unknown => {
	const { r } = run(files, i);
	return 'reason' in r ? r.reason : r;
};
const names = (files: Record<string, string>) =>
	parseBaselines(files[FILE] ?? '').map((b) => [b.id, b.name]);

const one = after({ 'plan.tjp': PLAN, [FILE]: '' }, set(' First '));
const two = after(one, set('Second "x"'));

describe('baselines', () => {
	it('are set at the end, each with an id of its own, and the plan is not touched', () => {
		expect(one[FILE])
			.toBe(`# Baselines of plan.tjp, kept by Mainspring. TaskJuggler does not read this file.
#
# baseline bhl606j4 "First" 2026-03-02T14:30Z
# task a 2026-03-02T14:30Z 2026-03-02T15:30Z "A"
# task a.b 2026-03-02T14:30Z 2026-03-02T15:30Z "A.B"
# task c 2026-03-02T14:30Z 2026-03-02T15:30Z "C"
# task d 2026-03-02T14:30Z 2026-03-02T15:30Z "D"
# end
`);
		expect(two[FILE]?.startsWith(one[FILE] ?? '-')).toBe(true);
		expect(names(two)).toEqual([
			['bhl606j4', 'First'],
			['bhl606vk', 'Second "x"'],
		]);
		expect(two['plan.tjp']).toBe(PLAN);
		// An id once used and deleted is free again; one of a line that does not read is not.
		const broken = { ...one, [FILE]: `${one[FILE]}# baseline bhl60653 no name\n` };
		expect(names(after(broken, set('Third')))).toEqual([
			['bhl606j4', 'First'],
			['bhl60753', 'Third'],
		]);
	});

	it('keep the line breaks of the file', () => {
		const crlf = { ...one, [FILE]: (one[FILE] ?? '').replace(/\n/g, '\r\n') };
		expect(after(crlf, set('Second'))[FILE]).not.toMatch(/[^\r]\n/);
	});

	it('get another name, and go, one by one', () => {
		const renamed = after(two, { type: 'renameBaseline', id: 'bhl606j4', name: 'Approved' });
		expect(names(renamed)).toEqual([
			['bhl606j4', 'Approved'],
			['bhl606vk', 'Second "x"'],
		]);
		expect(after(two, { type: 'deleteBaseline', id: 'bhl606vk' })).toEqual(one);
	});

	it('are refused for a name there is, no name, no file and no such baseline', () => {
		expect(why(one, set('first'))).toBe('id-collision');
		expect(why(two, { type: 'renameBaseline', id: 'bhl606j4', name: 'SECOND "x"' })).toBe(
			'id-collision',
		);
		expect(why(one, set(' '))).toBe('invalid-value');
		expect(why({ 'plan.tjp': PLAN }, set('First'))).toBe('unknown-target');
		expect(why(one, { type: 'deleteBaseline', id: 'b9' })).toBe('unknown-target');
	});
});

describe('the ids in a baseline', () => {
	const ids = (files: Record<string, string>) =>
		parseBaselines(files[FILE] ?? '').map((b) => b.tasks.map((t) => t.id));

	it('follow a move in the same edit, and stay for one that keeps the id', () => {
		const moved = after(two, { type: 'moveTask', task: 'a', parent: 'd', index: 0 });
		expect('plan.tjp' in moved && ids(moved)).toEqual([
			['d.a', 'd.a.b', 'c', 'd'],
			['d.a', 'd.a.b', 'c', 'd'],
		]);
		const reordered = after(two, { type: 'moveTask', task: 'c', parent: null, index: 0 });
		expect(reordered[FILE]).toBe(two[FILE]);
	});

	it('leave a deleted task its line when a moved one takes its id', () => {
		const plan = PLAN.replace('  task b "B" { duration 1d }\n', '').replace('depends a.b', '');
		const gone = { ...one, 'plan.tjp': plan };
		const moved = after(gone, { type: 'moveTask', task: 'c', parent: 'a', index: 0 });
		expect(ids(moved)).toEqual([['a', 'a.b', 'a.c', 'd']]);
		const text = (moved[FILE] ?? '').replace('task a.b ', 'task a.d ');
		const again = after(
			{ ...moved, [FILE]: text },
			{ type: 'moveTask', task: 'd', parent: 'a', index: 0 },
		);
		expect(ids(again)).toEqual([['a', 'a.d_2', 'a.c', 'a.d']]);
	});

	it('follow a new id', () => {
		const next = after(one, { type: 'renameTask', task: 'd', name: 'Delta', id: 'delta' });
		expect(next['plan.tjp']).toContain('task delta "Delta"');
		expect(ids(next)).toEqual([['a', 'a.b', 'c', 'delta']]);
	});
});
