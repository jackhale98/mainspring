// SPDX-License-Identifier: GPL-2.0-or-later
// User-facing copy lives in src/lib/strings*.ts (CLAUDE.md conventions). This file is what a first
// load shows; each lazily loaded view has a strings module of its own that only its chunk imports
// (strings-workload.ts, strings-lanes.ts, strings-calendar.ts, strings-resources.ts), so a view's
// copy loads with it. It passes 400 lines on purpose: the first load's copy is one module.
import type { EngineErrorKind } from '../engine/protocol';
import type { IntentType, RefusalReason } from './tjp/edit/types';
import type { ValueErrorCode } from './tjp/values/result';

/**
 * Diagnostics the document layer finds itself (src/lib/tjp/diagnostics*.ts). Engine messages
 * keep TaskJuggler's own text.
 */
export const diagnosticStrings = {
	syntax: {
		/** `cut` when the token was shortened for the message. */
		unexpected: (token: string, cut = false) => `Unexpected “${token}${cut ? '…' : ''}”.`,
		unexpectedHere: 'Unexpected text here.',
		unterminated: 'This string, comment or macro is not closed.',
		unexpectedEnd: 'The file ends too early. A closing } may be missing.',
		extraBrace: 'This } has no matching {.',
	},
	/** One plain sentence per typed-value error code (src/lib/tjp/values/result.ts). */
	value: {
		'unexpected-token': 'This value is not valid here.',
		'unexpected-end': 'A value is missing.',
		'trailing-text': 'Unexpected text after the value.',
		'macro-call': 'This value uses a macro.',
		'env-var': 'This value uses an environment variable.',
		unterminated: 'This string is not closed.',
		'junk-after-cut': 'The cut mark -8<- must end its line.',
		'bad-unit': 'This unit is not allowed here.',
		'number-range': 'This number is out of range.',
		'number-too-large': 'This number is too large.',
		'zero-duration': 'A duration must be greater than zero.',
		'duration-not-aligned': 'This duration does not fit the timing resolution.',
		'duration-too-small': 'This duration is shorter than the timing resolution.',
		'year-range': 'The year must be between 1970 and 2035.',
		'month-range': 'The month must be between 1 and 12.',
		'day-range': 'This day does not exist in that month.',
		'hour-range': 'The hour must be between 0 and 23.',
		'minute-range': 'The minutes must be between 0 and 59.',
		'second-range': 'The seconds must be between 0 and 59.',
		'zone-sign': 'A time zone offset needs a + or - sign.',
		'zone-format': 'Write the time zone offset as +hhmm or -hhmm.',
		'zone-range': 'The time zone offset is out of range.',
		'time-range': 'This time of day is not valid.',
		'time-interval': 'The end time must be after the start time.',
		'misaligned-date': 'This date does not fit the timing resolution.',
		'start-before-end': 'The end must be after the start.',
		'out-of-project': 'This date is outside the project time frame.',
		'zone-data': 'Time zone data is not available yet.',
		'bad-zone': 'Unknown time zone.',
		'not-an-id': 'This is not a valid id.',
		'too-many-bangs': "Too many '!' for a relative task id here.",
		'unsafe-text': 'This text cannot be written safely.',
		unrepresentable: 'This value cannot be written in TaskJuggler syntax.',
	} satisfies Record<ValueErrorCode, string>,
	undeclaredAttribute: (name: string) =>
		`${name} is not a custom attribute. Declare it with extend first.`,
	didYouMean: (keyword: string) => `Did you mean ${keyword}?`,
} as const;

/** The TJP editor extensions (src/lib/tjp/cm/). */
export const editorStrings = {
	lint: {
		/** Shown as the diagnostic's source in the tooltip and panel. */
		source: {
			engine: 'TaskJuggler',
			syntax: 'Syntax',
			value: 'Value',
			attribute: 'Custom attribute',
		},
		/** The message with its hint, if any. */
		message: (message: string, hint: string | null) =>
			hint === null ? message : `${message} ${hint}`,
		/** A diagnostic from a run made before the latest edits. */
		staleMessage: (message: string) =>
			`${message} (From the last run. The text has changed since.)`,
		/** Spoken when the cursor lands on a marked problem: "Error: Task 'zz' is unknown." */
		announce: (severity: string, message: string) =>
			`${severity === 'error' ? 'Error' : severity === 'warning' ? 'Warning' : 'Note'}: ${message}`,
	},
	hover: {
		task: 'Task',
		resource: 'Resource',
		macro: 'Macro',
		/** "Task app.editor “Editor”". */
		symbolTitle: (kind: string, id: string, name: string | null) =>
			name ? `${kind} ${id} “${name}”` : `${kind} ${id}`,
		scenarioSpecific: 'Takes a scenario prefix, such as plan:',
		docsLoading: 'Loading the full documentation…',
		seeAlso: (keywords: readonly string[]) => `See also: ${keywords.join(', ')}`,
		declaredAt: (file: string, line: number) => `Declared in ${file}, line ${line}`,
		unknownTarget: (written: string) => `${written} is not declared.`,
		noDocs: 'No documentation here. Put the cursor on a keyword or an id.',
	},
	completion: {
		scenario: 'Scenario prefix',
		task: 'Task',
		resource: 'Resource',
	},
	/** Go to definition, where the cursor is on nothing that has one. */
	noDefinition: 'No definition here. Put the cursor on the id of a task or a resource.',
	format: {
		formatted: 'Formatted.',
		unchanged: 'Already formatted.',
		refused: 'Fix the syntax errors before formatting.',
		stale: 'The file changed while formatting. Try again.',
	},
	/** Editor commands, for buttons, menus and the help page; shortcuts as shown per platform. */
	commands: {
		format: { label: 'Format file', mac: '⇧⌥⌘F', other: 'Shift+Alt+F' },
		showDocs: { label: 'Show documentation', mac: '⌘K ⌘I', other: 'Ctrl+K Ctrl+I' },
		goToDefinition: { label: 'Go to definition', mac: 'F12', other: 'F12' },
		nextDiagnostic: { label: 'Next problem', mac: 'F8', other: 'F8' },
		openDiagnostics: { label: 'List problems', mac: '⇧⌘M', other: 'Ctrl+Shift+M' },
	},
} as const;

/**
 * CodeMirror's own interface text (`EditorState.phrases`), so it is translated here with the
 * rest. Keys are CodeMirror's English phrases.
 */
export const codemirrorPhrases: Readonly<Record<string, string>> = {
	// @codemirror/view
	'Control character': 'Control character',
	// @codemirror/language (folding)
	'Folded lines': 'Folded lines',
	'Unfolded lines': 'Unfolded lines',
	to: 'to',
	'folded code': 'folded code',
	unfold: 'unfold',
	'Fold line': 'Fold line',
	'Unfold line': 'Unfold line',
	// @codemirror/search
	'Go to line': 'Go to line',
	go: 'go',
	Find: 'Find',
	Replace: 'Replace',
	next: 'next',
	previous: 'previous',
	all: 'all',
	'match case': 'match case',
	'by word': 'by word',
	regexp: 'regexp',
	replace: 'replace',
	'replace all': 'replace all',
	close: 'close',
	'current match': 'current match',
	'replaced $ matches': 'replaced $ matches',
	'replaced match on line $': 'replaced match on line $',
	'on line': 'on line',
	// @codemirror/autocomplete
	Completions: 'Completions',
	// @codemirror/lint
	Diagnostics: 'Diagnostics',
	'No diagnostics': 'No diagnostics',
};

