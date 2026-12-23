// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The fields of the details: the inspector, the link inspector and the show-source sheet
 * (src/components/inspector, phase-2.md 9.3), with the frame's texts, which the first load has
 * (strings.ts). Lazy: only the details' own modules import it. Labels of edits read like the Gantt's
 * own ("Priority of Code: 500"), so a toast and an undo entry say the same thing whichever view made
 * the change.
 */
import { inspectorStrings as frame } from './strings';

export const inspectorStrings = {
	...frame,
	/** Why a field cannot be edited here, with the way to the text. */
	showInText: 'Show in text',
	showSource: 'Show source',
	moveToFile: 'Move to file…',
	inherited: (from: string) => `Inherited from ${from}. A value here replaces it.`,
	textOnly: {
		'macro-body': 'Part of a macro definition. Edit it in the text.',
		'macro-call': 'Written with a macro. Edit it in the text.',
		'env-var': 'Written with an environment variable. Edit it in the text.',
		'macro-id': 'Its id is built by a macro. Edit it in the text.',
		'auto-id': 'Its id is chosen by the scheduler. Edit it in the text.',
		'expanded-only': 'Declared by a macro. Edit it in the text.',
		'syntax-error': 'Has a syntax error. Fix it in the text.',
		opaque: 'A setting the editor does not understand yet. Edit it in the text.',
		unreadable: 'Written in a form the editor cannot show. Edit it in the text.',
	},
	section: {
		schedule: 'Schedule',
		size: 'Size',
		dates: 'Dates',
		options: 'Options',
		people: 'People',
		waitsFor: 'Dependencies',
		followedBy: 'Successors',
		links: 'Links',
	},
	field: {
		name: 'Name',
		id: 'Id',
		sizeType: 'Kind of size',
		sizeValue: 'Size',
		start: 'Start',
		end: 'End',
		minstart: 'Not before',
		maxend: 'Not after',
		scheduling: 'Scheduling',
		priority: 'Priority',
		complete: 'Complete (%)',
		milestone: 'Milestone',
		note: 'Note',
		flags: 'Flags',
		responsible: 'Responsible',
		gap: 'Gap',
		gapKind: 'Kind of gap',
		predecessor: 'Dependency',
		successor: 'Successor',
		type: 'Type',
	},
	size: {
		effort: 'Effort',
		length: 'Length',
		duration: 'Duration',
		hint: {
			effort: 'Work for one person; more people finish sooner.',
			length: 'Working time on the calendar.',
			duration: 'Calendar time, weekends included.',
		},
		unset: 'No size yet. Type one, such as 5d.',
		container: 'This task gets its dates from the tasks inside it.',
		milestone: 'A milestone has no size. Clear Milestone to give it one.',
		implied: 'With no size and nobody booked, TaskJuggler treats this task as a milestone.',
		more: (what: string) => `More ${what}`,
		less: (what: string) => `Less ${what}`,
	},
	constraintStart:
		'A fixed start is a constraint: the task stays there even if work before it moves.',
	scheduling: { asap: 'As soon as possible', alap: 'As late as possible', unset: 'Not set' },
	peopleNoneYet:
		'The plan has no people yet. Add them in People, or give the task a length instead of an effort.',
	/** Edit labels, for the toast and the undo entry. */
	label: {
		set: (what: string, task: string, to: string) => `${what} of ${task}: ${to}`,
		change: (what: string, task: string, from: string, to: string) =>
			`${what} of ${task}: ${from} to ${to}`,
		clear: (what: string, task: string) => `${what} of ${task} cleared`,
		noteChanged: (task: string) => `Note of ${task} changed`,
		kind: (task: string, from: string, to: string) => `${task} is now ${to} instead of ${from}`,
		milestoneOn: (task: string) => `${task} is now a milestone`,
		milestoneOff: (task: string) => `${task} is no longer a milestone`,
		flagAdd: (flag: string, task: string) => `${task} flagged ${flag}`,
		flagRemove: (flag: string, task: string) => `${flag} removed from ${task}`,
		declare: (flag: string) => `Declared flag ${flag}`,
		responsible: (name: string, task: string) => `${name} is responsible for ${task}`,
		noResponsible: (task: string) => `${task} has no responsible person`,
		gap: (task: string, pred: string, to: string | null) =>
			to === null
				? `No gap before ${task} after ${pred}`
				: `Gap before ${task}: ${to} after ${pred}`,
		project: {
			name: (to: string) => `Project renamed to ${to}`,
			start: (to: string) => `Project starts ${to}`,
			end: (to: string) => `Project ends ${to}`,
			now: (to: string) => `Status date: ${to}`,
			noNow: 'Status date cleared',
			timezone: (to: string) => `Time zone: ${to}`,
			noTimezone: 'Time zone cleared',
		},
	},
	/** The attribute names in labels. */
	what: {
		start: 'Start',
		end: 'End',
		minstart: 'Earliest start',
		maxend: 'Latest end',
		scheduling: 'Scheduling',
		priority: 'Priority',
		complete: 'Progress',
		note: 'Note',
	},
	link: {
		between: (pred: string, succ: string) => `${succ} waits for ${pred}`,
	},
} as const;
