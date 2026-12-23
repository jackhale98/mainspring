// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of scenarios and the baseline (phase-5.md release 5). Loaded with their screens. In the terms
 * of project management, which a reader is taken to know (user, 2026-12-23): baseline, actual, variance.
 */
const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;

export const scenariosStrings = {
	finishes: (day: string) => `Finish ${day}`,
	noFinish: 'Not scheduled',
	variance: (n: number) => (n === 0 ? 'No variance' : `Variance: ${many(n, 'task', 'tasks')}`),
	/** The list. */
	listOf: (shown: string, base: string) => `${shown} vs ${base}`,
	none: 'No variance.',
	nothing: 'Nothing to compare with.',
	new: 'New',
	removed: 'Removed',
	waiting: 'Scheduling…',
	finish: 'Finish',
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
	nobody: 'None',
	baselines: 'Baselines',
	scenarios: 'Scenarios',
	/** The plan's settings: its baselines and scenarios. */
	manage: { baseline: 'Baselines…', scenarios: 'Scenarios…' },
	count: (n: number) => (n === 0 ? 'None' : String(n)),
	name: 'Name',
	setOn: (day: string) => `Set ${day}`,
	under: (name: string) => `Based on ${name}`,
	set: 'Set baseline',
	add: 'Add scenario',
	newOne: { baseline: 'New baseline', scenario: 'New scenario' },
	newBaseline: (n: number) => `Baseline ${n}`,
	newScenario: (n: number) => `Scenario ${n}`,
	rename: 'Rename',
	delete: 'Delete',
	taken: 'This name is already used.',
	wait: 'The plan is being scheduled. Try again in a moment.',
	errors: 'The plan has errors. Fix them first.',
	failed: 'This could not be saved.',
	/** Why an edit was refused, by the edit API's reason. */
	refused: {
		'id-collision': 'This name is already used.',
		inherited: 'Other scenarios are based on this one. Delete them first.',
		'conflicting-attribute': 'The plan records its progress in this scenario.',
		'inherits-bookings': 'The plan records its progress in this scenario.',
		'unfixable-reference': 'A report in the plan uses this scenario.',
		'unsafe-text': 'This name has characters TaskJuggler cannot take.',
	},
	/** The edits, in the toast and for Undo. */
	edit: {
		set: (name: string) => `Set baseline “${name}”`,
		added: (name: string) => `Added scenario “${name}”`,
		deleted: (name: string) => `Deleted “${name}”`,
		renamed: (from: string, to: string) => `Renamed “${from}” to “${to}”`,
	},
};
