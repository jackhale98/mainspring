// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The status notes of a task, read from the text (ADR-0029): `journalentry DATE "headline" { … }` in the
 * task's declaration and its supplements, with a body of `author`, `alert`, `flags`, `summary` and `details`
 * (rule_journalEntryAttributes, TjpSyntaxRules.rb), where the last of each counts. The grammar leaves the
 * entry opaque.
 *
 * `readEntry` gives the parts of one entry for the planner (status-notes.ts), or null when a macro is in it
 * or it has another form. `statusNotes` gives the views every note, also those: `locked` says why the app
 * cannot change one, and what could be read of it is there as it is written.
 */
import type { SyntaxNode } from '@lezer/common';
import type { TjpFile } from '../document';
import { stringValue } from '../index/scan';
import type { SymbolIndex, TaskSymbol } from '../index';
import { bodyOf, statementHead, statementsIn, statementKeyword } from '../tree';
import { dateFromEpoch, parseDate, printTjDate, resolveDate } from '../values';
import type { ZoneOffsets } from '../values/civil';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import { fileText, statementNode } from './lines';
import { errorInside } from './refuse';
import { plainDetails, plainWords } from './status-text';
import type { ResourceId, SourceRange, Span, TaskId } from './types';

/** `macro`: a macro is in it. `form`: not the form above. `shared`: its file is read more than once. */
export type NoteLock = 'macro' | 'form' | 'shared';

export interface WrittenNote {
	/** The entry's statement: `at` of `setStatusNote` and `removeStatusNote`, with the index's version. */
	readonly at: SourceRange;
	/** As written, and as an instant (epoch seconds); null when it cannot be worked out from the text. */
	readonly date: string;
	readonly epoch: number | null;
	readonly headline: string;
	readonly alert: string | null;
	/** The person's full id. */
	readonly author: ResourceId | null;
	readonly details: string | null;
	/** The details hold TaskJuggler's markup and are given as written: only the text can change them. */
	readonly markup: boolean;
	readonly summary: string | null;
	readonly flags: readonly string[];
	readonly locked: NoteLock | null;
}

/** One statement of an entry's body: the statement and its value token. */
export interface EntryAttr {
	readonly keyword: string;
	readonly at: Span;
	/** The first value token; the value of a string is without its quotes. */
	readonly token: Span;
	readonly value: string;
}

export interface EntryParts {
	readonly date: Span;
	readonly headline: Span;
	readonly words: string;
	readonly body: SyntaxNode | null;
	readonly attrs: readonly EntryAttr[];
}

const COMMENTS: ReadonlySet<string> = new Set(['LineComment', 'BlockComment']);
const spanOf = (n: SyntaxNode): Span => ({ from: n.from, to: n.to });

/** The value token's node names of each statement of the body. */
const TOKEN: Readonly<Record<string, RegExp>> = {
	author: /^(Identifier|AbsoluteId)$/,
	alert: /^Identifier$/,
	flags: /^Identifier$/,
	summary: /^String$/,
	details: /^String$/,
};

/** What follows a statement's keyword, without comments. */
function args(stmt: SyntaxNode): SyntaxNode[] {
	const out: SyntaxNode[] = [];
	for (let c = statementHead(stmt)?.nextSibling ?? null; c; c = c.nextSibling)
		if (!COMMENTS.has(c.name)) out.push(c);
	return out;
}

function readAttr(stmt: SyntaxNode, text: string): EntryAttr | null {
	const keyword = statementKeyword(stmt, text) ?? '';
	const list = args(stmt);
	const token = list[0];
	if (!token || !TOKEN[keyword]?.test(token.name)) return null;
	if (keyword !== 'flags' && list.length > 1) return null;
	if (list.some((n) => n.name !== token.name && n.name !== 'Comma')) return null;
	const raw = text.slice(token.from, token.to);
	const value = token.name === 'String' ? stringValue(raw) : raw;
	return value === null ? null : { keyword, at: spanOf(stmt), token: spanOf(token), value };
}

