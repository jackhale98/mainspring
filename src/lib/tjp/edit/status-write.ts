// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The text of a status note and of a change to one, for the planner (status-notes.ts, which says what is
 * written and why): the checks of its date, author and level, and the ops for the body of an entry.
 */
import type { SyntaxNode } from '@lezer/common';
import type { TjpFile } from '../document';
import { parseDate, printDate, resolveDate, resolveProjectDate } from '../values';
import { resourceText } from './allocation';
import {
	fileText,
	indentUnit,
	insertStatement,
	isBlankChar,
	lineBreakNear,
	lineIndent,
	lineStart,
	removeStatements,
	renderStatement,
	replaceSpan,
} from './layout';
import { readBefore } from './props';
import { alertLevels, attrOf, type EntryParts } from './status-read';
import { detailsSource, headlineWords } from './status-text';
import {
	isRefused,
	refused,
	type EditContext,
	type EditOp,
	type Refused,
	type SourceRange,
	type StatusNote,
} from './types';

/** A note's parts as text of the plan at one place. */
interface Written {
	readonly date: string;
	readonly epoch: number | null;
	readonly words: string;
	readonly author: string | null;
	readonly alert: string | null;
	readonly details: string | null;
}

/** The date as written, checked where it is read; the instant is null when the text does not give it. */
export function checkDate(
	ctx: EditContext,
	date: string,
	at: SourceRange,
): { date: string; epoch: number | null } | Refused {
	const bad = refused('invalid-value', [at]);
	const p = parseDate(date);
	const text = p.ok && p.value.kind === 'date' ? printDate(p.value) : null;
	if (!p.ok || !text?.ok) return bad;
	const c = ctx.index.contextAt(at.file, at.from);
	if (c.unknown.has('zone')) return { date: text.value, epoch: null };
	const r = (c.unknown.has('frame') ? resolveDate : resolveProjectDate)(p.value, c);
	if (!r.ok && r.error.code !== 'zone-data') return bad;
	return { date: text.value, epoch: r.ok ? r.value : null };
}

/** The author and the headline's words at `point` (module comment). */
export function authorAt(
	ctx: EditContext,
	note: StatusNote,
	point: SourceRange,
): { author: string | null; words: string } | Refused {
	const words = headlineWords(note.headline);
	if (words === '') return refused('invalid-value', [point]);
	if (note.author === null) return { author: null, words };
	const person = ctx.index.resources.get(note.author);
	if (!person) return refused('unknown-target');
	const text = resourceText(ctx, note.author, point.file);
	if (!isRefused(text) && readBefore(ctx, person.decl.header, point))
		return { author: text, words };
	const name = headlineWords(person.name ?? '') || note.author;
	return { author: null, words: words.startsWith(`${name}: `) ? words : `${name}: ${words}` };
}

/** `invalid-value` for a level the plan does not have. */
export function checkAlert(
	ctx: EditContext,
	alert: string | null,
	at: SourceRange,
): Refused | null {
	const known = alertLevels(ctx.ws, ctx.index);
	const ok = alert === null || (known?.includes(alert) ?? /^[A-Za-z_]\w*$/.test(alert));
	return ok ? null : refused('invalid-value', [at]);
}

/** The details' string, as a part of an entry's body. */
export const cutText = (words: string): string =>
	`-8<-\n\t\t${detailsSource(words).replace(/\n/g, '\n\t\t')}\n\t->8-`;

/** The same details for a line of their own: the helpers indent what they place there. */
const outdent = (s: string): string => s.replace(/\n\t/g, '\n');

/** An entry's body, one line unless it has details; empty for no parts. */
export function bodyText(parts: readonly string[], lines: boolean): string {
	if (parts.length === 0) return '';
	return lines ? ` {\n\t${parts.join('\n\t')}\n}` : ` { ${parts.join(' ')} }`;
}

