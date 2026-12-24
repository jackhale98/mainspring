// SPDX-License-Identifier: GPL-2.0-or-later
/** A made journal for the tests of the status views, on the result's own types. */
import type { JournalEntryResult, JournalResult } from '../../engine/protocol';

export const LEVELS: JournalResult['levels'] = [
	{ id: 'green', name: 'Green', color: '#008000' },
	{ id: 'yellow', name: 'Yellow', color: '#BEA800' },
	{ id: 'red', name: 'Red', color: '#C00000' },
];

export const entry = (
	task: string,
	date: number,
	alert: string,
	headline: string,
): JournalEntryResult => ({
	of: { kind: 'task', id: task },
	date,
	headline,
	alert,
	author: null,
	summary: null,
	details: null,
	flags: [],
	source: null,
});

export const journal = (
	alerts: Record<string, string>,
	entries: JournalEntryResult[],
): JournalResult => ({ levels: LEVELS, entries, alerts });