export const engineStatusLabels = {
	booting: 'Starting the scheduler',
	idle: 'Ready',
	busy: 'Scheduling',
	failed: 'Failed',
} as const;

/** Keys match `EngineState` in the engine protocol (phase-0 spec 3.3). */
export type EngineStatus = keyof typeof engineStatusLabels;

/** Why an edit intent was refused (src/lib/tjp/edit/types.ts), one sentence each, for toasts. */
export const refusalStrings = {
	'unknown-target': 'That item no longer exists in the plan.',
	'text-only': 'That part of the plan is written with macros, so it can only be edited as text.',
	'macro-in-body':
		'A macro call in the way keeps this from changing safely. Edit the text instead.',
	'invalid-value': 'That value is not valid here.',
	'conflicting-attribute': 'Another setting on this task conflicts with that change.',
	inherited: 'This value comes from a parent task. Change it there.',
	'id-collision': 'Another task or resource already uses that id.',
	cycle: 'That would make the tasks depend on each other in a loop.',
	'unfixable-reference': 'Some references to this item cannot be updated safely.',
	'undeclared-flag': 'That flag is not declared in the plan.',
	'undeclared-attribute': 'That field is not declared in the plan.',
	'declared-otherwise': 'The plan already uses that field for something else.',
	'unsafe-text': 'That text cannot be written into the plan safely.',
	'needs-schedule': 'Wait for the schedule to finish, then try again.',
	'syntax-error': 'Fix the syntax errors in the text first.',
	'unsupported-form': 'The plan uses a form of this setting that cannot be edited here.',
	stale: 'The plan changed in the meantime. Try again.',
	'shared-declaration':
		'This part of a file is used in more than one place, so it is edited as text.',
	'reading-order':
		'TaskJuggler reads a plan from top to bottom, and a setting in between would then apply differently.',
	'target-changed':
		'That part of the plan changed before this edit was made. Nothing was changed; check it and try again.',
	'inherits-bookings':
		'This scenario takes its recorded work from the scenario it is based on. Record it there.',
	'booking-group': 'Work is recorded for a person, not for a group.',
	'booking-person-later':
		'This person is declared after the task, and TaskJuggler reads a plan from top to bottom. Move the person above the tasks first.',
	'booking-container': 'This task has subtasks. Record the work on one of them.',
	'booking-milestone': 'A milestone has no work to record.',
	'booking-alap':
		'This task is planned backwards from its end, and TaskJuggler records no work on such a task. Set its scheduling to “As soon as possible” first.',
	'booking-effort-set':
		'This task already says how much effort is done or left. Remove that first, then record the work.',
	'booking-no-end': 'Give the task an effort or an end first, then record the work.',
	'booking-overlap': 'Work is already recorded for this person at that time.',
	'booking-future': 'Work can only be recorded up to the status date.',
	'booking-before-start': 'That is before the start date of the task. Move the start first.',
	'booking-outside-group':
		'Those days are outside the fixed dates of the group this task is in. Change those dates first.',
	'booking-outside': 'Those days are outside the project.',
	'booking-resolution': 'Those times do not fit the time steps of the plan.',
} as const satisfies Record<RefusalReason, string>;

/** Why the scheduler stopped, by `EngineError.kind`. */
export const engineFailureStrings = {
	boot: 'The scheduler could not start.',
	crash: 'The scheduler stopped unexpectedly.',
	timeout: 'The scheduler took too long and was restarted.',
	internal: 'The scheduler failed on this plan.',
	'invalid-request': 'The scheduler could not read this request.',
} as const satisfies Record<EngineErrorKind, string>;

/** Why a piece of the plan is "text only" (src/lib/tjp/text-only.ts). */
export const textOnlyStrings = {
	'macro-body': 'Part of a macro definition.',
	'macro-call': 'Written with a macro call.',
	'env-var': 'Written with an environment variable.',
	'macro-id': 'Its id is built by a macro.',
	'auto-id': 'Its id is chosen by the scheduler.',
	'expanded-only': 'Declared by a macro.',
	'syntax-error': 'Has a syntax error.',
	opaque: 'A setting the editor does not understand yet.',
	unresolved: 'The scheduler has not named this item yet.',
} as const;

/** Intents whose undo label names the attribute ("set effort"), and the rest by type. */
type AttrIntent =
	| 'setAttr'
	| 'removeAttr'
	| 'setResourceAttr'
	| 'removeResourceAttr'
	| 'setProjectAttr'
	| 'removeProjectAttr'
	| 'setCustomAttr';

/**
 * The unified undo history (phase-2.md 6.7, ADR-0008): button text, tooltips such as
 * "Undo: set effort", and the note after an undo that names the change and its files.
 */
export const historyStrings = {
	undo: 'Undo',
	redo: 'Redo',
	undoWhat: (what: string) => `Undo: ${what}`,
	redoWhat: (what: string) => `Redo: ${what}`,
	nothingToUndo: 'Nothing to undo',
	nothingToRedo: 'Nothing to redo',
	/** Shown after an undo or redo that was not typing in the open file. */
	undone: (what: string, files: string) => `Undone: ${what} (${files})`,
	redone: (what: string, files: string) => `Redone: ${what} (${files})`,
	diverged: 'A file changed outside the undo history, so undo and redo were cleared.',
	/** Undo right after a plan was reopened (phase-4.md 7.1): the history starts when it opens. */
	reopened: 'Nothing to undo: the history starts again when a plan opens.',
	shortcuts: {
		undo: { mac: '⌘Z', other: 'Ctrl+Z' },
		redo: { mac: '⇧⌘Z', other: 'Ctrl+Y' },
	},
	typing: 'typing',
	/** The History sheet's line for a typing group. */
	typingIn: (file: string) => `Typing in ${file}`,
	/** A phone's top bar: what Undo and Redo would do, or why they cannot. */
	undoNone: 'Undo, nothing to undo',
	redoNone: 'Redo, nothing to redo',
	/** The phone's History sheet (long-press on Undo, or the status card's History row). */
	sheet: {
		title: 'History',
		open: 'Undo history',
		intro: 'Choose a change to go back to it. Redo can step forward again.',
		empty: 'Nothing to undo yet.',
		latest: 'Latest',
		/** "2 min ago": `ago` comes from Intl.RelativeTimeFormat. */
		entry: (label: string, ago: string) => `${label}, ${ago}`,
		now: 'just now',
		close: 'Close',
		/** Asked when a line is tapped: `n` entries, from the newest down to the one chosen. */
		confirmTitle: (n: number) =>
			n === 1 ? 'Undo the last change?' : `Undo the last ${n} changes, back to here?`,
		/** `label` is the oldest of them: the text goes back to just before it. */
		confirmBody: (label: string) => `The plan goes back to just before: ${label}`,
		cancel: 'Cancel',
		confirm: (n: number) => (n === 1 ? 'Undo' : `Undo ${n}`),
	},
	/** The compact message after "back to here". */
	rewound: (n: number) => `Undid ${n} ${n === 1 ? 'change' : 'changes'}.`,
	rewindStopped: (done: number, asked: number) =>
		`Stopped after undoing ${done} of ${asked}. A file changed outside the undo history, so undo and redo were cleared.`,
	rewindChanged: 'The history changed first, so nothing was undone.',
	/** A change whose intent the history does not know. */
	edit: 'edit',
	setAttr: (attr: string) => `set ${attr}`,
	removeAttr: (attr: string) => `remove ${attr}`,
	intent: {
		renameTask: 'rename task',
		addTask: 'add task',
		deleteTask: 'delete task',
		moveTask: 'move task',
		addDepends: 'add dependency',
		removeDepends: 'remove dependency',
		setDependsGap: 'change gap',
		allocate: 'allocate',
		addAllocation: 'add allocation',
		removeAllocation: 'remove allocation',
		replaceAllocation: 'replace allocation',
		addResource: 'add resource',
		deleteResource: 'delete resource',
		moveResource: 'move resource',
		renameResource: 'rename resource',
		setProjectHeader: 'edit project',
		setWorkingHours: 'set working hours',
		addLeave: 'add leave',
		updateLeave: 'change leave',
		removeLeave: 'remove leave',
		clearLeave: 'clear leave',
		gapToTask: 'convert gap to task',
		declareFlag: 'declare flag',
		addInclude: 'include file',
		moveToFile: 'move to file',
		addBooking: 'record work',
		removeBooking: 'remove recorded work',
		format: 'format',
	} satisfies Record<Exclude<IntentType, AttrIntent>, string>,
} as const;

