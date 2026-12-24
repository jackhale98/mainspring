// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the views say about status notes (ADR-0029): the headline and details of what was typed, the
 * level a task has, and which task a group's level comes from. The level itself is the engine's
 * (`journal.alerts`) and is never worked out here; only the note to show beside it is picked.
 */
import type { JournalEntryResult, JournalResult } from '../../engine/protocol';
import { plainWords } from '../tjp/edit/status-text';

/** What the field of a note starts with; a headline that only says the level is left out. */
export function noteText(
	note: { readonly headline: string; readonly details: string | null },
	levelName: string | null,
): string {
	const head = note.headline === levelName ? '' : note.headline;
	return note.details === null ? head : `${note.headline}\n${note.details}`;
}

/** "Need help · Waiting for parts", or the level alone when the words only repeat it. */
export const levelLine = (level: string, headline: string | null): string =>
	headline === null || headline === '' || headline === level ? level : `${level} · ${headline}`;

/**
 * The task's note that TaskJuggler counts (Journal.rb `currentEntries`): of the latest date, the worst,
 * then the one read last. A note without a headline is not counted, and hides the older ones.
 */
export function newestEntry(journal: JournalResult, task: string): JournalEntryResult | null {
	const rank = (e: JournalEntryResult): number => journal.levels.findIndex((l) => l.id === e.alert);
	let date = -Infinity;
	let best: JournalEntryResult | null = null;
	for (const e of journal.entries) {
		if (e.of.kind !== 'task' || e.of.id !== task || e.date < date) continue;
		if (e.date > date) best = null;
		date = e.date;
		if (e.headline !== '' && (!best || rank(e) >= rank(best))) best = e;
	}
	return best;
}

/**
 * The note behind a task's level, and whose it is: its own newest, or a subtask's when the level comes
 * from below (Journal.rb `currentEntriesR`: a group's own note counts when no subtask's is newer). Null
 * for a task at the lowest level or without a note to show.
 */
export function levelSource(
	journal: JournalResult,
	task: string,
): { readonly task: string; readonly entry: JournalEntryResult } | null {
	// A task may be called `constructor`.
	const level = Object.hasOwn(journal.alerts, task) ? journal.alerts[task] : undefined;
	if (level === undefined) return null;
	const own = newestEntry(journal, task);
	let below: { task: string; entry: JournalEntryResult } | null = null;
	for (const [id, at] of Object.entries(journal.alerts)) {
		const child = id.startsWith(`${task}.`) && !id.slice(task.length + 1).includes('.');
		if (!child || at !== level) continue;
		const s = levelSource(journal, id);
		if (s && (!below || s.entry.date > below.entry.date)) below = s;
	}
	if (own && own.alert === level && (!below || own.date >= below.entry.date))
		return { task, entry: own };
	return below ?? (own ? { task, entry: own } : null);
}

export interface CurrentStatus {
	/** The level's id. */
	readonly level: string;
	/** The subtask the level comes from; null for the task's own. */
	readonly from: string | null;
	readonly headline: string | null;
}

/**
 * The status a task has now; null without a note and without a level. `fresh`: the journal is of the text
 * as it is. Until it is, the task's newest note in the text says more than the result.
 */
export function currentStatus(o: {
	readonly task: string;
	readonly journal: JournalResult | undefined;
	readonly fresh: boolean;
	readonly newest: { readonly alert: string | null; readonly headline: string } | null;
	readonly lowest: string;
}): CurrentStatus | null {
	const { task, journal, newest, lowest } = o;
	// The level is the engine's: a task that its journal gives none is at the lowest, whatever the newest
	// note says (a note without a headline, or one dated after the project, does not count).
	const none = o.fresh && journal !== undefined && !Object.hasOwn(journal.alerts, task);
	const own = newest && {
		level: none ? lowest : (newest.alert ?? lowest),
		from: null,
		headline: newest.headline,
	};
	if (!o.fresh && own) return own;
	const source = journal ? levelSource(journal, task) : null;
	if (!source) return own;
	return {
		level: journal?.alerts[task] ?? lowest,
		from: source.task === task ? null : source.task,
		headline: plainWords(source.entry.headline),
	};
}

/**
 * When a note was written, in the plan's zone, with its year when that is not this one's. A date written
 * without a time, or at midnight, shows as a day.
 */
export function noteWhen(
	epoch: number | null,
	written: string,
	zone: string | null,
	now: number,
	locale?: string,
): string {
	if (epoch === null) return written;
	const format = (o: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => {
		try {
			return new Intl.DateTimeFormat(locale, { ...o, timeZone: zone ?? 'UTC' });
		} catch {
			return new Intl.DateTimeFormat(locale, { ...o, timeZone: 'UTC' });
		}
	};
	const year = format({ year: 'numeric' });
	const other = year.format(epoch * 1000) !== year.format(now * 1000);
	const timed = /^\d+-\d+-\d+-(?!0?0:00)/.test(written);
	return format({
		day: 'numeric',
		month: 'short',
		...(timed ? { hour: '2-digit', minute: '2-digit' } : {}),
		...(other ? { year: 'numeric' } : {}),
	}).format(epoch * 1000);
}
