// SPDX-License-Identifier: GPL-2.0-or-later
/** The copy of status notes (ADR-0029). Loaded with them, never with a first load. */
export const statusStrings = {
	title: 'Status',
	/** TaskJuggler's own levels, in a plan that names none. */
	level: { green: 'On track', yellow: 'At risk', red: 'Need help' } as const,
	levelLabel: 'Level',
	note: 'Note',
	add: 'Add',
	save: 'Save',
	cancel: 'Cancel',
	change: 'Change',
	remove: 'Remove',
	more: (headline: string) => `Change or remove “${headline}”`,
	showAll: (count: number) => `Show all (${count})`,
	/** A group's level that comes from a subtask. */
	from: (level: string, task: string) => `${level}: ${task}`,
	open: (task: string) => `Open ${task}`,
	locked: 'Only the text can change this note.',
	formatted: 'Its details have formatting. Change them in the text.',
	showInText: 'Show in text',
	notScheduled: 'A note can be added once the plan has been scheduled.',
	added: (task: string) => `Added status to ${task}`,
	changed: (task: string) => `Changed status of ${task}`,
	removed: (task: string) => `Removed status from ${task}`,
};
