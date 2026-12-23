// SPDX-License-Identifier: GPL-2.0-or-later
/** The copy of the Work view (phase-5.md, release 1; ADR-0022): loaded with it, never with the first screen. */
export const workStrings = {
	segments: 'Work views',
	segment: { mine: 'My work', board: 'Board', issues: 'Issues' },
	/** The status date the marks are made against. */
	asOf: (date: string) => `As of ${date}`,
	asOfPlan: 'set in the plan',
	askUpdates: 'Ask for updates',
	person: 'Whose work',
	choosePerson: 'Choose a person',
	column: { todo: 'Not started', doing: 'In progress', done: 'Done' },
	group: { late: 'Late', now: 'Now', next: 'Next', later: 'Later', done: 'Done' },
	/** What Next is, for the first time someone reads it. */
	nextHint: 'starts within ten working days',
	/** The end of a row: when it asks something of someone. */
	from: (date: string) => `From ${date}`,
	due: (date: string) => `Due ${date}`,
	percent: (n: number) => `${n}%`,
	late: { 'should-have-started': 'Late start', overdue: 'Overdue' },
	/** The mark in full, in the opened row. */
	lateFull: {
		'should-have-started': (date: string) => `Should have started on ${date}.`,
		overdue: (date: string) => `Should have finished by ${date}.`,
	},
	noProgress: 'No progress recorded.',
	unscheduled: 'No dates yet',
	nobody: 'Nobody is booked',
	/** The moves, by where they lead. From Done, In progress is a reopening. */
	move: { todo: 'Not started', doing: 'Start', done: 'Done' },
	reopen: 'Reopen',
	details: 'Open details',
	record: 'Record work',
	progress: 'Progress',
	loadingIssues: 'Loading issues…',
	/** Said once, with the control that records it. */
	recorded: 'Progress is recorded. It does not move dates; recording work does.',
	actionsFor: (task: string) => `Actions for ${task}`,
	/** An empty column or group that is shown. */
	none: 'Nothing here',
	waiting: 'Waiting for the schedule…',
	noSchedule: 'This plan does not schedule yet. Plan health says what to fix.',
	/** Over the groups while the newest text does not schedule. */
	lastGood: 'Showing the last good schedule',
	noTasks: 'No tasks yet. Add the first one in the Plan or the Gantt.',
	noPeople:
		'Nobody is in this plan yet. Add people, and book them on tasks, to see their work here.',
	noWork: (name: string) =>
		`${name} is not booked on any task. Tasks they are only responsible for are not listed here.`,
	noMatch: 'No task matches the filter.',
	/** Under the board: how a card moves without its buttons. */
	hold: 'Hold a card to drag it to another column.',
	keys: 'Drag a card to another column, or press Shift with an arrow key.',
};