/**
 * Gantt actions (src/lib/gantt/intents.ts, phase-2.md 6.6 and 7.1): the label of each edit, for
 * its toast and its undo entry, and why an action cannot be done. Values in labels are written as
 * in the plan ("3d") or as display dates; `about` marks a rounded effort.
 */
export const ganttActionStrings = {
	label: {
		/** "Effort of Research: 3d to about 5d". */
		value: (what: string, task: string, from: string | null, to: string, about: boolean) =>
			`${what} of ${task}: ${from === null ? '' : `${from} to `}${about ? 'about ' : ''}${to}`,
		gap: (task: string, pred: string, to: string | null) =>
			to === null
				? `No gap before ${task} after ${pred}`
				: `Gap before ${task}: ${to} after ${pred}`,
		link: (pred: string, succ: string) => `${succ} now depends on ${pred}`,
		unlink: (pred: string, succ: string) => `${succ} no longer depends on ${pred}`,
		move: (task: string) => `Moved ${task}`,
		assign: (person: string, task: string) => `${person} assigned to ${task}`,
		unassign: (person: string, task: string) => `${person} removed from ${task}`,
		replace: (from: string, to: string, task: string) => `${to} replaces ${from} on ${task}`,
		rename: (from: string, to: string) => `Renamed ${from} to ${to}`,
		progress: (task: string, percent: number) => `${task} is ${percent}% complete`,
		add: (task: string) => `Added ${task}`,
		delete: (task: string) => `Deleted ${task}`,
	},
	/** Attribute names in labels. */
	attr: {
		effort: 'Effort',
		length: 'Length',
		duration: 'Duration',
		start: 'Start',
		end: 'End',
	},
	/** Why a Gantt action is not possible before it reaches the edit API (`NotPossibleReason`). */
	notPossible: {
		milestone: 'A milestone has no length to change.',
		'milestone-progress': 'A milestone is reached or not: set 0% or 100%.',
		container: 'This task gets its dates from the tasks inside it.',
		'text-only': 'That part of the plan is written with macros, so it can only be edited as text.',
		'no-driver': 'This task does not wait on another task, so there is no gap to change.',
		'start-and-end': 'This task has a fixed start and end. Change them in the task details.',
		'engine-only': 'This link is written in a macro. Edit it as text.',
		'not-scheduled': 'This task has no dates yet. Wait for the schedule.',
		'at-limit': 'The task cannot move further that way.',
		'two-gaps':
			'This dependency has two gaps, a working-time one and a calendar one. Change them in the dependency details.',
		analysing: 'The schedule is still being analysed. Try again in a moment.',
		'container-people':
			'People are booked on subtasks. Drop them on a subtask, or assign them in the text.',
	},
	/** Why an edit was a no-op (`NoopReason`). */
	noop: {
		'already-set': 'Nothing changed: the plan already says that.',
		'already-linked': 'These tasks are already linked.',
		'not-present': 'Nothing to remove.',
	},
	/** The move question (ADR-0008 #2), asked once. */
	movePreference: {
		title: 'How should moving a task change the plan?',
		gap: 'Add a gap after the task it waits for',
		start: 'Give the task a fixed start date',
		startWarning:
			'A fixed start is a constraint: the task stays there even if work before it moves.',
	},
} as const;

/**
 * Edit toasts (state/edits.svelte.ts, components/app/Toasts.svelte; phase-2.md 6.8, 9.4, 11.2):
 * one per visual edit, with Undo while it is the newest undo step.
 */
export const toastStrings = {
	/** Beside an edit that waits only for people (T40). */
	needsPeople: 'It needs somebody to do it before the plan can be scheduled.',
	region: 'Edits',
	rescheduling: 'Rescheduling…',
	/** The edit deleted the plan's last task: the plan is empty, which is not an error. */
	deletedLast: 'Deleted. The plan has no tasks.',
	/** The edit applied, but the result that includes it does not schedule (11.2). */
	noLongerSchedules: (message: string) => `Changed. The plan no longer schedules: ${message}`,
	noMessage: 'the scheduler gave no reason',
	/** It schedules, but the result has an error the plan did not have before. */
	newError: (message: string) => `Changed, with a new error: ${message}`,
	/** The run that included the edit failed; `sentence` is from `engineFailureStrings`. */
	failed: (sentence: string) => `Changed. ${sentence}`,
	/** The index could not be built for the edit (an error in the app, not in the text). */
	unprepared: 'This change could not be prepared. Edit the text instead.',
	undo: 'Undo',
	undoWhat: (label: string) => `Undo: ${label}`,
	show: 'Show',
	showInText: 'Show in text',
	dismiss: 'Dismiss',
	/** Said once per browser, the first time an edit adds a fixed date (ADR-0008 #2). */
	constraint: {
		start: 'A fixed start is a constraint: the task stays there even if work before it moves.',
		end: 'A fixed end is a constraint: the task stays there even if work around it moves.',
	},
} as const;

/** Recorded progress beside the expected one (phase-5.md 5.3), in every view that shows it. */
export const progressStrings = {
	beside: (recorded: number, expected: number) => `${recorded}%, expected ${expected}%`,
	expected: (percent: number) => `Expected by the status date: ${percent}%`,
} as const;

