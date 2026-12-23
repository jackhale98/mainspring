// SPDX-License-Identifier: GPL-2.0-or-later
/** The copy of the update page (ADR-0024), for someone who has never seen the app. */
import type { LinkProblem, Status, Unit } from './updates/types';

const UNIT: Record<Unit, readonly [one: string, more: string]> = {
	min: ['minute', 'minutes'],
	h: ['hour', 'hours'],
	d: ['day', 'days'],
	w: ['week', 'weeks'],
	m: ['month', 'months'],
	y: ['year', 'years'],
};
const status: Record<Status, string> = {
	'on-track': 'On track',
	'at-risk': 'At risk',
	'need-help': 'Need help',
};
const problem: Record<LinkProblem, string> = {
	none: 'This page shows the tasks someone asks you about. Open it with the link from their mail.',
	damaged:
		'This link is not complete. Mail programs sometimes cut long links: copy all of it, or ask for it again.',
	newer: 'This link was made with a newer version. Reload the page, then try it again.',
	'other-kind': 'This is an answer, not a question. Whoever asked opens it in the app.',
};

export const updatePageStrings = {
	title: 'Update your tasks',
	noscript: 'This page needs JavaScript to read your link.',
	heading: (name: string) => (name ? `${name}, how is it going?` : 'How is it going?'),
	asOf: (day: string) => `As of ${day}`,
	kept: 'Your answers stay in this browser until you send them.',
	problem,
	group: (name: string) => `in ${name}`,
	ends: (day: string) => `was due ${day}`,
	recorded: (percent: number) => `${percent}% so far`,
	asPlanned: (percent: number) => `As planned, ${percent}%`,
	done: 'Done',
	other: 'Something else',
	answer: 'Answer',
	change: 'Change',
	close: 'Close',
	clear: 'Take back',
	percent: (n: number) => `${n}%`,
	progress: 'Progress',
	status: 'How does it look?',
	statusOf: status,
	left: 'Work left',
	leftHint: (n: number, unit: Unit) =>
		`${n} ${UNIT[unit][n === 1 ? 0 : 1]} by the plan. Change it if it is more or less.`,
	unit: (unit: Unit) => UNIT[unit][1],
	unitOf: (n: number, unit: Unit) => UNIT[unit][n === 1 ? 0 : 1],
	leftProblem: 'Write a number, such as 2 or 1.5.',
	end: 'When will it be finished?',
	endProblem: 'Check this day: it is before the task starts, or years away.',
	note: 'Note',
	noteHint: 'What is in the way, or what would help?',
	days: 'Days I worked on it',
	from: 'From',
	to: 'To',
	addDays: 'Add more days',
	removeDays: 'Remove these days',
	daysProblem: 'Choose the first day, and a last day that is not before it. Check the year, too.',
	upcoming: 'Coming up',
	upcomingHint: 'Do these dates work for you? Say so in the note below if they do not.',
	started: 'I have started this',
	anything: 'Anything else?',
	anythingHint: 'Days away, or anything about no task in particular.',
	count: (n: number, all: number) => `${n} of ${all} answered`,
	send: 'Send back',
	unsendable: 'Your notes are too long to send. Shorten them.',
	how: 'Send your answers',
	mail: 'Email them',
	mailTo: (to: string) => `Email them to ${to}`,
	copy: 'Copy as text',
	copied: 'Copied. Paste it into a mail or a message.',
	copyFailed: 'Copying is not allowed here. Select the text and copy it.',
	tooLong: 'Your notes are too long for a mail link. Copy the text and paste it into a mail.',
	replyText: 'Your answers as text',
	again: 'You can change your answers and send them again. The newest ones count.',
	who: 'Anyone with this link can see these tasks and answer them.',
	subject: (plan: string, name: string) => `Update for ${plan}${name ? ` from ${name}` : ''}`,
	body: (plan: string, link: string) =>
		`Here is my update for ${plan}. Open the link to take it into the plan:\n\n${link}\n`,
};
