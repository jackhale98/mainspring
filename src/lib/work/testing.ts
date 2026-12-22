// SPDX-License-Identifier: GPL-2.0-or-later
/** A work item for the tests, consistent with its recorded progress unless told otherwise. */
import { columnOf } from './items';
import type { WorkItem } from './types';

export const item = (over: Partial<WorkItem> = {}): WorkItem => ({
	task: 't',
	name: 'T',
	path: [],
	milestone: false,
	start: null,
	end: null,
	recorded: null,
	expected: null,
	column: columnOf(over.recorded ?? null),
	late: null,
	people: [],
	...over,
});
