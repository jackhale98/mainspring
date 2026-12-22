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
		issue: 'Issue',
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
	/** The issue a task is linked to (phase-5.md, release 3). */
	issue: (n: number) => `#${n}`,
	issueHint: 'The number of an issue of this repository, or its address on GitHub.',
	issueInvalid: (typed: string) => `“${typed}” is not the number or the address of an issue.`,
	issueOpen: (n: number) => `Open #${n} on GitHub`,
	issueLinked: (task: string, n: number) => `Issue of ${task}: #${n}`,
	issueRemoved: (task: string) => `Issue of ${task} removed`,
	/** A person's name on GitHub. */
	login: 'GitHub',
	loginHint: 'Their name on GitHub, so that an issue assigned to them can go to them in the plan.',
	loginInvalid: (typed: string) =>
		`“${typed}” is not a GitHub name: those have only letters, digits and “-”.`,
	loginSet: (person: string, login: string) => `${person} is ${login} on GitHub`,
	loginCleared: (person: string) => `GitHub name of ${person} cleared`,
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
