// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { EngineMessage } from '../../../engine/protocol';
import { laterThan, tasksNamed, wayOut } from './freeze-out';
import { setup } from './testing';

const PLAN = `project p "P" 2026-01-05 +2m
resource ann "Ann"
task a "A" { effort 5d allocate ann }
task g "G" {
  depends a
  task b "B" { effort 1d allocate ann }
  task c "C" { depends !b { onstart } effort 1d allocate ann }
}
task d "D" { precedes e effort 1d allocate ann }
task e "E" { depends g.c effort 1d allocate ann }
task far "Far" { effort 1d allocate ann }
`;
const book = (...tasks: string[]): string =>
	`supplement resource ann {\n${tasks.map((t, i) => `  booking ${t} 2026-01-${10 + i}-09:00 +8h { overtime 2 }\n`).join('')}}\n`;
const message = (id: string, text: string, line: number | null = null): EngineMessage =>
	({ id, text, level: 'error', file: line === null ? null : 'plan.tjp', line }) as EngineMessage;

describe('laterThan', () => {
	const { snap, index } = setup(PLAN);
	const later = (t: string, ends?: boolean): string[] =>
		[...laterThan(snap, index, t, ends)].sort();
	it('follows chains, through the groups a task is in, and precedes', () => {
		expect(later('a')).toEqual(['e', 'g', 'g.b', 'g.c']);
		expect(later('g.b')).toEqual(['e', 'g.c']);
		expect(later('d')).toEqual(['e']);
		expect(later('g')).toEqual(['e']);
		expect(later('far')).toEqual([]);
	});
	it('leaves out what waits for the start alone, when only the end moves', () => {
		expect(later('g.b', true)).toEqual([]);
		expect(later('g.c', true)).toEqual(['e']);
		expect(later('d', true)).toEqual(['e']);
	});
});

describe('wayOut', () => {
	const { snap, index } = setup(PLAN + book('a', 'g.b', 'e', 'far'));
	it('clears the task in the way and the recorded work after it, whatever its place in the text', () => {
		const m = message(
			'task_pred_before',
			'Task g.b (2026-01-11) must start after end of task a (…)',
		);
		const out = wayOut(snap, index, m);
		expect(out?.tasks).toEqual(['g.b', 'e']);
		expect(out?.intent.intents[0]).toEqual({
			type: 'clearBookings',
			of: { task: 'g.b', resource: null },
			scenario: 'plan',
			start: null,
			end: null,
		});
	});
	it('takes the later of two tasks when the earlier is named first', () => {
		const m = message('task_succ_after', 'Task g.b must end before start of task e.');
		expect(wayOut(snap, index, m)?.tasks).toEqual(['e']);
	});
	it('takes a finished task that is to start later', () => {
		const m = message(
			'start_after_end',
			'The start time (…) of task g.b is after the end time (…).',
		);
		expect(wayOut(snap, index, m)?.tasks).toEqual(['g.b', 'e']);
	});
	it('goes by the line when no task is named', () => {
		const line = PLAN.split('\n').findIndex((l) => l.includes('task b ')) + 1;
		expect(wayOut(snap, index, message('container_booking', 'Cannot book', line))?.tasks).toEqual([
			'g.b',
			'e',
		]);
	});
	it('is null for other messages, and where nothing is recorded', () => {
		expect(wayOut(snap, index, message('undefd_function', 'Task a'))).toBeNull();
		const none = setup(PLAN);
		const m = message('task_pred_before', 'Task g.b must start after end of task a');
		expect(wayOut(none.snap, none.index, m)).toBeNull();
	});
	it('names only tasks of the plan', () => {
		expect(tasksNamed(index.tasks, message('x', 'Task g.b, task nobody and milestone e.'))).toEqual(
			['g.b', 'e'],
		);
	});
});
