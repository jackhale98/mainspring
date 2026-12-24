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

/** A note and the task it is of. */
export interface LevelSource {
	readonly task: string;
	readonly entry: JournalEntryResult;
}

/**
 * The note of each task that TaskJuggler counts (Journal.rb `currentEntries`): of the latest date, the
 * worst, then the one read last. A note without a headline is not counted, and hides the older ones.
 */
function newestOf(journal: JournalResult): Map<string, LevelSource> {
	const rank = new Map(journal.levels.map((l, i) => [l.id, i]));
	const dates = new Map<string, number>();
	const best = new Map<string, LevelSource>();
	for (const e of journal.entries) {
		if (e.of.kind !== 'task') continue;
		const task = e.of.id;
		const date = dates.get(task) ?? -Infinity;
		if (e.date < date) continue;
		if (e.date > date) best.delete(task);
		dates.set(task, e.date);
		const now = best.get(task);
		const worse = !now || (rank.get(e.alert) ?? -1) >= (rank.get(now.entry.alert) ?? -1);
		if (e.headline !== '' && worse) best.set(task, { task, entry: e });
	}
	return best;
}

/**
 * The note behind each task's level, worked out once for a journal: a mark asks for it in every row. A
 * group's own note counts when no subtask's is newer (Journal.rb `currentEntriesR`), else a subtask's of
 * the group's level, the newest.
 */
function sourcesOf(journal: JournalResult): Map<string, LevelSource> {
	const own = newestOf(journal);
	const out = new Map<string, LevelSource>();
	const below = new Map<string, LevelSource>();
	const depth = (id: string): number => id.split('.').length;
	// Subtasks before their groups. The object's own keys: a task may be called `constructor`.
	const levels = Object.entries(journal.alerts).sort(([a], [b]) => depth(b) - depth(a));
	for (const [task, level] of levels) {
		const mine = own.get(task);
		const theirs = below.get(task);
		const isOwn = mine?.entry.alert === level && (!theirs || mine.entry.date >= theirs.entry.date);
		const source = isOwn ? mine : (theirs ?? mine);
		if (!source) continue;
		out.set(task, source);
		const group = task.slice(0, Math.max(0, task.lastIndexOf('.')));
		if (!Object.hasOwn(journal.alerts, group) || journal.alerts[group] !== level) continue;
		const other = below.get(group);
		if (!other || source.entry.date > other.entry.date) below.set(group, source);
	}
	return out;
}

const sources = new WeakMap<JournalResult, Map<string, LevelSource>>();

/**
 * The note behind a task's level, and whose it is: its own newest, or a subtask's when the level comes
 * from below. Null for a task at the lowest level or without a note to show.
 */
export function levelSource(journal: JournalResult, task: string): LevelSource | null {
	let all = sources.get(journal);
	if (!all) sources.set(journal, (all = sourcesOf(journal)));
	return all.get(task) ?? null;
}

/** The text's newest note of a task, as `statusNotes` reads it. */
export interface NewestNote {
	readonly epoch: number | null;
	readonly alert: string | null;
	readonly headline: string;
}

/**
 * Whether the journal, made from an older text, has the task's newest note as it is in the text now. The
 * journal's dates are minutes from `start`, the project's (ISO 8601 UTC).
 */
function has(
	journal: JournalResult,
	start: string,
	task: string,
	note: NewestNote,
	lowest: string,
): boolean {
	const own = journal.entries.filter((e) => e.of.kind === 'task' && e.of.id === task);
	const last = Math.max(...own.map((e) => e.date));
	const at = note.epoch === null ? last : (note.epoch - Date.parse(start) / 1000) / 60;
	return own.some(
		(e) =>
			e.date === last &&
			at === last &&
			e.alert === (note.alert ?? lowest) &&
			plainWords(e.headline) === note.headline,
	);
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
 * as it is. Until it is, the text counts where the task's newest note is another one than the journal's;
 * else the last level stays, so that a group whose level comes from a subtask keeps it during a run and
 * in a plan with an error.
 */
export function currentStatus(o: {
	readonly task: string;
	readonly journal: JournalResult | undefined;
	/** `ProjectInfo.start` of the journal's result. */
	readonly start: string | undefined;
	readonly fresh: boolean;
	readonly newest: NewestNote | null;
	readonly lowest: string;
}): CurrentStatus | null {
	const { task, journal, start, newest, lowest } = o;
	const current =
		o.fresh || (journal && start && newest && has(journal, start, task, newest, lowest));
	// The level is the engine's: a task that its journal gives none is at the lowest, whatever the newest
	// note says (a note without a headline, or one dated after the project, does not count).
	const none = current && journal !== undefined && !Object.hasOwn(journal.alerts, task);
	const own = newest && {
		level: none ? lowest : (newest.alert ?? lowest),
		from: null,
		headline: newest.headline,
	};
	if (!current && own) return own;
	const source = journal ? levelSource(journal, task) : null;
	// Its own note was the last one, and is not in the text any more.
	if (!source || (!current && source.task === task)) return own;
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
