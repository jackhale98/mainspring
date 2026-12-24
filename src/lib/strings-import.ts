// SPDX-License-Identifier: GPL-2.0-or-later
/** The copy of the import from Microsoft Project (ADR-0027). Loaded with its sheet. */
import type { ImportFailure, NoteKind } from './import/msproject/types';

const many = (n: number, one: string, more: string): string =>
	`${n.toLocaleString()} ${n === 1 ? one : more}`;

/** In the report's order: what is missing first, then what was changed. */
const left = {
	'start-to-finish': ['Start-to-finish links', 'TaskJuggler has no such link.'],
	'finish-to-finish': [
		'Finish-to-finish links',
		'TaskJuggler would move the first task. Tasks that need the link have other dates.',
	],
	'link-loop': ['Links in a loop', 'One link of each loop is left out.'],
	'link-group': ['Links to an own summary task', 'A task cannot depend on its own summary task.'],
	'group-start': [
		'Start-to-start from summary tasks',
		'With a milestone in the summary task, TaskJuggler takes them for a loop.',
	],
	'link-twice': [
		'Repeated links',
		'Other links say it already, or TaskJuggler takes only one between two tasks.',
	],
	'link-external': ['Links to other files', 'Only this file is read.'],
	'link-lost': ['Links to missing tasks', 'The other task is not in the plan.'],
	'long-chain': ['Links of very long chains', 'More than 500 tasks in a row cannot be scheduled.'],
	inactive: ['Inactive tasks', 'Not in the plan.'],
	'external-task': ['Tasks of other files', 'Only this file is read.'],
	subproject: [
		'Inserted projects',
		'Only their own row is in the plan. Import each file by itself.',
	],
	material: ['Material resources', 'Only people are taken over.'],
	'cost-resource': ['Cost resources', 'Only people are taken over.'],
	'material-use': ['Material and cost on tasks', 'Only people are taken over.'],
	'assignment-lost': ['Broken assignments', 'The task or the person is not in the file.'],
	'no-units': ['Assignments with 0% units', 'Nobody works on the task.'],
	'group-people': ['People on summary tasks', 'Assign them to the tasks in it.'],
	'unused-work': [
		'Other work than planned',
		'The task keeps its duration, and its work follows from that.',
	],
	'milestone-people': ['People on milestones', 'A milestone has no work.'],
	'group-constraint': ['Constraints on summary tasks', 'Set them on the tasks in it.'],
	'group-priority': ['Priorities of summary tasks', 'Set them on the tasks in it.'],
	actuals: ['Actual dates and work', 'The percentage is kept. The dates are planned anew.'],
	'date-range': ['Dates out of range', 'Too far away, or not a date.'],
	split: ['Split tasks', 'The interruption is not kept.'],
	'task-calendar': ['Task calendars', "The task follows its people's hours."],
	overtime: ['Overtime', 'The work is planned in normal hours.'],
	contour: ['Work contours', 'The work is spread evenly.'],
	'assignment-delay': ['Assignment delays', 'Everybody on a task starts with it.'],
	'leveling-delay': ['Leveling delays', 'TaskJuggler levels the plan itself.'],
	'work-weeks': ['Alternative work weeks', 'The usual week is used.'],
	'extra-working-time': ['Extra working days', 'These days stay days off.'],
	'changed-hours': ['Changed hours', 'Hours of single days or weeks that could not all be kept.'],
	'too-many-exceptions': ['Calendar exceptions', 'The file has too many.'],
	availability: [
		'Availability of people',
		'Only the first start is kept, not later changes or an end.',
	],
	rates: ['Further rates', 'Only one standard rate above zero is taken over.'],
	cost: ['Fixed costs', 'Below zero, too large, or on the project as a whole: not in the plan.'],
	'assignment-notes': ['Notes on assignments', 'Not in the plan.'],
	'person-notes': ['Notes on people', 'Not in the plan.'],
	'person-group': ['Groups of people', 'Not in the plan.'],
	'project-notes': ["The project's notes", 'Not in the plan.'],
	contact: ['Contacts', 'Not in the plan.'],
	hyperlink: ['Hyperlinks', 'Not in the plan.'],
	'custom-field': ['Custom fields', 'Not in the plan.'],
} satisfies Partial<Record<NoteKind, readonly [string, string]>>;