const plural = (n: number, one: string, other: string): string => `${n} ${n === 1 ? one : other}`;

/**
 * The Gantt's gestures and keys (src/components/gantt, phase-2.md 7.1, 7.2, 10.2): the labels
 * that hang by a drag, the live-region sentences of the keyboard modes and the link mode, the
 * move question's buttons, the people palette and the row menu. A label by a drag says what a
 * drop would do; the toast that follows says what it did (`ganttActionStrings`).
 */
export const gestureStrings = {
	drag: {
		/** By a move: "Later by 2 working days: starts Wed, Mar 11, 2026". */
		move: (days: number, date: string, alap: boolean) =>
			`${days > 0 ? 'Later by' : 'Earlier by'} ${plural(Math.abs(days), 'working day', 'working days')}: ${alap ? 'ends' : 'starts'} ${date}`,
		/** By a resize: the edit's own label, then the day the dragged edge falls on. */
		resize: (label: string, date: string, alap: boolean) =>
			`${label}, ${alap ? 'starts' : 'ends'} ${date}`,
		progress: (percent: number) => `${percent}% complete`,
		/** At the end of what the dependencies allow: the bar stops there. */
		limit: 'Stops here: other tasks hold it',
		/** The drag cannot drop: the sentence is the refusal's. */
		blocked: (message: string) => `Not possible: ${message}`,
		/** By a link: what a drop would write, or why not. */
		linkOk: (pred: string, succ: string) => `${succ} will wait for ${pred}`,
		linkNo: (message: string) => `Not allowed: ${message}`,
	},
	live: {
		cancelled: 'Cancelled.',
		lifted: (name: string) => `${name} lifted. Drag to move it, or release to cancel.`,
		linkStart: (name: string) => `Linking from ${name}. Choose the task that comes after it.`,
		linkKeys: (name: string) =>
			`Linking from ${name}. Up and Down choose the task that comes after it, Enter links, Escape cancels.`,
		linkTarget: (name: string, verdict: string) => `${name}: ${verdict}`,
		linkAllowed: 'allowed',
		linkCancelled: 'Link cancelled.',
		progressStart: (name: string, percent: number) =>
			`Progress of ${name}: ${percent}%. Left and right change it by 5, Enter finishes.`,
		progressNow: (percent: number) => `${percent}%`,
		today: 'Scrolled to today.',
		noToday: 'Today is not on the chart.',
		nothingToDo: 'Nothing to do there.',
		noPlace: 'It cannot move that way.',
		/** An add found no place: a subtask with no task to put it under. */
		noAddPlace: 'Select a task to add a subtask to it.',
		/** The drop line, while a row is dragged. */
		rowDrop: (parent: string | null, position: number) =>
			parent === null
				? `Top level, position ${position}`
				: `Inside ${parent}, position ${position}`,
		/** Said when a person is booked from the palette by key. */
		assigned: (person: string, task: string) => `${person} booked on ${task}.`,
	},
	link: {
		banner: (name: string) => `Linking from ${name}: choose the task that comes after it.`,
		cancel: 'Cancel',
		cancelLabel: 'Cancel linking',
	},
	palette: {
		region: 'People',
		/** The toolbar control that opens the searchable list of people (polish item 17). */
		assign: 'Assign',
		assignTitle: 'Assign a person to tasks',
		switchTitle: 'Choose another person to assign',
		listLabel: 'People',
		searchLabel: 'Find a person by name or id',
		searchPlaceholder: 'Find a person',
		hint: 'Drag a person onto a bar to book them on that task. Click a person to book them on several bars in a row. With a task selected, Enter books the person on it.',
		none: 'No people in this plan yet.',
		noMatch: (query: string) => `No one matches "${query}".`,
		/** The list is its own chunk; it could not be fetched. */
		loadFailed: 'The list could not be loaded.',
		retry: 'Retry',
		count: (n: number) => (n === 1 ? '1 person' : `${n} people`),
		/** In a list option: the person is already on the selected task. */
		onSelected: 'on the selected task',
		recentRegion: 'Recently assigned',
		recent: (name: string) => `${name}: drag onto a bar`,
		/** Assign mode: the pill beside the button, and its way out. */
		assigning: (name: string) => `Assigning ${name}\u2026`,
		assigningLive: (name: string) =>
			`Assigning ${name}. Click bars to book them. Escape or Done ends it.`,
		done: 'Done',
		doneLabel: 'Done assigning',
		ended: 'Stopped assigning.',
		/** Said when Enter in the list finds the person already on the selected task. */
		already: (person: string, task: string) => `${person} is already on ${task}.`,
		/** The label by a dragged chip over a container. */
		container: 'Not on a summary: pick a subtask',
		/** The label by a dragged chip, over a bar. */
		over: (person: string, task: string) => `Book ${person} on ${task}`,
	},
	row: {
		grip: (name: string) => `Move ${name}`,
		menu: 'More actions',
		up: 'Move up',
		down: 'Move down',
		indent: 'Indent',
		outdent: 'Outdent',
		rename: 'Rename',
		add: 'Add a task after',
		delete: 'Delete',
		newTask: 'New task',
		renameLabel: (name: string) => `Rename ${name}`,
		removeLink: 'Remove the selected link',
		longer: 'Longer by one unit',
		shorter: 'Shorter by one unit',
		later: 'Later by a working day',
		earlier: 'Earlier by a working day',
		link: 'Link from this task',
		shortcuts: 'Keyboard shortcuts',
		/** The export entries of the menu (phase-4.md 18.20); what they say when done is strings-export.ts. */
		exportPng: 'Copy Gantt as image',
		exportCsv: 'Export tasks as CSV',
		/** Why an export entry cannot be chosen (its hint), and what a failed fetch of the export's code says. */
		exportWait: 'Available once the plan is scheduled',
		exportEmpty: 'No tasks are showing',
		exportOffline: 'You are offline. Try the export again when you are online.',
		exportReload: 'The export could not be loaded. Reload the page and try again.',
	},
	/** The treegrid's description of its keys, and their names in the shortcuts list. */
	keys: {
		/** Said when the focus enters the task list. */
		gridHint: (list: string) => `Shortcuts: ${list}. The row menu has them all as buttons.`,
		label: {
			size: 'Longer or shorter by one unit',
			move: 'Later or earlier by a working day',
			reorder: 'Move up or down',
			indent: 'Indent or outdent',
			link: 'Link: then Up, Down and Enter',
			progress: 'Progress: then Left and Right, Enter to finish',
			today: 'Scroll to today',
			rename: 'Rename',
			add: 'Add a task after',
			delete: 'Delete the task, or the selected link',
		},
	},
} as const;

/**
 * The inspector, the link inspector, the project sheet and the show-source sheet
 * (src/components/inspector, phase-2.md 9.3). Labels of edits read like the Gantt's own
 * ("Priority of Code: 500"), so a toast and an undo entry say the same thing whichever view made
 * the change.
 */
