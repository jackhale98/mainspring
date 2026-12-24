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
		titleFor: (name: string) => `Work done by ${name}`,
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
		/** Work is recorded in another scenario than the one the views show. */
		elsewhere: (scenario: string, shown: string) =>
			`Recorded in the scenario “${scenario}”. The views show “${shown}”, so they stay as they are.`,
		/** The shown scenario takes its recorded work from the one it is recorded in (`trackingscenario`). */
		shared: (scenario: string, shown: string) => `Recorded in ${scenario}, and so in ${shown} too.`,
		all: (name: string) => `${name}’s work on this task is recorded.`,
		/** Days a freeze recorded for other tasks (tracking/frozen-days.ts). */
		replaces: (tasks: readonly string[]) => `Replaces frozen work on ${tasks.join(', ')}.`,
		/** Why a record would stop a frozen plan (tracking/frozen-stop.ts). */
		stops: {
			leaves: (task: string, later: readonly string[]) =>
				`${task} would not be finished, and work after it has begun: ${later.join(', ')}.`,
			ends: (task: string, later: readonly string[]) =>
				`${task} would end after ${later.join(', ')} began.`,
			starts: (task: string, later: readonly string[]) =>
				`${task} would start after ${later.join(', ')} began.`,
			before: (task: string, sooner: readonly string[]) =>
				`${task} cannot begin before ${sooner.join(', ')} ${sooner.length === 1 ? 'begins' : 'begin'}.`,
			early: (task: string, sooner: readonly string[]) =>
				`${task} cannot begin before ${sooner.join(', ')} ${sooner.length === 1 ? 'ends' : 'end'}.`,
		},
		/** Why a task that is over in a frozen plan cannot have more work. */
		begun: (later: readonly string[]) => `Work after it has begun: ${later.join(', ')}.`,
		loadFailed: 'This could not be loaded.',
		other: 'Record more days',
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