export const partsOf = (w: Written): string[] => [
	...(w.author === null ? [] : [`author ${w.author}`]),
	...(w.alert === null ? [] : [`alert ${w.alert}`]),
	...(w.details === null ? [] : [`details ${cutText(w.details)}`]),
];

/** The layout helpers indent every line of a text they place, the empty ones too. */
export const trimmed = (op: EditOp): EditOp => ({
	...op,
	insert: op.insert.replace(/^[ \t]+$/gm, ''),
});

/** A part of the body that goes, comes, or gets another value: `next` is its new value token. */
export interface Change {
	readonly keyword: 'author' | 'alert' | 'details';
	readonly next: string | null;
}

const ORDER = ['author', 'alert', 'flags', 'summary', 'details'];

/** The ops for the body's changes (module comment). */
export function bodyOps(
	file: TjpFile,
	at: SourceRange,
	p: EntryParts,
	changes: readonly Change[],
): EditOp[] | Refused {
	if (changes.length === 0) return [];
	const text = fileText(file);
	const eol = lineBreakNear(text, at.from);
	const render = (s: string, pos: number): string =>
		renderStatement(s, lineIndent(text, pos), indentUnit(file), eol);
	const next = new Map(changes.map((c) => [c.keyword as string, c.next]));
	const src = (a: { from: number; to: number }): string => text.slice(a.from, a.to);
	const line = (c: Change): string => `${c.keyword} ${c.next}`;
	const { body } = p;
	const keep = p.attrs.filter((a) => next.get(a.keyword) !== null);
	const added = changes.filter((c) => c.next !== null && !attrOf(p, c.keyword));
	const long = changes.some((c) => c.keyword === 'details' && c.next !== null);
	const gone = p.attrs.filter((a) => next.get(a.keyword) === null);
	const blanks = (pos: number): number => {
		let i = pos;
		while (isBlankChar(text[i - 1])) i--;
		return i;
	};
	if (!body)
		return [
			replaceSpan(
				file,
				{ from: p.headline.to, to: p.headline.to },
				render(bodyText(added.map(line), long), at.from),
			),
		];
	const bare = commentFree(body);
	if (bare && keep.length + added.length === 0)
		return [replaceSpan(file, { from: blanks(body.from), to: body.to }, '')];
	const oneLine = lineStart(text, body.from) === lineStart(text, body.to);
	if (bare && oneLine && (long || gone.length + added.length > 0)) {
		const parts = keep.map((a) => {
			const v = a === attrOf(p, a.keyword) ? next.get(a.keyword) : undefined;
			return { keyword: a.keyword, text: v ? `${a.keyword} ${v}` : src(a.at) };
		});
		for (const c of added) {
			const rank = ORDER.indexOf(c.keyword);
			const i = parts.findIndex((x) => ORDER.indexOf(x.keyword) > rank);
			parts.splice(i < 0 ? parts.length : i, 0, { keyword: c.keyword, text: line(c) });
		}
		const lines = parts.map((x) => x.text);
		return [
			replaceSpan(
				file,
				{ from: blanks(body.from), to: body.to },
				render(bodyText(lines, long), at.from),
			),
		];
	}
	const ops: EditOp[] = [];
	for (const c of added) {
		const rank = ORDER.indexOf(c.keyword);
		const before = keep.filter((a) => ORDER.indexOf(a.keyword) < rank).pop();
		const op = insertStatement(file, at, outdent(line(c)), before ? { after: before.at } : 'start');
		if (isRefused(op)) return op;
		ops.push(...op);
	}
	for (const c of changes) {
		const a = attrOf(p, c.keyword);
		if (!a || c.next === null) continue;
		ops.push(replaceSpan(file, a.token, render(outdent(c.next), a.at.from)));
	}
	return [
		...ops,
		...removeStatements(
			file,
			gone.map((a) => ({ stmt: a.at })),
		),
	];
}

/** Whether no comment is directly in a body. */
function commentFree(body: SyntaxNode): boolean {
	for (let c = body.firstChild; c; c = c.nextSibling) if (/Comment$/.test(c.name)) return false;
	return true;
}
