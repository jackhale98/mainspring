// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { formLevels, journalLevels } from './levels';
import { LEVELS, journal } from './testing';

const own = [
	{ id: 'ok', name: 'All fine', color: '#0f0' },
	{ id: 'watch', name: 'Watch', color: '#00f' },
	{ id: 'bad', name: 'Bad', color: 'red; background: url(x)' },
];

describe('journalLevels', () => {
	it("says On track, At risk and Need help for TaskJuggler's own levels, in the theme's colours", () => {
		expect(journalLevels(journal({}, [])).map((l) => [l.name, l.color, l.shape])).toEqual([
			['On track', null, 'ok'],
			['At risk', null, 'flag'],
			['Need help', null, 'alert'],
		]);
	});

	it("keeps a plan's own names and plain colours, and a shape of its own for every level", () => {
		const levels = journalLevels({ levels: own, entries: [], alerts: {} });
		expect(levels.map((l) => [l.name, l.color, l.shape])).toEqual([
			['All fine', '#0f0', 'ok'],
			['Watch', '#00f', 'flag'],
			['Bad', null, 'alert'],
		]);
		const five = [0, 1, 2, 3, 4].map((i) => ({ id: `l${i}`, name: `L${i}`, color: '#000000' }));
		const shapes = journalLevels({ levels: five, entries: [], alerts: {} }).map((l) => l.shape);
		expect(new Set(shapes).size).toBe(5);
	});

	it("a plan that renames TaskJuggler's levels is its own", () => {
		const renamed = LEVELS.map((l) => (l.id === 'red' ? { ...l, name: 'Stop' } : l));
		const levels = journalLevels({ levels: renamed, entries: [], alerts: {} });
		expect(levels.map((l) => l.name)).toEqual(['Green', 'Yellow', 'Stop']);
	});
});

describe('formLevels', () => {
	it('offers the standard three before the first note, when there is no journal', () => {
		const levels = formLevels(undefined, ['green', 'yellow', 'red'], null);
		expect(levels?.map((l) => l.name)).toEqual(['On track', 'At risk', 'Need help']);
	});

	it("reads a plan's own names from its text, else shows the ids, and takes colours from a result", () => {
		const names = new Map([['ok', 'All fine']]);
		const levels = formLevels(undefined, ['ok', 'bad'], names);
		expect(levels?.map((l) => [l.name, l.color])).toEqual([
			['All fine', null],
			['bad', null],
		]);
		const later = formLevels({ levels: own, entries: [], alerts: {} }, ['ok', 'bad'], names);
		expect(later?.[0]?.color).toBe('#0f0');
	});

	it("takes the result's levels when a macro writes them, and knows none before that", () => {
		expect(formLevels(undefined, null, null)).toBeNull();
		expect(formLevels({ levels: own, entries: [], alerts: {} }, null, null)).toHaveLength(3);
	});
});