/** The parts of a `journalentry`, or null (module comment). */
export function readEntry(stmt: SyntaxNode, text: string): EntryParts | null {
	if (statementKeyword(stmt, text) !== 'journalentry' || stmt.firstChild?.name !== 'Keyword')
		return null;
	const [date, headline, body, more] = args(stmt);
	if (!date || !/^Date(Expr)?$/.test(date.name) || headline?.name !== 'String') return null;
	if (more || (body && body.name !== 'Body')) return null;
	const words = stringValue(text.slice(headline.from, headline.to));
	if (words === null) return null;
	const attrs: EntryAttr[] = [];
	for (const s of body ? statementsIn(body) : []) {
		const a = readAttr(s, text);
		if (!a) return null;
		attrs.push(a);
	}
	return {
		date: spanOf(date),
		headline: spanOf(headline),
		words,
		body: body ?? null,
		attrs,
	};
}

/** The last statement of the body with this keyword, the one that counts. */
export const attrOf = (p: EntryParts, keyword: string): EntryAttr | null =>
	p.attrs.filter((a) => a.keyword === keyword).pop() ?? null;

/** The full id of the person an `author` in `file` names. */
export function authorId(index: SymbolIndex, file: string, written: string): ResourceId {
	const prefix = index.visits.find((v) => v.file === file)?.resourcePrefix;
	return prefix?.kind === 'id' ? `${prefix.id}.${written}` : written;
}

/** The instant a date in `file` at `at` stands for, or null when the text does not say. */
export function instantOf(index: SymbolIndex, file: string, at: Span, text: string): number | null {
	const c = index.contextAt(file, at.from);
	const d = c.unknown.has('zone') ? null : parseDate(text.slice(at.from, at.to));
	const e = d?.ok ? resolveDate(d.value, c) : null;
	return e?.ok ? e.value : null;
}