export const inspectorStrings = {
	/** The side panel and the bottom sheet. */
	panel: 'Details',
	taskTitle: 'Task details',
	linkTitle: 'Link details',
	/** The details of a selected person (the rest of their copy is strings-resources.ts). */
	personTitle: 'Person details',
	/** The details beside the people table with nobody selected, and when their chunk fails. */
	personEmpty: 'Select a person to see and change their details.',
	personLoadFailed: 'The person details could not be loaded.',
	taskLoadFailed: 'The task details could not be loaded.',
	close: 'Close',
	closeDetails: 'Close details',
	hidePanel: 'Hide details',
	showPanel: 'Show details',
	/** The sheet's grabber: a button that toggles the two heights, as well as a drag handle. */
	grabber: 'Details height',
	grabberFull: 'Show more',
	grabberHalf: 'Show less',
	empty: 'Select a task to see and change its details.',
	notFound: 'This task is no longer in the plan.',
	openProject: 'Project',
	projectSettings: 'Project settings',
	waiting: 'Waiting for the plan…',
	/** Why a field cannot be edited here, with the way to the text. */
	showInText: 'Show in text',
	showSource: 'Show source',
	moveToFile: 'Move to file…',
	inherited: (from: string) => `Inherited from ${from}. A value here replaces it.`,
	inheritedList: (from: string) => `from ${from}`,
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
	declarationTextOnly: 'This task is declared with a macro, so it can only be edited as text.',
	otherScenario: (name: string) =>
		`Written for the “${name}” scenario, which the editor does not change. Edit it in the text.`,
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
	dateHint: 'In the project’s time zone.',
	constraintStart:
		'A fixed start is a constraint: the task stays there even if work before it moves.',
	constraintEnd: 'A fixed end is a constraint: the task stays there even if work around it moves.',
	constraintBound: 'This limits the task but does not fix it.',
	scheduling: { asap: 'As soon as possible', alap: 'As late as possible', unset: 'Not set' },
	milestoneHint: 'A milestone is a point in time with no work.',
	increase: (what: string) => `Increase ${what}`,
	decrease: (what: string) => `Decrease ${what}`,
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
	peopleNoneYet:
		'The plan has no people yet. Add them in People, or give the task a length instead of an effort.',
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
		missing: 'This link is no longer in the plan.',
		openTask: (name: string) => `Open ${name}`,
		/** The Add buttons of "Waits for" and "Followed by" (the picker's own copy is strings-depends.ts). */
		addWaitsFor: 'Add a dependency',
		addFollowedBy: 'Add a successor',
		pickerFailed: 'The task list could not be loaded. Try again.',
	},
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
	confirmShared: (ids: string) =>
		`This part of the plan is read in more than one place (${ids}), so the change applies to all of them. Change anyway?`,
	link: {
		between: (pred: string, succ: string) => `${succ} waits for ${pred}`,
	},
} as const;

