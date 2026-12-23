// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of scenarios and the baseline (phase-5.md release 5). Loaded with their screens. In the terms
 * of project management, which a reader is taken to know (user, 2026-12-23): baseline, actual, variance.
 */
const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;

export const scenariosStrings = {
	/** The names "Set baseline" gives the plan as it is and the scenario it adds. */
	baseline: 'Baseline',
	actual: 'Actual',
	chip: 'Scenario:',
	title: 'Scenario',
	finishes: (day: string) => `Finish ${day}`,
	noFinish: 'Not scheduled',
	variance: (n: number) => (n === 0 ? 'No variance' : `Variance: ${many(n, 'task', 'tasks')}`),
	/** The list. */
	listOf: (shown: string, base: string) => `${shown} vs ${base}`,
	none: 'No variance.',
	atBaseline: 'This is the baseline. Switch scenario to see the variance.',
	waiting: 'Scheduling…',
	finish: 'Finish',
	/** "+3 days", "−2 hours". */
	shift: (n: number, unit: 'day' | 'hour', later: boolean) =>
		`${later ? '+' : '−'}${many(n, unit, `${unit}s`)}`,
	soon: (later: boolean) => `${later ? '+' : '−'}<1 hour`,
	same: '0 days',
	starts: (how: string) => `Start ${how}`,
	onlyIn: (name: string) => `${name} only`,
	start: 'Start',
	end: 'End',
	on: 'On',
	noDate: 'No date',
	change: (from: string, to: string) => `${from} → ${to}`,
	chart: 'Show in Gantt',
	details: 'Details',
	more: (n: number) => `Show ${n} more`,
	/** The plan's settings. */
	about:
		'Saves the current schedule as the baseline. Dates, effort and progress then change in Actual.',
	note: 'New tasks, links and assignments also change the baseline.',
	noteTracked: 'New tasks, links, assignments and recorded work also change the baseline.',
	set: 'Set baseline',
	/** The labels of the edits, for the toast and Undo. */
	renamed: 'Rename scenario',
	deleted: (name: string) => `Delete scenario ${name}`,
	failed: 'The baseline could not be set.',
	isSet: 'Set',
	notSet: 'Not set',
};
