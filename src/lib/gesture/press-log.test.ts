// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { PressLog } from './press-log';

describe('PressLog', () => {
	it('keeps each pointer press apart', () => {
		const log = new PressLog();
		log.down(1, 10, 20);
		log.down(2, 30, 40);
		expect(log.at(1)).toEqual({ x: 10, y: 20 });
		expect(log.at(2)).toEqual({ x: 30, y: 40 });
	});

	it('answers null for a pointer that is not down, and after its release', () => {
		const log = new PressLog();
		expect(log.at(7)).toBeNull();
		log.down(7, 1, 2);
		log.up(7);
		expect(log.at(7)).toBeNull();
	});

	it('replaces the press when a pointer id is reused, and clears all', () => {
		const log = new PressLog();
		log.down(1, 1, 1);
		log.down(1, 5, 5);
		log.down(2, 9, 9);
		expect(log.at(1)).toEqual({ x: 5, y: 5 });
		log.clear();
		expect(log.at(1)).toBeNull();
		expect(log.at(2)).toBeNull();
	});
});
