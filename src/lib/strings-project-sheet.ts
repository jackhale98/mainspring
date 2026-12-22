// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of the project sheet (src/components/inspector/ProjectSheet.svelte), in a file of its own
 * beside strings.ts: only the sheet's lazy chunk reads it, so a first load does not fetch it.
 */

export const projectSheetStrings = {
	title: 'Project settings',
	/** The rows of the sheet (lib/inspector/project-rows.ts). */
	row: {
		dates: 'Dates',
		now: 'Status date',
		hours: 'Working hours',
		daily: 'Working day',
		move: 'Moving a task',
		timezone: 'Time zone',
		week: 'Week starts on',
		timeformat: 'Time format',
		currency: 'Currency',
	},
	today: 'Today',
	hours: (n: string) => `${n} h`,
	name: 'Name',
	start: 'Start',
	end: 'End',
	endHint: 'A length such as +17w, from the start.',
	/** The end is written as a date or as a length: the link under the field changes which. */
	useLength: 'Use a length instead',
	useDate: 'Use a date instead',
	now: 'Status date',
	nowHint: 'Progress is measured from it. Empty: today.',
	timezone: 'Time zone',
	timezoneHint: 'A name such as Europe/Berlin, or UTC.',
	noHeader: 'This plan has no project header.',
	move: {
		title: 'When you move a task',
		description: 'What moving a task in the chart writes to the plan. Remembered in this browser.',
		ask: 'Ask me next time',
		gap: 'Add a gap after the task it waits for',
		start: 'Give the task a fixed start date',
		short: { ask: 'Ask each time', gap: 'Add a gap', start: 'Fix the start date' },
		note: 'A task scheduled as late as possible always gets a fixed end instead.',
	},
} as const;
