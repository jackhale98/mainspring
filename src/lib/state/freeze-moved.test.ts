// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { SymbolIndex } from '../tjp/index';
import { movedRows } from './freeze-moved';

const index = { tasks: new Map([['a', { name: 'Design' }]]) } as unknown as SymbolIndex;
const project = { start: '2026-01-05T00:00:00Z', timezone: 'UTC' };
/** Minutes since the start of `project`. */
const at = (day: number, hour = 0): number => (day * 24 + hour) * 60;

describe('movedRows', () => {
	it('says a start and a finish as days, and only the ones that differ', () => {
		const [row] = movedRows(
			[
				{
					task: 'a',
					from: { start: at(0, 9), end: at(3, 17) },
					to: { start: at(0, 9), end: at(7, 17) },
				},
			],
			index,
			project,
			'en-US',
		);
		expect(row).toEqual({
			task: 'a',
			name: 'Design',
			start: null,
			finish: { from: 'Jan 8', to: 'Jan 12' },
		});
	});

	it('takes a finish at midnight as the day before, and says times where the day stays', () => {
		const [row] = movedRows(
			[{ task: 'b', from: { start: at(0, 9), end: at(1) }, to: { start: at(0, 13), end: at(2) } }],
			index,
			project,
			'en-US',
		);
		expect(row?.name).toBe('b');
		expect(row?.start?.from).toMatch(/Jan 5.*9:00/);
		expect(row?.start?.to).toMatch(/Jan 5.*1:00/);
		expect(row?.finish).toEqual({ from: 'Jan 5', to: 'Jan 6' });
	});

	it('says when a task is not scheduled', () => {
		const [row] = movedRows(
			[{ task: 'a', from: { start: at(0), end: at(1) }, to: { start: null, end: null } }],
			index,
			project,
			'en-US',
		);
		expect(row?.finish).toEqual({ from: 'Jan 5', to: 'not scheduled' });
	});
});
