// SPDX-License-Identifier: GPL-2.0-or-later
import { expect, it } from 'vitest';
import { expectedBeside } from './expected';

it.each([
	[40, 55, 55],
	[60, 55.4, 55],
	[60, 55.6, null],
	[60, 54.6, 55],
	[70, 40, 40],
	[52, 55, null],
	[0, 12.2, 12],
	// More work recorded than the task has effort.
	[100, 250, null],
	[90, 250, 100],
	[null, 55, null],
	[40, null, null],
])('%s recorded and %s expected: %s', (recorded, expected, shown) => {
	expect(expectedBeside(recorded, expected)).toBe(shown);
});
