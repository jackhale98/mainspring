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
	/** The sections of the side panel (ADR-0025 #4). */
	why: 'Why these dates',
	scheduling: 'Scheduling and priority',
	more: 'Note, responsible, flags',
	moreIssue: 'Note, responsible, flags, issue',
	idAndText: 'Id and text',
	contact: 'Rate and contact',
	bookedTotal: 'Booked',
	bookedTasks: 'Tasks',
	parts: (names: readonly string[]) => names.join(' › '),
	add: 'Add a setting',
	addLess: 'Fewer settings',
} as const;

/** The copy of the fields in a task's details, which the first load does not show. */
export const fieldStrings = {
	inheritedList: (from: string) => `from ${from}`,
	declarationTextOnly: 'This task is declared with a macro, so it can only be edited as text.',
	otherScenario: (name: string) =>
		`Written for the “${name}” scenario, which the editor does not change. Edit it in the text.`,
	dateHint: 'In the project’s time zone.',
	constraintEnd: 'A fixed end is a constraint: the task stays there even if work around it moves.',
	constraintBound: 'This limits the task but does not fix it.',
	milestoneHint: 'A milestone is a point in time with no work.',
	priorityDefault: 'Not set. TaskJuggler uses 500.',
	completeContainer: 'The progress of a container comes from the tasks inside it.',
	noNote: 'Add a note',
	noteHint: 'Saved when you leave the field.',
	flagsNone: 'No flags',
	flagAdd: 'Add a flag',
	flagRemove: (flag: string) => `Remove flag ${flag}`,
	flagNew: 'New flag',
	flagNewHint: 'Declares the flag in the plan, then adds it to this task.',
	responsibleNone: 'Nobody',
	responsibleInherited: (names: string) => `Also responsible, from a parent task: ${names}`,
	peopleNone: 'Nobody is booked on this task.',
	/** The task has an effort and nobody on it yet (T40). */
	peopleNeeded: 'Choose who does this. The plan is scheduled as soon as somebody is on it.',
	personRemove: (name: string) => `Remove ${name}`,
	personReplace: (name: string) => `Replace ${name} with…`,
	personAdd: 'Add a person',
	personFromParent: 'from a parent task',
	/** The engine's side of a task: what TaskJuggler scheduled. */
	engine: {
		start: 'Starts',
		end: 'Finishes',
		float: 'Float',
		critical: 'Critical path',
		notScheduled: 'Not scheduled yet.',
		estimate: '(estimate)',
		yes: 'Yes',
		no: 'No',
		floatNone: 'None',
		pending: 'Not computed yet',
		/** The section that replaces "Held by resources or calendars" (phase-3.md 9.7). */
		why: 'Why here?',
		whyFailed: 'This could not be worked out.',
	},
	openEnded: {
		notice: (people: string) =>
			`This task has no size, so TaskJuggler books ${people} until the project end.`,
		setEffort: 'Set effort',
		changeAnyway: 'Change anyway',
		ask: (people: string) =>
			`This task will have no size, so TaskJuggler books ${people} until the project end. Add an effort?`,
		title: 'Task without a size',
	},
	dependency: {
		remove: (name: string) => `Remove the link to ${name}`,
		open: (name: string) => `Link details: ${name}`,
		details: 'Link details',
		options: (name: string) => `Options of the link with ${name}`,
		gapFor: (name: string) => `Gap after ${name}`,
		/** Beside the task's name in the list. */
		gapTag: (gap: string) => `${gap} gap`,
		gapPlaceholder: 'None',
		gapHint: 'Such as 2d. Leave empty for no gap.',
		gapBoth: 'The plan gives this link two gaps. Saving one here replaces both.',
		working: 'Working time',
		calendar: 'Calendar time',
		pending: 'Not scheduled yet',
		engineOnly: 'Written in a macro, so it can only be edited as text.',
		type: {
			'finish-start': 'Finish to start',
			'start-start': 'Start to start',
			'finish-finish': 'Finish to finish',
			'start-finish': 'Start to finish',
		},
		typeNote: 'The type is read-only for now.',
		removeLink: 'Remove',
		/** The Add buttons of "Waits for" and "Followed by" (the picker's own copy is strings-depends.ts). */
		addWaitsFor: 'Add a dependency',
		addFollowedBy: 'Add a successor',
		pickerFailed: 'The task list could not be loaded. Try again.',
	},
};
