// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import {
	parseRatio,
	readRatio,
	TABLE_RATIO_LIMITS,
	TABLE_WIDTH,
	TABLE_WIDTH_MIN,
	tableRatioKey,
	tableWidth,
	writeRatio,
} from './prefs';

const memory = (): Parameters<typeof readRatio>[0] & { map: Map<string, string> } => {
	const map = new Map<string, string>();
	return {
		map,
		getItem: (k) => map.get(k) ?? null,
		setItem: (k, v) => void map.set(k, v),
	};
};

describe('the table divider’s preference', () => {
	it('keeps the ratio per plan, within the limits', () => {
		const s = memory();
		writeRatio(s, 'upstream-tutorial', 0.333333);
		expect(s.map.get(tableRatioKey('upstream-tutorial'))).toBe('0.333');
		expect(readRatio(s, 'upstream-tutorial')).toBe(0.333);
		expect(readRatio(s, 'other')).toBeNull();
		writeRatio(s, 'a', 0.99);
		expect(readRatio(s, 'a')).toBe(TABLE_RATIO_LIMITS.max);
	});

	it('falls back to the default for anything that is not a number', () => {
		for (const raw of [null, '', '  ', 'wide', 'NaN', '{}']) expect(parseRatio(raw)).toBeNull();
		expect(parseRatio('0.01')).toBe(TABLE_RATIO_LIMITS.min);
	});

	it('works without storage', () => {
		expect(readRatio(null, 'x')).toBeNull();
		expect(() => writeRatio(null, 'x', 0.4)).not.toThrow();
	});

	it('the table is as wide as its names and hours until the divider is moved', () => {
		expect(tableWidth(null, 1352)).toBe(TABLE_WIDTH);
		// The side panel opens: the names stay as they are.
		expect(tableWidth(null, 976)).toBe(TABLE_WIDTH);
		expect(tableWidth(null, 500)).toBe(225);
		expect(tableWidth(0.5, 1000)).toBe(500);
		expect(tableWidth(0.12, 1000)).toBe(TABLE_WIDTH_MIN);
		expect(tableWidth(0.2, 200)).toBe(140);
	});
});
