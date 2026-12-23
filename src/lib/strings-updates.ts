// SPDX-License-Identifier: GPL-2.0-or-later
/** The copy of asking for updates and taking them in (ADR-0024), for the manager. Loaded with the sheet. */
import { updatePageStrings } from './strings-update-page';
import type { OfferKind } from './updates/review';
import type { Standing } from './updates/round';
import type { LinkProblem, Unit } from './updates/types';

const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;

const problem: Record<LinkProblem, string> = {
	none: 'There is no update in that text. Paste the link from the mail, or the whole mail.',
	damaged:
		'This update is not complete, so nothing can be read from it. Copy all of the mail, or ask for it again.',
	newer: 'This update was made with a newer version of the app. Reload the app, then try again.',
	'other-kind': 'This is a question to someone, not their answer. Paste what they sent back.',
};
const standing: Record<Exclude<Standing, 'new'>, (name: string) => string> = {
	taken: () => 'You have applied this update before, so nothing is ticked.',
	replaced: (name) => `You have applied a later update from ${name}, so nothing is ticked.`,
	'older-round': (name) => `You have asked ${name} again since, so nothing is ticked.`,
	unknown: () =>
		'This browser did not ask for this update, so nothing is ticked. Tick what you know to be right.',
};
const kind: Record<OfferKind, string> = {
	progress: 'Progress',
	days: 'Record work',
	size: 'Size',
	note: 'Add to the note',
};

export const updatesStrings = {
	title: 'Ask for updates',
	titleFrom: (name: string) => (name ? `Update from ${name}` : 'An update'),
	intro:
		'Everyone with work that is late, running or due soon gets a link with their own tasks. They need no account.',
	asOf: (day: string) => `As of ${day}`,
	waiting: 'Waiting for the schedule…',
	noSchedule: 'This plan does not schedule yet. Plan health says what to fix.',
	nobody: 'Nobody has work that is late, running or due soon.',
	tasks: (n: number, late: number) => many(n, 'task', 'tasks') + (late > 0 ? `, ${late} late` : ''),
	noTasks: 'Nothing to ask now',
	asked: (day: string) => `Asked ${day}`,
	answered: 'Answered',
	email: 'Email',
	emailFor: (name: string) => `Email ${name} their link`,
	copy: 'Copy link',
	copyFor: (name: string) => `Copy link for ${name}`,
	copied: (name: string) => `Copied the link for ${name}.`,
	copyFailed: 'Copying is not allowed here. Select the link and copy it.',
	linkText: (name: string) => `The link for ${name}`,
	choose: (name: string) => `Tasks ${name} is asked about`,
	left: (names: readonly string[]) => `Too long for one link, so left out: ${names.join(', ')}.`,
	replyTo: 'Your mail address, for the answers',
	replyToHint:
		'It goes into the links. Without it, people copy their answer and choose where to send it.',
	who: 'Anyone who has a link can see its tasks and answer it.',
	subject: (plan: string) => `Update for ${plan}`,
	body: (name: string, plan: string, link: string) =>
		`Hello ${name},\n\nHow are your tasks in ${plan} going? Open this link and tell me. It takes a minute, and you need no account.\n\n${link}\n`,
	/** Taking one in. */
	paste: 'Paste an answer',
	pasteLabel: 'The answer someone sent you',
	pasteHint: 'The link, or the whole mail.',
	problem,
	reading: 'Checking the update against the plan…',
	otherPlan: 'This update is for another plan in this browser.',
	openPlan: 'Open that plan',
	standing,
	sent: (when: string) => `Sent ${when}`,
	noPerson: 'Whoever answered is not in the plan any more, so their work cannot be recorded.',
	note: (name: string) => (name ? `${name} says` : 'They say'),
	status: updatePageStrings.statusOf,
	words: {
		...updatePageStrings.statusOf,
		backwards: 'This task is planned backwards from its end, so its finish cannot be set here.',
	},
	workLeft: (n: number, unit: Unit) => `${n} ${updatePageStrings.unitOf(n, unit)} left`,
	end: (day: string) => `Finished by ${day}`,
	progressIs: (n: number) => `${n}%`,
	noProgress: 'No progress yet',
	changedSince: (n: number | null) =>
		n === null
			? 'The plan’s progress was taken away since you asked.'
			: `The plan’s progress was changed to ${n}% since you asked.`,
	gone: 'This task is not in the plan any more.',
	unknownTask: 'A task that is not in the plan',
	notSent: 'You did not ask about this task, so its answer is left out.',
	same: 'Nothing changes in the plan.',
	kind,
	attr: (attr: string) =>
		({ effort: 'Effort', length: 'Length', duration: 'Duration', end: 'End' })[attr] ?? kind.size,
	change: (from: string | null, to: string) => (from === null ? to : `${from} → ${to}`),
	moves: 'Moves dates',
	/** Text that several tasks share. */
	copies: 'These tasks share their text, so it changes in all of them:',
	sameDays: (task: string) =>
		`The same days are ticked for ${task}. One day can be recorded for one task.`,
	take: (n: number) => (n === 0 ? 'Done, change nothing' : `Apply ${many(n, 'change', 'changes')}`),
	back: 'Back',
	readOnly: 'This plan is open for reading only here, so nothing can be applied.',
	label: (name: string) => (name ? `Update from ${name}` : 'Update'),
	failed: {
		changed: 'The plan changed in the meantime. Look at the answers again.',
		refused: 'This could not be applied. Look at the answers again.',
	},
};
