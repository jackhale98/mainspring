// SPDX-License-Identifier: GPL-2.0-or-later
// Where an edit goes while a scenario below the top one is on screen (intents-scenario.ts).
import { describe, expect, it } from 'vitest';
import type { BatchIntent, EditIntent } from '../tjp/edit/types';
import type { SymbolIndex } from '../tjp/index';
import { setup } from '../tjp/edit/testing';
import { inScenario, scenarioLabel } from './intents-scenario';

const SHOWN = { id: 'actual', name: 'Actual' };
const set = (attr: string, value = '1'): BatchIntent =>
	({ type: 'setAttr', task: 'a', attr, value }) as BatchIntent;
const LINK: EditIntent = { type: 'addDepends', task: 'a', target: 'b' };
const PLAN = `project p "P" 2026-01-05 +3m { scenario plan "Baseline" { scenario actual "Actual" } }
resource r "R"
task a "A" { booking r 2026-01-05 +1d plan:booking r 2026-01-06 +1d actual:booking r 2026-01-07 +1d }
`;
const { index } = setup(PLAN);
const label = (i: EditIntent, on: SymbolIndex = index): string =>
	scenarioLabel({ text: 'Edit', approx: false }, inScenario(i, 'actual'), SHOWN, on).text;

describe('an edit while Actual is on screen', () => {
	it('writes sizes, dates, progress and priority for it, and nothing else', () => {
		const attrs = ['effort', 'length', 'duration', 'start', 'end', 'complete', 'priority'];
		for (const a of attrs)
			expect(inScenario(set(a), 'actual')).toMatchObject({ scenario: 'actual' });
		for (const a of ['note', 'scheduling', 'milestone', 'minstart', 'flags'])
			expect(inScenario(set(a), 'actual')).toEqual(set(a));
		expect(inScenario(LINK, 'actual')).toBe(LINK);
		expect(inScenario({ type: 'removeAttr', task: 'a', attr: 'end' }, 'actual')).toMatchObject({
			scenario: 'actual',
		});
	});
	it('goes into each part of a batch, and leaves an intent that names its scenario', () => {
		const other = { ...set('effort'), scenario: 'late' } as BatchIntent;
		expect(inScenario({ type: 'batch', intents: [set('effort'), other] }, 'actual')).toEqual({
			type: 'batch',
			intents: [{ ...set('effort'), scenario: 'actual' }, other],
		});
	});
	it('says which scenario it changes, or that it changes every one', () => {
		expect(label(set('effort'))).toBe('Edit (Actual)');
		expect(label(LINK)).toBe('Edit (also in baseline)');
		expect(label(set('scheduling'))).toBe('Edit (also in baseline)');
		expect(label(set('note'))).toBe('Edit');
		const work = { task: 'a', resource: 'r', start: '2026-01-05', end: '+1d' };
		expect(label({ type: 'addBooking', ...work, scenario: 'actual' })).toBe('Edit (Actual)');
		expect(label({ type: 'batch', intents: [set('complete'), set('note')] })).toBe('Edit (Actual)');
	});
	it('says so of recorded work too, which the baseline has where the plan tracks it there', () => {
		const work = { task: 'a', resource: 'r', start: '2026-01-05', end: '+1d' };
		expect(label({ type: 'addBooking', ...work, scenario: null })).toBe('Edit (also in baseline)');
		expect(label({ type: 'addBooking', ...work, scenario: 'late' })).toBe('Edit');
		const gone = (n: number): string => {
			const { file, from, to } = index.bookings[n]?.statement ?? { file: '', from: 0, to: 0 };
			const booking = { file, from, to };
			return label({ type: 'removeBooking', task: 'a', booking, basedOn: index.version });
		};
		expect([0, 1, 2].map(gone)).toEqual([
			'Edit (also in baseline)',
			'Edit (also in baseline)',
			'Edit (Actual)',
		]);
	});
});