const changed = {
	'cost-spread': ['Fixed costs spread over a task', 'Here at the end of the task.'],
	'scheduled-from-finish': ['Scheduled from the finish date', 'Here from the start date.'],
	'late-as-possible': ['As late as possible', 'Here as soon as possible.'],
	'fixed-start': ['Must start on', 'Here “Start no earlier than”, because the task has a link.'],
	'fixed-finish': ['Must finish on', 'A later finish is a warning here.'],
	'finish-no-earlier': ['Finish no earlier than', 'An earlier finish is a warning here.'],
	'date-covered': ['Constraints without effect', 'The links reach a later date already.'],
	'date-in-group': ['Dates before the summary task', 'The task starts with its summary task.'],
	lead: ['Leads', 'The link is kept, without the lead.'],
	'percent-lag': ['Lags in percent', 'Now a fixed time.'],
	'long-lag': ['Very long lags', 'The link is kept, without the lag.'],
	'uneven-work': ['Uneven work', 'TaskJuggler divides the work by who is free.'],
	'over-units': ['More units than the person has', "Reduced to the person's maximum."],
	'person-never-works': [
		'People without working time',
		"They have the project's hours, or 100% units instead of none.",
	],
	'works-on-holiday': ['Work on holidays', "The project's holidays are days off for everybody."],
	'no-working-time': ['Calendar without working time', 'Monday to Friday is used.'],
	'no-duration': ['Tasks without a duration', 'Taken from their dates, or one day.'],
	'long-milestone': ['Milestones with a duration', 'Now tasks.'],
	'too-long': ['Very long tasks', 'Shortened.'],
	'manual-summary': [
		'Manually scheduled summary tasks',
		'They start no earlier than their own start, and end with the last task in them.',
	],
	rounded: ['Rounded times', "Durations, dates, lags or hours are on the plan's time step."],
	unnamed: ['Without a name', 'They have a number for a name.'],
	'duplicate-uid': [
		'The same number twice',
		'Links and assignments go to the first task or person that has it.',
	],
	'outline-depth': ['Very deep outline', 'Moved up to level 40.'],
} satisfies Partial<Record<NoteKind, readonly [string, string]>>;

/** Every kind has its sentence: without one this does not compile. */
const all: Record<NoteKind, readonly [string, string]> = { ...left, ...changed };

const EXPORT = 'In Microsoft Project, choose File, Save As, and the type “XML Format (*.xml)”.';
const failure: Record<ImportFailure, string> = {
	mpp: `This is an .mpp file, which only Microsoft Project can read. ${EXPORT} Then import that file.`,
	'not-xml': `This is not an XML file. ${EXPORT}`,
	'not-project': `This XML file is not from Microsoft Project. ${EXPORT}`,
	'cut-off': 'This file is not complete. Save or download it again.',
	empty: 'This file has no tasks.',
	'too-large': 'This file is larger than 100 MB.',
	unreadable: 'The file could not be read. Choose it again.',
	'plan-too-large': 'This plan is too large. Mainspring opens plans of up to 2 MB.',
	failed: 'The import stopped. Reload the page and try again.',
};

export const importStrings = {
	title: 'Import from Microsoft Project',
	reading: 'Reading the file…',
	failure,
	choose: 'Choose another file',
	cancel: 'Cancel',
	open: 'Open plan',
	opening: 'Opening…',
	size: (tasks: number, people: number) =>
		`${many(tasks, 'task', 'tasks')}, ${many(people, 'person', 'people')}`,
	dates: 'Dates',
	checking: 'Comparing the dates with Project’s…',
	same: 'All dates are the same as in Project.',
	moved: (n: number, of: number) =>
		`${n.toLocaleString()} of ${many(of, 'task', 'tasks')} ${n === 1 ? 'has' : 'have'} other dates than in Project.`,
	/** The engine gave no schedule to compare with. */
	unscheduled: 'The plan does not schedule yet. Open it, and Plan health says what to fix.',
	/** There was no engine to ask. */
	unknown: 'The dates could not be compared.',
	noDates: 'Not scheduled.',
	start: 'Start',
	finish: 'Finish',
	change: (from: string, to: string) => `${from} → ${to}`,
	changeSaid: (from: string, to: string) => `in Project ${from}, here ${to}`,
	left: 'Left out',
	changed: 'Changed',
	more: (n: number) => `and ${n.toLocaleString()} more`,
	note: all,
	/** The one name that stands for no task: the project's status date. */
	statusDate: 'Status date',
} as const;

/** The kinds of each part, in the order the report has them. */
export const LEFT_OUT = Object.keys(left) as readonly NoteKind[];
export const CHANGED = Object.keys(changed) as readonly NoteKind[];