export const strings = {
	appName: 'Mainspring',
	tagline: 'TaskJuggler plans, scheduled in your browser.',
	skipToContent: 'Skip to main content',
	noscript: 'Mainspring needs JavaScript to run the scheduler in your browser.',
	engine: {
		label: 'Engine',
		notConnected: 'not connected yet',
		status: engineStatusLabels,
		failure: engineFailureStrings,
		retry: 'Try again',
	},
	/** A newer build of the app is deployed (ADR-0012). */
	update: {
		available: 'New version',
		reload: 'Reload',
		/** The status-strip button: says what it does and why. */
		reloadLabel: 'A new version of Mainspring is available. Reload to use it',
		title: 'This app',
		build: 'Build',
		check: 'Check for updates',
		/** The app details' entries to Settings and the browser's install prompt (T17). */
		settings: 'Settings…',
		install: 'Install app',
		checking: 'Checking…',
		current: 'Up to date',
		confirmReload: 'Reloading discards your changes to this plan. Reload anyway?',
		/** The update's Reload while a save or a commit runs (ADR-0012 amendment). */
		confirmSaving: 'A save or a commit is still running, and reloading stops it. Reload anyway?',
		/** The update's Reload while the conflict view is open (ADR-0012 amendment). */
		confirmConflict: 'Reloading closes the conflict view. Reload anyway?',
		/** Reload with a newer build announced, offline and with nothing waiting (T11 re-review). */
		offlineLater: 'You are offline: the new version loads the next time you are online.',
	},
	home: {
		openApp: 'Open the app',
	},
	/** Sample plans for Text mode, keyed by `Sample.id` (src/lib/workspace/samples.ts). */
	samples: {
		'poc-sample': 'Proof-of-concept plan',
		'upstream-tutorial': 'TaskJuggler tutorial',
		'syn-18-structure-include-macro': 'Includes, macros and supplements',
		'upstream-fedora-20': 'Fedora 20 release schedule',
		'gantt-manipulation': 'Gantt manipulation shapes',
		'gantt-200': 'Gantt scale: 200 tasks',
		'gantt-500': 'Gantt scale: 500 tasks',
		'fedora-res': 'Fedora 20 with people (generated)',
		'ui-basic': 'Small plan: tasks and links',
		'ui-people': 'Small plan: five people',
		'ui-multifile': 'Small plan: several files',
	},
	topBar: {
		/**
		 * The plan chip's accessible name; it opens the chooser. The visible text (the name) is
		 * part of it (WCAG 2.5.3).
		 */
		plan: (name: string) => `Plan: ${name}`,
		loading: 'Loading the plan…',
		loadFailed: (label: string) => `Could not load “${label}”.`,
		confirmSwitch: 'Switching plans discards your changes to this one. Switch anyway?',
		history: 'Undo and redo',
		undo: 'Undo',
		redo: 'Redo',
	},
	/** What an empty plan shows where its tasks would be (components/app/EmptyState.svelte). */
	empty: {
		tasksTitle: 'No tasks yet',
		addTask: 'Add task',
		/** The pointer to Text mode; a button where the editor is not on screen. */
		inText: 'or write them in Text',
	},
	/**
	 * The People shell (phase-3.md 9.1, 18.10; components/people): the views' names on desktop and
	 * tablet, the segments of the phone's People tab, the "No people" state with Add person, and the
	 * placeholders the heatmap, lanes, calendar and team views (T14 to T17) replace.
	 */
	people: {
		/** The views of the bar on the left of a desktop and a tablet (a radio group). */
		switcher: 'Views',
		view: {
			gantt: 'Gantt',
			work: 'Work',
			workload: 'Workload',
			resources: 'People',
			calendar: 'Calendar',
		},
		/** The segmented control of the phone's People tab (a tablist). */
		segments: 'People views',
		segment: { load: 'Load', lanes: 'Lanes', calendar: 'Calendar', team: 'Team' },
		loading: 'Loading the people views…',
		loadFailed: 'This view could not be loaded.',
		retry: 'Try again',
		/** The retry failed too: the browser may remember a failed import, a reload does not. */
		reload: 'Reload the page',
		/** The plan declares no resource (a heatmap, lanes or a team of nobody). */
		none: {
			title: 'No people yet',
			lead: 'Add the people who do the work. Each one is a resource in the plan.',
			add: 'Add person',
			/** The first person is named before they are added, so that the id follows the name (T39). */
			name: 'Name',
			label: (name: string) => `Added ${name}`,
		},
	},
	/** "New plan…" (ADR-0013): the chooser's entries and the sheet that makes the plan. */
	newPlan: {
		/** How the chooser and the phone's header list a plan made here. */
		listed: (name: string) => `${name} (new)`,
		title: 'New plan',
		lead: 'A new plan starts empty. You add its first task after you create it.',
		name: 'Name',
		namePlaceholder: 'Website relaunch',
		start: 'Start',
		zone: 'Time zone',
		zoneNone: 'None (UTC)',
		frameNote: 'The plan runs for one year from the start. Project settings change that later.',
		create: 'Create',
		cancel: 'Cancel',
		errors: {
			'name-empty': 'Give the plan a name.',
			'name-unsafe': 'A name cannot contain ${…} or $(…): TaskJuggler would expand it.',
			'name-backslash': 'A name cannot end with a backslash.',
			start: 'Enter a start date from 1970 to 2035.',
			zone: 'Choose a time zone from the list.',
		},
	},
	/** The theme toggle: the preference now, and what pressing it switches to. */
	theme: {
		label: 'Theme',
		pref: { system: 'System', light: 'Light', dark: 'Dark' },
		button: (current: string, next: string) => `Theme: ${current}. Switch to ${next}`,
		/** The phone's status card: the same three choices as the toggle, as a group. */
		appearance: 'Appearance',
	},
	/** Keeping plans in this browser (phase-4.md 7.1): what the app asks, and how a copy is listed. */
	keep: {
		/** "Open here instead" while this tab holds changes it could not keep (T4 re-check N1). */
		confirmTake:
			'Opening the plan here discards the changes this tab could not keep. Open it anyway?',
		/** A lazy part (opening files, Export) could not load: nothing was done; a reload helps. */
		loadFailed:
			'Could not load this part of Mainspring. Check your connection, then reload the page.',
		/** A sample's copy, as the chooser lists it (18.7). */
		copy: (label: string) => `${label} (copy)`,
	},
	/**
	 * The sync status control in the top bar and the location line (phase-4.md 11.1, 11.2; T14), the
	 * first load's part. The panel it opens has its own copy (strings-sync.ts, lazy).
	 */
	sync: {
		/** The control's accessible name; it opens the Sync panel. */
		name: (label: string) => `Sync status: ${label}`,
		/** The location line: where the plan lives (11.2). */
		location: {
			browser: 'Only in this browser',
			folder: (name: string) => `Folder “${name}” on this computer`,
			github: (owner: string, repo: string, branch: string, dir: string) =>
				`GitHub: ${owner}/${repo}, ${branch}${dir ? `, ${dir}/` : ''}`,
		},
		/** The short label of each state, beside the icon and in the name. */
		label: {
			sample: 'Sample',
			saved: 'Saved',
			changes: (n: number) => plural(n, 'change', 'changes'),
			working: {
				saving: 'Saving…',
				committing: 'Committing…',
				pulling: 'Syncing…',
				checking: 'Checking…',
			},
			queued: {
				offline: (n: number) => `Offline · ${n} waiting`,
				'needs-access': (n: number) => `Sign in · ${n} waiting`,
				retrying: (n: number) => `Retrying · ${n} waiting`,
			},
			/** 0: editing made yours the same as theirs; the conflict only waits for Apply. */
			conflict: (n: number) => (n === 0 ? 'Conflict' : plural(n, 'conflict', 'conflicts')),
			blocked: 'Fix errors',
			/** A merge brought new warnings (phase-4.md 26): one tap accepts them. */
			review: 'Review merge',
			access: {
				granted: 'Connected',
				prompt: 'Reconnect',
				'signed-out': 'Sign in',
				denied: 'No access',
			},
			failedStore: 'Changes not kept',
			failedProvider: 'Sync failed',
			readOnly: 'Read-only',
			/** A past version of the plan is open (T42). */
			past: 'Past version',
		},
	},
	panels: {
		plan: 'Plan',
		gantt: 'Gantt',
		work: 'Work',
		people: 'People',
		text: 'Text',
		tabs: 'Panels',
		/** The bar on the left of a desktop and a tablet (SideBar.svelte). */
		bar: 'Views and settings',
		settings: 'Settings',
		/** `D` with nothing selected. */
		selectFirst: 'Select a task or a person first.',
		/** `D`, `N` and `/` in a view that has no such thing. */
		noDetails: 'This view has no details panel.',
		noAdd: 'There is nothing to add in this view.',
		noFilter: 'This view has no filter.',
		outlineOpen: 'Outline',
		outlineClose: 'Close outline',
		/** The draggable divider between the editor and the Gantt in Split mode. */
		divider: 'Resize the editor and the chart',
		dividerValue: (percent: number, what: string) => `${what} ${percent}%`,
		/** The divider between the Gantt's task table and its chart. */
		tableDivider: 'Resize the task table and the chart',
		dividerTable: 'Table',
		dividerEditor: 'Editor',
		dividerChart: 'Chart',
	},
	outline: {
		/** The new task's name, typed in the list (T38). */
		adding: {
			after: (task: string) => `New task after “${task}”`,
			subtask: (task: string) => `New subtask of “${task}”`,
			end: 'New task at the end of the plan',
			placeholder: 'Name',
			add: 'Add',
			close: 'Done adding tasks',
		},
		title: 'Outline',
		tasks: 'Tasks',
		resources: 'Resources',
		noTasks: 'No tasks yet.',
		noResources: 'No resources yet.',
		textOnly: 'text only',
		errors: (n: number) => plural(n, 'error', 'errors'),
		reason: textOnlyStrings,
		/** The phone's Plan tab: a row's second line, and the selected task's bar of actions. */
		notScheduled: 'Not scheduled',
		done: (percent: number) => `${percent}% done`,
		actionsFor: (name: string) => `Actions for ${name}`,
		details: 'Details',
	},
	/** The switch between the editor, both side by side, and the Gantt (src/components/gantt). */
	view: {
		label: 'View',
		text: 'Text',
		split: 'Split',
		visual: 'Visual',
		/** The tooltip of a mode button: the shortcut Ctrl or Cmd plus the mode's number. */
		shortcut: (n: number) => `Ctrl or Cmd+${n}`,
	},
	gantt: {
		region: 'Gantt chart',
		toolbar: 'Gantt controls',
		/** The Add task (+) control (ADR-0013). */
		add: {
			label: 'Add task',
			/** The tooltip while no task is selected: the button adds at once, at the end. */
			hintEnd: 'Add a task at the end of the plan',
			/** The tooltip while one is: the button opens the two choices. */
			hintMenu: 'Add a task after the selected one, or a subtask of it',
			menu: 'Add task options',
			after: 'Add task after',
			subtask: 'Add subtask',
			/** Why "Add subtask" is off: the selected task has no id the edit API can name. */
			noSubtask: 'Not available for a task declared by a macro',
		},
		zoom: 'Zoom',
		level: { day: 'Day', week: 'Week', month: 'Month', quarter: 'Quarter' },
		/** The zoom is between two presets (after a pinch or Ctrl+wheel), nearest to this one. */
		levelCustom: (nearest: string) => `${nearest} (custom)`,
		criticalPath: 'Critical path',
		criticalUnavailable: 'The critical path is not computed yet',
		/**
		 * The critical path and float are display estimates derived from the schedule (ADR-0007):
		 * they ignore resource limits and leveling, so they are always labelled as estimates.
		 */
		estimate: {
			/** The critical-path chip's tooltip. */
			hint: 'Critical path and float are estimates: they ignore resource limits and leveling',
			/** Shown while the chip is on and the whole path ends before the status date. */
			allDone: 'Every task on the critical path ends before the status date',
			/**
			 * Ends a critical task's line, so the critical path is never colour alone (WCAG 1.4.1),
			 * and says it is an estimate.
			 */
			critical: 'On the critical path (estimate)',
			float: (amount: string) => `Float about ${amount} (estimate)`,
			days: (n: number) => (n === 1 ? '1 working day' : `${n} working days`),
			hours: (n: number) => (n === 1 ? '1 working hour' : `${n} working hours`),
		},
		/** The treegrid's live region says this after a reschedule (phase-2.md 10.1). */
		rescheduled: (finish: string | null, delta: string | null, moved: number) =>
			[
				'Rescheduled.',
				finish === null ? null : `Finish ${finish}${delta ? `, ${delta}` : ''}.`,
				moved === 0 ? 'No tasks moved.' : `${plural(moved, 'task moved', 'tasks moved')}.`,
			]
				.filter((p) => p !== null)
				.join(' '),
		/** Today has no line on the chart to go to (it is before or after the plan). */
		todayOff: 'Today (off the chart)',
		today: 'Today',
		legend: 'Lines on the chart',
		quarter: (q: number) => `Q${q}`,
		tasks: 'Tasks',
		noTasks: 'No tasks yet.',
		scheduling: 'Scheduling…',
		lastGood: 'Showing the last good schedule',
		notScheduled: 'not scheduled',
		lines: {
			today: 'Today',
			status: 'Status date',
			both: 'Today (status date)',
			/** A line whose date is outside the drawn chart, e.g. "Today, off the chart". */
			off: (line: string) => `${line}, off the chart`,
		},
		/** Summary line for the selected or hovered task, e.g. "Code: 3 Mar to 9 Mar 2026". */
		span: (name: string, from: string, to: string) => `${name}: ${from} to ${to}`,
		milestoneOn: (name: string, at: string) => `${name}: milestone on ${at}`,
		/** The task's line with the people on it, e.g. "Code: 3 Mar to 9 Mar 2026. Ana, Ben". */
		withPeople: (line: string, people: string) => `${line}. ${people}`,
		/** The task's line with its estimate note, e.g. "Code: 3 Mar to 9 Mar 2026. On the critical path (estimate)". */
		withNote: (line: string, note: string) => `${line}. ${note}`,
		unscheduledRow: (name: string) => `${name}: not scheduled yet`,
		/** The filter by person and flag (phase-3.md "Amendments from T19"; src/components/gantt/FilterControl.svelte). */
		filter: {
			/** The toolbar button. The panel's own copy is in strings-filter.ts. */
			label: 'Filter',
			title: 'Show only the tasks of one person, or with one flag',
			/** The button's name while a filter is on, e.g. "Filter: Dev 1 · flag key". */
			on: (summary: string) => `Filter: ${summary}`,
			summary: (person: string | null, flag: string | null) =>
				[person, flag === null ? null : `flag ${flag}`].filter((p) => p !== null).join(' \u00b7 '),
			clear: 'Clear filter',
			/** The count in the panel: how many tasks the filter shows. */
			shown: (n: number) => (n === 1 ? '1 task shown' : `${n} tasks shown`),
			/** The line over the task table while a filter is on (and its live region), e.g. "Dev 1 · flag key · 5 tasks". */
			note: (summary: string, n: number | null) =>
				n === null
					? summary
					: `${summary} \u00b7 ${n === 0 ? 'no tasks' : n === 1 ? '1 task' : `${n} tasks`}`,
			/** The filter's code could not be fetched: the chart shows the whole tree, and says so. */
			failed: (summary: string) => `Filter ${summary} could not load`,
			failedOn: (summary: string) => `Filter: ${summary}, could not load. Press to retry`,
			retry: 'Retry',
			none: 'No task matches the filter',
			/** The chart when nothing matches. */
			empty: 'No task matches this filter.',
			/** A row's name for a screen reader when it is shown only for the tasks under it. */
			contextRow: (line: string) => `${line}. Shown because a task under it matches the filter`,
		},
	},
	/** The Gantt's task list, a treegrid (src/components/gantt/OutlineGrid.svelte, phase-2.md 10.1). */
	grid: {
		label: 'Tasks',
		/** Said after a first tap on a phone or tablet: the task is selected, a second tap opens it. */
		tapAgain: (name: string) => `Selected ${name}. Tap again for details.`,
		/** The column headers, in the order of the cells. */
		columns: {
			number: '#',
			name: 'Task',
			start: 'Start',
			end: 'End',
			effort: 'Size',
			people: 'People',
			float: 'Float (estimate)',
			critical: 'Critical (estimate)',
			status: 'Status',
			predecessors: 'Dependencies',
			successors: 'Successors',
		},
		/** What a screen reader says for a header whose visible text is a symbol. */
		columnNames: { number: 'Row number' },
		/**
		 * The Predecessors and Successors cells (polish item 16). The eye reads row numbers: "3",
		 * "3SS +2d". A screen reader reads the task names, and the hover text the TaskJuggler ids,
		 * both through `linkWords`.
		 */
		links: {
			/** The cell's accessible name: "Predecessors: Research, Sketch". */
			predecessors: (list: string) => `Dependencies: ${list}`,
			successors: (list: string) => `Successors: ${list}`,
			/** The hover text: the same, by id. */
			predecessorsIds: (list: string) => `Dependencies: ${list}`,
			successorsIds: (list: string) => `Successors: ${list}`,
			/** The kind of link when it is not the usual finish to start, as a suffix of the number. */
			typeShort: {
				'finish-start': '',
				'start-start': 'SS',
				'finish-finish': 'FF',
				'start-finish': 'SF',
			},
			typeWords: {
				'finish-start': 'finish to start',
				'start-start': 'start to start',
				'finish-finish': 'finish to finish',
				'start-finish': 'start to finish',
			},
			/** A gap in words: "plus 2 days", and which clock it is on. */
			gapWords: (amount: string, calendar: boolean) =>
				`plus ${amount}${calendar ? ' calendar time' : ''}`,
			/** The units of a gap, said in full. */
			units: {
				d: (n: number) => (n === 1 ? '1 day' : `${n} days`),
				h: (n: number) => (n === 1 ? '1 hour' : `${n} hours`),
				min: (n: number) => (n === 1 ? '1 minute' : `${n} minutes`),
			},
			/** A link the schedule shown does not include yet. */
			pending: 'not scheduled yet',
			/** Joins what is in the brackets after a task's name. */
			and: ', ',
		},
		/** A cell with nothing to say: an en dash for the eye, a word for a screen reader. */
		empty: '–',
		emptyWords: 'none',
		yes: 'Yes',
		no: 'No',
		status: {
			scheduled: 'Scheduled',
			notScheduled: 'Not scheduled',
			pending: 'Pending',
			textOnly: 'Text only',
			/** The newest run failed: the dates are the last good schedule's. */
			outOfDate: 'Out of date',
		},
		/** The effort cell when the size is written with a macro or a variable, or does not parse. */
		sizingMacro: { text: 'Macro', full: 'From a macro' },
		sizingText: { text: 'In text', full: 'See the text' },
		/** The size in full: the value and which attribute it is, e.g. "5d effort". */
		sizing: (value: string, attr: string) => `${value} ${attr}`,
		/** What follows the value in the narrow column: effort is the usual one and says nothing. */
		sizingShort: { effort: '', length: ' len', duration: ' dur' },
		/** A date of another year than the status date's: "Jan 4 ’27". */
		otherYear: (day: string, year: string) => `${day} ’${year}`,
	},
	editor: {
		label: (path: string) => `Editor for ${path}`,
		files: 'Files',
		file: 'File',
		/** The file switcher's "+" and the phone's button: opens the New file dialog (phase-4.md 21). */
		newFile: 'New file…',
		/** On the tab or option of a file no `include` reaches (text, so that colour is not alone). */
		notIncluded: 'Not included',
		/** Its explanation (a tooltip and the tab's description). */
		notIncludedHint:
			'No include line reads this file, so the schedule ignores it. Nothing is deleted.',
		format: 'Format',
		docs: 'Docs',
		docsTitle: 'Documentation',
		close: 'Close',
	},
	/**
	 * What a first load shows of plan health: the Health button, the right panel's tabs, the phone
	 * status card's row and the polite announcement. The panel itself is strings-health.ts.
	 */
	health: {
		title: 'Plan health',
		/** A task's own findings: the mark in the tree and the row in its details (T35). */
		problems: (n: number): string => plural(n, 'problem', 'problems'),
		tab: 'Health',
		detailsTab: 'Details',
		tabs: 'Panel',
		/**
		 * The Health button: "Plan health: 12 problems"; before the first result, just the name. Zero
		 * says "0" as the badge shows it (WCAG 2.5.3: the visible text is part of the name).
		 */
		button: (n: number | null): string =>
			n === null
				? 'Plan health'
				: n === 0
					? 'Plan health: 0 problems'
					: `Plan health: ${plural(n, 'problem', 'problems')}`,
		/** The phone status card's row. */
		cardRow: (n: number | null): string => (n === null ? 'Plan health' : `Plan health: ${n}`),
		close: 'Close plan health',
		/** Said once per result: "2 new problems". */
		newProblems: (n: number): string => plural(n, 'new problem', 'new problems'),
		/** The panel's chunk could not be fetched. */
		loadFailed: 'Plan health could not be loaded.',
		loading: 'Loading plan health…',
		retry: 'Try again',
	},
	status: {
		region: 'Plan status',
		engineStarting: 'Starting the scheduler…',
		scheduling: 'Scheduling…',
		ok: 'Scheduled',
		/** A plan with no task: not an error (ADR-0013 #3). */
		empty: 'No tasks yet',
		needsPeople: 'Needs a person',
		errors: 'Scheduled with problems',
		notScheduled: 'Not scheduled: fix the errors',
		failed: 'Scheduler failed',
		idle: 'Waiting for the first schedule',
		finish: 'Finish',
		/** The top bar's words before the finish day, and before one of an older schedule. */
		finishes: 'Finishes',
		lastFinish: 'Last good',
		noFinish: 'No finish date yet',
		lastGood: 'last good',
		later: (amount: string) => `${amount} later`,
		earlier: (amount: string) => `${amount} earlier`,
		/**
		 * The status line counts the engine's errors and warnings, not every finding of the Health
		 * panel (polish 22): the empty case names what it counts, so it cannot contradict Health.
		 */
		counts: (errors: number, warnings: number) =>
			errors + warnings === 0
				? 'No scheduler problems'
				: [
						errors > 0 ? plural(errors, 'error', 'errors') : null,
						warnings > 0 ? plural(warnings, 'warning', 'warnings') : null,
					]
						.filter(Boolean)
						.join(', '),
		/** "TaskJuggler 3.8.4": the scheduler the plan runs on (it is the real one, in the browser). */
		engineVersion: (v: string) => `TaskJuggler ${v}`,
		lastRun: (time: string) => `Last run ${time}`,
		/** The button that opens the engine details; the accessible name says what it opens. */
		engineDetails: 'Engine details',
		engineDetailsTitle: 'The scheduler and its last run',
		/**
		 * The phone's top-bar status button (it replaces the footer strip): its name says the state
		 * and what it opens; the popover's own sections follow.
		 */
		button: {
			title: 'Plan status and engine details',
			/** "Plan status: Scheduled, 3 warnings. A new version is available. Engine and scheduler details" */
			name: (state: string, problems: string | null, updateAvailable: boolean) =>
				[
					`Plan status: ${[state, problems].filter((p) => p !== null).join(', ')}`.replace(
						/([^.…])$/,
						'$1.',
					),
					updateAvailable ? 'A new version is available.' : null,
					'Engine and scheduler details',
				]
					.filter((p) => p !== null)
					.join(' '),
			popoverTitle: 'Plan status',
		},
		timingTitle: 'Last run',
		/** In place of the timings when the schedule shown was reused (ADR-0015 #10). */
		reused: 'Reused the last schedule: the plan has not changed since it ran.',
		/** Under the timings: the round trip is not all scheduling. */
		timingNote:
			'Waiting and round trip is the time from sending the plan to getting the result, queueing included. The first run also includes the scheduler starting up.',
		versionsTitle: 'Versions',
		timing: {
			engine: 'Scheduler total',
			writeFs: 'Loading the files',
			parse: 'Reading the plan',
			schedule: 'Computing the schedule',
			serialize: 'Preparing the result',
			roundTrip: 'Waiting and round trip',
			process: 'Handling the result',
			tj: 'TaskJuggler',
			commit: 'TaskJuggler commit',
			ruby: 'Ruby on WebAssembly',
			bundle: 'Engine bundle',
		},
		nextProblem: 'Go to the next problem',
		unlocated: (n: number) => plural(n, 'message without a place', 'messages without a place'),
		unlocatedTitle: 'Messages without a place in the text',
		severity: { error: 'Error', warning: 'Warning', info: 'Note' },
	},
	inspector: inspectorStrings,
	refusal: refusalStrings,
	history: historyStrings,
} as const;

/**
 * The shell's engine line, e.g. "Engine: Ready". Without a status (before the page script runs,
 * or without JavaScript) it reads "Engine: not connected yet".
 */
export function engineLine(status?: EngineStatus): string {
	const text = status === undefined ? strings.engine.notConnected : strings.engine.status[status];
	return `${strings.engine.label}: ${text}`;
}
