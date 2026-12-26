// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of the list of keyboard shortcuts (components/app/ShortcutsSheet.svelte; ADR-0025 #10), a
 * lazy module. The task list's own keys are named in `gestureStrings.keys.label`, which the list
 * itself says to a screen reader.
 */
import type { AppCommand } from './state/keys';

export const keysStrings = {
	title: 'Keyboard shortcuts',
	app: 'Everywhere',
	appHint:
		'Not while you type in a field or in the text. Press G, let go, then press the second letter.',
	then: 'then',
	command: {
		gantt: 'Go to the Gantt',
		work: 'Go to Work',
		workload: 'Go to Workload',
		resources: 'Go to People',
		calendar: 'Go to the Calendar',
		reports: 'Go to Reports',
		health: 'Open plan health',
		settings: 'Open the settings',
		add: 'Add a task, a person, an issue or leave, in the view that is open',
		filter: 'Filter the view, or choose whose work or leave it shows',
		details: 'Open or close the details of what is selected',
		help: 'This list',
	} satisfies Record<AppCommand, string>,
	fixed: [
		['Text, Split, Visual', 'Ctrl or Cmd+1, 2, 3'],
		['Save or commit', 'Ctrl or Cmd+S'],
		['Undo, redo', 'Ctrl or Cmd+Z, Shift+Ctrl or Cmd+Z'],
	],
	tasks: 'In the task list',
	tasksHint:
		'These work with the focus on a task in the task list. Every one is also in the row menu.',
	/** WCAG 2.1.4: single letters can be turned off. */
	letters: 'Use letters on their own as shortcuts',
	lettersHint: 'Turn this off if you dictate, or press keys by accident. For this browser.',
	all: 'Show all shortcuts',
} as const;
