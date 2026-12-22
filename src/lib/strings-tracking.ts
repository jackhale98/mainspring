// SPDX-License-Identifier: GPL-2.0-or-later
/** The copy of tracking (phase-5.md, release 4; ADR-0023): the status date, and recording work. Loaded with the views that use it. */
export const trackingStrings = {
	statusDate: {
		title: 'Status date',
		/** The button's name begins with the day it shows. */
		change: 'Change the status date',
		what: 'What is late and the expected progress are measured on this day. Recorded work ends here at the latest.',
		follows: 'The plan sets no day, so it follows today.',
		follow: 'Follow today instead',
		textOnly: 'The plan sets this day in a way only the text can change.',
	},
	record: {
		title: 'Work done',
		person: 'Who',
		from: 'From',
		to: 'To',
		fromTime: 'Start time',
		toTime: 'End time',
		times: 'Set times',
		record: 'Record',
		recorded: 'Recorded work',
		note: 'Nights, weekends and leave in between do not count. The rest of the task is planned after the status date.',
		asText: 'Some work on this task is recorded in a way only the text can change.',
		nothingYet: 'The status date is at the start of the plan, so there is no work to record yet.',
		all: (name: string) => `${name}’s work is recorded up to the status date.`,
		other: 'Record other days',
		done: (name: string) => `Recorded ${name}’s work`,
		removed: (name: string) => `Removed ${name}’s recorded work`,
		remove: (name: string, days: string) => `Remove ${name}’s work, ${days}`,
		problem: {
			'no-day': () => 'Choose the first and the last day.',
			backwards: () => 'The end is before the start.',
			'after-status': () => 'Work can only be recorded up to the status date.',
			'before-plan': () => 'That is before the plan starts.',
			recorded: (name: string) => `${name}’s work on those days is recorded already.`,
			'day-off': (name: string) => `${name} has no working time on those days.`,
		},
	},
};
