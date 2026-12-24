// SPDX-License-Identifier: GPL-2.0-or-later
// Copy of the freeze (ADR-0029): the refusals, which load with its handlers (tjp/edit/freeze.ts), and the screens.
import { refusalStrings } from './strings';
import type { FreezeRefusal } from './tjp/edit/types';

export const freezeRefusals = {
	'freeze-early':
		'That day begins before the status date, or before the end of recorded work. Choose a later day.',
	'freeze-alap':
		'A task with work before that day is planned backwards from its end, and TaskJuggler keeps no recorded work on such a task. Set its scheduling to “As soon as possible” first.',
	'freeze-effort-set':
		'A task with work before that day says how much effort is done or left. Remove that first.',
	'freeze-unreadable':
		'The file with the recorded work holds something the app did not write, so it is edited as text.',
	'freeze-scenarios':
		'A scenario takes its recorded work from this one, but its dates before that day are different.',
} satisfies Record<FreezeRefusal, string>;

Object.assign(refusalStrings, freezeRefusals);

/** What the freeze screens say (components/freeze, and the status date's place). */
export const freezeStrings = {
	freeze: 'Freeze…',
	again: 'Freeze again…',
	unfreeze: 'Unfreeze',
	frozen: (day: string) => `Frozen before ${day}`,
	/** The status date is written in a macro, so the day cannot be told. */
	frozenAt: 'Frozen',
	/** The names of tasks, the first three of a long list. */
	names: (names: readonly string[]) =>
		names.length > 4
			? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
			: names.join(', '),
	sheet: {
		title: 'Freeze',
		date: 'Freeze date',
		hint: 'Work before this day is kept as planned.',
		later: 'Choose today or an earlier day.',
		/** Today cannot be frozen, and no later day can be chosen. */
		statusLater:
			'The status date is later than the start of today. Set it to the start of today or earlier first.',
		workToday: 'Work is recorded for today already. Freeze tomorrow.',
		noWork: 'No work is planned before this day.',
		keeps: (day: string) => `Work before ${day} is kept.`,
		behind: (n: number) => `Tasks behind (${n})`,
		update: (name: string) => `Change work left of ${name}`,
		left: 'Work left',
		leftOf: (name: string) => `Work left of ${name}`,
		progress: (complete: number, expected: number) => `${complete}% done, ${expected}% by this day`,
		successor: (names: string) => `Later work is recorded: ${names}`,
		noEffort: 'Not sized by effort',
		textOnly: 'Effort is written in a macro',
		badLeft: 'Write it like 3d or 4h.',
		persistent: (name: string) => `${name}: another person may finish it.`,
		reopens: (name: string) => `${name}: may show as not quite finished.`,
		preview: 'Preview',
		waiting: 'Waiting for the schedule…',
		errorsFirst: 'Fix the errors in the plan first.',
		trying: 'Trying the freeze…',
		cancel: 'Cancel',
		back: 'Back',
		confirm: 'Freeze',
		/** `other`: besides the ones whose "Work left" was changed, which are not listed. */
		moved: (n: number, other: boolean) =>
			`${n} ${other ? 'other ' : ''}${n === 1 ? 'task' : 'tasks'} would move`,
		noneMoved: (other: boolean) => (other ? 'No other task would move.' : 'No task would move.'),
		start: 'Start',
		finish: 'Finish',
		to: (from: string, to: string) => `${from} → ${to}`,
		toSaid: (from: string, to: string) => `from ${from} to ${to}`,
		unscheduled: 'not scheduled',
		more: (n: number) => `and ${n} more`,
		over: (n: number) =>
			n === 1
				? '1 task is booked a little over its effort.'
				: `${n} tasks are booked a little over their effort.`,
		stops: (names: string) =>
			names
				? `Not frozen: with this freeze the plan would stop at ${names}.`
				: 'Not frozen: with this freeze the plan would not schedule.',
		noRun: 'The freeze could not be tried. Nothing was written.',
		changed: 'The plan changed meanwhile. Check the dates again.',
		nothing: 'The plan is frozen like this already.',
		failed: 'The freeze could not be written.',
	},
	/** The names of the edits, for Undo. */
	edit: {
		freeze: (day: string) => `Frozen before ${day}`,
		unfreeze: 'Unfrozen',
		clear: 'Cleared recorded work',
	},
	way: {
		title: 'The frozen plan does not schedule.',
		find: 'Find a way out',
		looking: 'Looking for a way out…',
		cancel: 'Cancel',
		clear: (names: string) => `Clearing the recorded work of ${names} is enough.`,
		clearButton: 'Clear recorded work',
		all: (names: string) =>
			names
				? `Only unfreezing helps. The recorded work of ${names} goes.`
				: 'Only unfreezing helps.',
		none: 'The plan does not schedule without the freeze either.',
		failed: 'The search did not finish.',
		retry: 'Try again',
		errors: (n: number) => (n === 1 ? '1 error' : `${n} errors`),
	},
	loadFailed: 'This could not be loaded.',
} as const;