/** What can be read of an entry the planner cannot change. */
function rest(stmt: SyntaxNode, text: string): Omit<WrittenNote, 'at' | 'epoch' | 'locked'> {
	const list = args(stmt);
	const src = (n: SyntaxNode | undefined): string => (n ? text.slice(n.from, n.to) : '');
	const head = list.find((n) => /String$/.test(n.name));
	const body = bodyOf(stmt);
	const one = (keyword: string): string | null => {
		const s = body && statementsIn(body).find((n) => statementKeyword(n, text) === keyword);
		const v = s ? src(args(s)[0]) : '';
		return /^["']/.test(v) ? v.slice(1, -1) : v || null;
	};
	return {
		date: src(list[0]),
		headline: plainWords(src(head).replace(/^(["'])([^]*)\1$/, '$2')),
		alert: one('alert'),
		author: one('author'),
		details: one('details'),
		markup: true,
		summary: one('summary'),
		flags: [],
	};
}

function read(index: SymbolIndex, file: TjpFile, at: SourceRange): WrittenNote | null {
	const text = fileText(file);
	const node = statementNode(file, at);
	if (!node) return null;
	const p = readEntry(node, text);
	const macro = index
		.textOnly(at.file)
		.some((t) => !/opaque|error/.test(t.reason) && t.at.from < at.to && at.from < t.at.to);
	if (!p || macro || errorInside(file, node))
		return { at, epoch: null, locked: macro ? 'macro' : 'form', ...rest(node, text) };
	const val = (keyword: string): string | null => attrOf(p, keyword)?.value ?? null;
	const author = val('author');
	const written = val('details');
	const details = written?.trim() ? plainDetails(written) : null;
	return {
		at,
		date: text.slice(p.date.from, p.date.to),
		epoch: instantOf(index, at.file, p.date, text),
		headline: plainWords(p.words),
		alert: val('alert'),
		author: author === null ? null : authorId(index, at.file, author),
		details: details?.text ?? null,
		markup: details?.markup ?? false,
		summary: val('summary'),
		flags: p.attrs
			.filter((a) => a.keyword === 'flags')
			.flatMap((a) => text.slice(a.token.from, a.at.to).match(/[A-Za-z_]\w*/g) ?? []),
		locked: index.visits.filter((v) => v.file === at.file).length > 1 ? 'shared' : null,
	};
}

/** The entries in the task's own bodies, in reading order. */
export const entrySites = (sym: TaskSymbol): SourceRange[] =>
	sym.attrs.filter((a) => a.keyword === 'journalentry').map((a) => a.statement);

/**
 * The task's notes by date, oldest first; of two with one date the one read later is last, and one whose
 * date the text does not give goes to the end.
 */
export function statusNotes(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	task: TaskId,
): readonly WrittenNote[] {
	const sym = index.tasks.get(task);
	const out: WrittenNote[] = [];
	for (const at of sym ? entrySites(sym) : []) {
		const file = ws.files.get(at.file);
		const note = file && read(index, file, at);
		if (note) out.push(note);
	}
	const when = (n: WrittenNote): number => n.epoch ?? Infinity;
	return out.sort((a, b) => (when(a) === when(b) ? 0 : when(a) - when(b)));
}

const STRING = /"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'/.source;
/** One level: its id, its name and its colour. */
const LEVEL = new RegExp(`(\\w+)\\s*(${STRING})\\s*(?:${STRING})`, 'g');

/**
 * The levels of the plan's own `alertlevels`, id and name: `none` without one, `unknown` when a macro may
 * write them or the statement has something else in it, such as a comment.
 */
function ownLevels(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
): ReadonlyMap<string, string> | 'none' | 'unknown' {
	for (const [path, file] of ws.files) {
		const all = fileText(file);
		if (!/\balertlevels\b/.test(all)) continue;
		const at = index
			.textOnly(path)
			.find((t) => t.reason === 'opaque' && /^alertlevels\b/.test(all.slice(t.at.from, t.at.to)));
		const text = at ? all.slice(at.at.from + 'alertlevels'.length, at.at.to) : '$';
		if (text.includes('$') || !/^[\s,]*$/.test(text.replace(LEVEL, ''))) return 'unknown';
		const named = [...text.matchAll(LEVEL)];
		return new Map(named.map((m) => [m[1] ?? '', stringValue(m[2] ?? '') ?? '']));
	}
	return 'none';
}

/** The levels the plan's own `alertlevels` names, or TaskJuggler's; null when the text does not say. */
export function alertLevels(ws: WorkspaceSnapshot, index: SymbolIndex): readonly string[] | null {
	const own = ownLevels(ws, index);
	if (own === 'unknown') return null;
	return own === 'none' ? ['green', 'yellow', 'red'] : [...own.keys()];
}

/** The names the plan's own `alertlevels` gives, by id; null without such a statement in plain text. */
export function alertNames(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
): ReadonlyMap<string, string> | null {
	const own = ownLevels(ws, index);
	return typeof own === 'string' ? null : own;
}

/** What `noteDate` needs of the engine's `ProjectInfo`: a result's `project` fits as it is. */
export interface NoteFrame {
	/** ISO 8601 UTC. */
	readonly start: string;
	/** ISO 8601 UTC. */
	readonly end: string;
	readonly timezone: string | null;
	readonly timingResolutionMin: number;
}

/**
 * The date for a new note made at `now` (epoch seconds): in the plan's time zone, on its resolution and
 * inside its dates, and one step after the newest of the task's `notes` (`statusNotes`, or the engine's)
 * when that is not earlier, because TaskJuggler takes the worst of two notes with one date (ADR-0029 #4).
 * `tied`: the newest note is at the project's end, so there is no later date and the two share it.
 *
 * The frame is the engine's, not the text's: TaskJuggler reads the project's own dates in UTC, before
 * `timezone` applies, so a plan of Berlin that starts on 2026-01-05 starts at 01:00 there. Null without
 * the zone's data.
 */
export function noteDate(
	project: NoteFrame,
	notes: ReadonlyArray<{ readonly epoch: number | null }>,
	now: number,
	zones?: ZoneOffsets,
): { readonly date: string; readonly epoch: number; readonly tied: boolean } | null {
	const step = project.timingResolutionMin * 60;
	const floor = (n: number): number => Math.floor(n / step) * step;
	const end = floor(Date.parse(project.end) / 1000);
	const start = Math.ceil(Date.parse(project.start) / 1000 / step) * step;
	let at = Math.min(Math.max(floor(now), start), end);
	const newest = Math.max(...notes.map((n) => n.epoch ?? -Infinity));
	if (newest >= at) at = Math.min(floor(newest) + step, end);
	const d = dateFromEpoch(at, { zone: project.timezone, ...(zones ? { zones } : {}) });
	const text = d && printTjDate(d);
	return text?.ok ? { date: text.value, epoch: at, tied: newest >= end } : null;
}
