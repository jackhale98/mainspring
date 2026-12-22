// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { dropped, isInProgress, type Issue } from './types';

describe('issues', () => {
	it('knows the label however a repository writes it, and no other', () => {
		for (const l of ['in progress', 'In Progress', 'in-progress', ' IN_PROGRESS ']) {
			expect(isInProgress(l), l).toBe(true);
		}
		for (const l of ['progress', 'not in progress', 'in progress?', 'inprogress', '']) {
			expect(isInProgress(l), l).toBe(false);
		}
	});

	it('names who was asked for and is not assigned', () => {
		const issue = { assignees: [{ login: 'Ana-Dev' }] } as unknown as Issue;
		expect(dropped(['ana-dev', 'ben'], issue)).toEqual(['ben']);
		expect(dropped([], issue)).toEqual([]);
	});
});
