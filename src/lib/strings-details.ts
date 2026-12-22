// SPDX-License-Identifier: GPL-2.0-or-later
/** The copy of the short task details (phase-4.md 39, T34): the rows' values and "Add a setting". */
export const detailStrings = {
	/** The label of each row whose editor has another name, or several. */
	label: {
		size: 'Size',
		people: 'People',
		schedule: 'When',
		complete: 'Progress',
		waitsFor: 'Dependencies',
		followedBy: 'Successors',
	},
	percent: (n: string) => `${n} %`,
	notSet: 'Not set',
	nobody: 'Nobody',
	nothing: 'Nothing',
	text: 'Written in the text',
	fromSubtasks: 'From its subtasks',
	milestone: 'Milestone',
	yes: 'Yes',
	notScheduled: 'Not scheduled',
	range: (start: string, end: string) => (start === end ? start : `${start} – ${end}`),
	/** The time beside a date, and the cross that removes the date. */
	time: (field: string) => `${field}: time of day (optional)`,
	clearDate: (field: string) => `Remove the date: ${field}`,
	/** A person's rows (T41). */
	asProject: 'As the project',
	asGroup: (group: string) => `As ${group}`,
	noDays: 'No working days',
	noLeaves: 'None',
	leaves: (n: number) => (n === 1 ? '1 leave' : `${n} leaves`),
	booked: (hours: string, tasks: number) =>
		`${hours} in ${tasks === 1 ? '1 task' : `${tasks} tasks`}`,
	add: 'Add a setting',
	addLess: 'Fewer settings',
} as const;
