// SPDX-License-Identifier: GPL-2.0-or-later
import { expect, it } from 'vitest';
import type { BookingSite } from '../tjp/index';
import { hasTextOnly, recordLines, recordScenario } from './lines';

const at = (from: number) => ({ file: 'plan.tjp', from, to: from + 5 });
const site = (over: Partial<BookingSite>): BookingSite =>
	({
		task: 't',
		resource: 'ana',
		textOnly: null,
		intervals: [{ at: at(1), start: 1000 + 60 * 60, end: 1000 + 120 * 60 }],
		...over,
	}) as BookingSite;

it('lists each interval by start, in minutes of the plan', () => {
	const sites = [
		site({}),
		site({ resource: 'ben', intervals: [{ at: at(9), start: 1000, end: 1000 + 30 * 60 }] }),
	];
	expect(recordLines(sites, 1000, (r) => r.toUpperCase())).toEqual([
		{ at: at(9), resource: 'ben', name: 'BEN', start: 0, end: 30 },
		{ at: at(1), resource: 'ana', name: 'ANA', start: 60, end: 120 },
	]);
	expect(hasTextOnly(sites)).toBe(false);
});

it('leaves out what only the text can change, and says so', () => {
	const sites = [site({ intervals: null }), site({ resource: null })];
	expect(recordLines(sites, 0, String)).toEqual([]);
	expect(hasTextOnly(sites)).toBe(true);
});

it.each([
	// Written in the text: it decides, also before the next run.
	['actual', 'plan', 'plan', null, 'actual'],
	[null, 'plan', 'plan', 'late', null],
	[null, 'plan', null, null, null],
	// Nothing says where: the scenario on screen.
	[null, 'plan', null, 'actual', 'actual'],
	// A macro writes it: the text cannot say, the engine does.
	[null, 'plan', 'actual', null, 'actual'],
])(
	'written %s, top %s, engine %s, below the top %s: %s',
	(written, top, engine, derived, scenario) => {
		expect(recordScenario(written, top, engine, derived)).toBe(scenario);
	},
);
