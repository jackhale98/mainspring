// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The issues a commit can close (phase-5.md, release 3): those linked from a task whose recorded progress
 * this commit takes to 100 %, in the repository the plan is in. The Commit sheet offers each with a box that
 * is off; ticked, the words that close it are a line of the message, where the person sees them. GitHub
 * closes the issue when the commit is on the repository's default branch.
 */
import { issueLinks } from '../issues/links';
import { sameRepo } from '../issues/url';
import type { SymbolIndex } from '../tjp/index';
import type { ScheduleSummary, TaskSummary } from './types';

export interface Closable {
	readonly number: number;
	/** The task's name. */
	readonly task: string;
}

const written100 = (t: TaskSummary | undefined): boolean =>
	/^complete 100(\.0+)?$/.test(t?.written?.['complete'] ?? '');
/** A task at 100 %; a group when all its tasks are. */
function isDone(s: ScheduleSummary, id: string): boolean {
	if (written100(s.tasks.get(id))) return true;
	const own = [...s.tasks].filter(([, t]) => t.parent === id);
	return own.length > 0 && own.every(([child]) => isDone(s, child));
}

/** `before`: what the commit follows; without it nothing is known to be new, so nothing is offered. */
export function closable(
	before: ScheduleSummary | null,
	after: ScheduleSummary | null,
	index: Pick<SymbolIndex, 'customAttributeUses'>,
	repo: string,
): readonly Closable[] {
	if (!before || !after) return [];
	const links = issueLinks(index).filter((l) => sameRepo(l.repo, repo));
	const out = new Map<number, Closable | null>();
	for (const l of links) {
		const task = after.tasks.get(l.task);
		if (!task) continue;
		// Two tasks of one issue: it is done when both are.
		if (!isDone(after, l.task)) out.set(l.number, null);
		else if (
			!out.has(l.number) &&
			!links.every((x) => x.number !== l.number || isDone(before, x.task))
		)
			out.set(l.number, { number: l.number, task: task.name });
	}
	return [...out.values()].filter((c) => c !== null);
}

const line = (n: number): string => `Closes #${n}`;
/** The words GitHub closes issue `n` at, wherever they stand and however they were typed. */
const words = (n: number, flags = 'i'): RegExp =>
	new RegExp(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?[ \\t]+#${n}\\b`, flags);

/** Whether the message closes issue `n`. */
export const closes = (message: string, n: number): boolean => words(n).test(message);

/** The lines of a message that the boxes wrote; `''` without one. */
export const closingLines = (message: string): string =>
	message
		.split('\n')
		.filter((l) => /^Closes #\d+$/.test(l.trim()))
		.join('\n');

/** The message with the line that closes issue `n`, or without it; the rest stays as it was typed. */
export function withClosing(message: string, n: number, on: boolean): string {
	if (on === closes(message, n)) return message;
	if (!on) {
		const rest = message.split('\n').filter((l) => l.trim() !== line(n));
		// Typed inside a sentence, only the number stays.
		return rest.join('\n').replace(words(n, 'gi'), `#${n}`).trimEnd();
	}
	const text = message.trimEnd();
	const last = text.split('\n').at(-1) ?? '';
	// The lines that close issues stand together, a blank line under the rest.
	return text === ''
		? line(n)
		: `${text}${/^Closes #\d+$/.test(last.trim()) ? '\n' : '\n\n'}${line(n)}`;
}
