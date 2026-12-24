// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `addStatusNote`, `setStatusNote` and `removeStatusNote` (ADR-0029): a status note is a `journalentry`
 * in the task's own body.
 *
 * **What is written.** One line for a short note, more only when it has details:
 * `journalentry 2026-12-24-14:00 "Waiting for parts" { author bob alert red }`. The words are made safe
 * in status-text.ts. TaskJuggler sets no length for the headline; empty words are `invalid-value`.
 *
 * **Where.** In the task's declaration, by date among the notes that are there; without one, after the
 * task's own statements and above its subtasks. Where a macro call would be next to it, the nearest place
 * above that is free of one.
 *
 * **Author.** TaskJuggler looks the person up while it reads the entry. One declared later, or whose id
 * cannot be written in this file (`resourceprefix`), is not written; the headline starts with the name.
 *
 * **Dates** outside the project or off its resolution are `invalid-value`, as is a level the plan does
 * not have. `status-read.ts` `noteDate` gives one that passes.
 *
 * `setStatusNote` changes the parts that differ and keeps the rest: flags, summary, comments, spelling. A
 * date moves nothing. A one-line body that gains or loses a part is written again as a whole. Details with
 * TaskJuggler's own markup can stay or go, but not change (`unsupported-form`): new words would lose it.
 *
 * `removeStatusNote` takes the entry's line, and the task's braces too when nothing else is in them, which
 * undoes what `addStatusNote` wrote. A comment above or beside the entry stays, and then the braces do.
 *
 * Both take the entry's range: `target-changed` when it was read in another version than the index's
 * (ADR-0018). A macro in the entry is `text-only`, another form of it `unsupported-form`.
 */
import type { SyntaxNode } from '@lezer/common';
import type { TjpFile } from '../document';
import type { TaskSymbol } from '../index';
import { bodyOf, statementsIn } from '../tree';
import { addHandlers, type IntentHandler } from './apply';
import { replaceString } from './custom-attr';
import { quoted } from './custom-text';
import {
	fileText,
	insertStatement,
	isBlankChar,
	lineEnd,
	removeStatement,
	replaceSpan,
	statementNode,
	type Placement,
} from './layout';
import { readable, reading } from './opaque-body';
import { fileOf, pointOf } from './props';
import { checkOp } from './refuse';
import { MACRO_NODES, nextSignificant } from './refuse-macro';
import { attrOf, authorId, entrySites, instantOf, readEntry } from './status-read';
import {
	detailsWords,
	headlineSource,
	headlineWords,
	plainDetails,
	plainWords,
} from './status-text';
import {
	authorAt,
	bodyOps,
	bodyText,
	checkAlert,
	checkDate,
	cutText,
	partsOf,
	trimmed,
	type Change,
} from './status-write';
import { taskOf } from './task-attrs-checks';
import {
	isRefused,
	noop,
	refused,
	type EditContext,
	type EditOp,
	type IntentOf,
	type IntentPlan,
	type Refused,
	type SourceRange,
} from './types';
import { lateEditNames } from '../../strings-edit-names';

/** Where a note of `epoch` may go, best first (module comment). */
function places(
	ctx: EditContext,
	file: TjpFile,
	node: SyntaxNode | null,
	epoch: number | null,
): Placement[] {
	const text = fileText(file);
	const body = node && bodyOf(node);
	const all = body ? statementsIn(body) : [];
	const child = all.findIndex((s) => s.name === 'TaskStatement');
	const own = child < 0 ? all : all.slice(0, child);
	const notes = all.filter((s) => /^journalentry\b/.test(text.slice(s.from, s.from + 13)));
	const earlier = notes.filter((s) => {
		const p = readEntry(s, text);
		const at = p && instantOf(ctx.index, file.path, p.date, text);
		return at === null || epoch === null || at <= epoch;
	});
	const span = (s: SyntaxNode) => ({ from: s.from, to: s.to });
	const first = earlier.pop();
	const out: Placement[] = [];
	if (first) out.push({ after: span(first) });
	else if (notes[0]) out.push({ before: span(notes[0]) });
	out.push(...[...own].reverse().map((s) => ({ after: span(s) })), 'start');
	return out;
}

export function planAddStatusNote(ctx: EditContext, intent: IntentOf<'addStatusNote'>): IntentPlan {
	const { note } = intent;
	const task = taskOf(ctx, intent.task);
	if (isRefused(task)) return task;
	const { block, header } = task.decl;
	const file = fileOf(ctx, block);
	if (isRefused(file)) return file;
	const date = checkDate(ctx, note.date, block);
	if (isRefused(date)) return refused('invalid-value', [header]);
	const alert = checkAlert(ctx, note.alert, header);
	if (alert) return alert;

	const node = statementNode(file, block);
	let first: Refused | null = null;
	for (const place of places(ctx, file, node, date.epoch)) {
		const probe = insertStatement(file, block, '', place);
		if (isRefused(probe)) return probe;
		const point = pointOf(probe) ?? block;
		const who = authorAt(ctx, note, point);
		if (isRefused(who)) return { ...who, at: [header] };
		const head = quoted(headlineSource(who.words), [header]);
		if (isRefused(head)) return head;
		const details = detailsWords(note.details);
		const parts = partsOf({ ...date, ...who, alert: note.alert, details });
		const next = nextSignificant(file, point.from);
		const call =
			node &&
			bodyOf(node) &&
			next &&
			(MACRO_NODES.has(next.name) || next.parent?.name === 'MacroCallStatement');
		const from = `journalentry ${date.date} `.length;
		// Without braces the grammar would read a call that follows as a part of the entry.
		const body = bodyText(parts, details !== null) || (call ? ' { }' : '');
		const ops = insertStatement(file, block, `journalentry ${date.date} ${head}${body}`, place, {
			select: { from, to: from + head.length },
		});
		if (isRefused(ops)) return ops;
		const bad = ops.map((op) => checkOp(ctx, op)).find((r) => r !== null);
		if (!bad) return ops.map(trimmed);
		first ??= bad;
	}
	return first ?? refused('unsupported-form', [header]);
}

const same = (a: SourceRange, b: SourceRange): boolean =>
	a.file === b.file && a.from === b.from && a.to === b.to;

/** The entry an intent names, with nothing in it hidden by a macro. */
function entryOf(
	ctx: EditContext,
	intent: IntentOf<'setStatusNote' | 'removeStatusNote'>,
): { task: TaskSymbol; file: TjpFile; node: SyntaxNode } | Refused {
	const { at, basedOn } = intent;
	if (basedOn !== ctx.index.version) return refused('target-changed', [at]);
	const task = taskOf(ctx, intent.task);
	if (isRefused(task)) return task;
	// The version is the index's, so the range was carried here from an older one (edits-rebase.ts).
	if (!entrySites(task).some((s) => same(s, at))) return refused('target-changed', [at]);
	const node = readable(ctx, at);
	if (isRefused(node)) return node;
	const file = fileOf(ctx, at);
	return isRefused(file) ? file : { task, file, node };
}

export function planSetStatusNote(ctx: EditContext, intent: IntentOf<'setStatusNote'>): IntentPlan {
	const { at, note } = intent;
	const entry = entryOf(ctx, intent);
	if (isRefused(entry)) return entry;
	const { file, node } = entry;
	const text = fileText(file);
	const p = readEntry(node, text);
	if (!p) return refused('unsupported-form', [at]);
	const ops: Array<EditOp | null> = [];

	const date = checkDate(ctx, note.date, at);
	if (isRefused(date)) return date;
	const old = text.slice(p.date.from, p.date.to);
	const was = instantOf(ctx.index, file.path, p.date, text);
	if (old !== date.date && (was === null || was !== date.epoch))
		ops.push(replaceSpan(file, p.date, date.date));

	const author = attrOf(p, 'author');
	const kept = author !== null && authorId(ctx.index, file.path, author.value) === note.author;
	const who = authorAt(ctx, kept ? { ...note, author: null } : note, at);
	if (isRefused(who)) return who;
	if (headlineWords(plainWords(p.words)) !== who.words) {
		const op = replaceString(file, p.headline, headlineSource(who.words));
		if (isRefused(op)) return op;
		ops.push(op);
	}

	const changes: Change[] = [];
	if (!kept && (author?.value ?? null) !== who.author)
		changes.push({ keyword: 'author', next: who.author });
	if ((attrOf(p, 'alert')?.value ?? null) !== note.alert) {
		const bad = checkAlert(ctx, note.alert, at);
		if (bad) return bad;
		changes.push({ keyword: 'alert', next: note.alert });
	}
	const written = attrOf(p, 'details');
	const has = written?.value.trim() ? plainDetails(written.value) : null;
	const details = detailsWords(note.details);
	if (note.details !== (has?.text ?? null) && details !== detailsWords(has?.text ?? null)) {
		if (has?.markup && details !== null)
			return refused('unsupported-form', [{ file: file.path, ...(written?.at ?? at) }]);
		changes.push({
			keyword: 'details',
			next: details === null ? null : cutText(details),
		});
	}
	const inBody = bodyOps(file, at, p, changes);
	if (isRefused(inBody)) return inBody;
	const done = [...ops, ...inBody].filter((op) => op !== null);
	return done.length > 0 ? reading(done.map(trimmed), [at]) : noop('already-set');
}

/** Takes the braces away with the only entry in them, or null when something else is in them. */
function unwrap(file: TjpFile, block: SourceRange, entry: SyntaxNode): EditOp[] | null {
	const text = fileText(file);
	const node = statementNode(file, block);
	const body = node && bodyOf(node);
	const open = body?.firstChild;
	if (!body || !open || body.lastChild?.name !== 'CloseBrace') return null;
	// A comment behind the opening brace was behind the header before the braces were written.
	let last: SyntaxNode = open;
	let c = open.nextSibling;
	const line = lineEnd(text, open.to);
	for (; c && /Comment$/.test(c.name) && c.to <= line; c = c.nextSibling) last = c;
	if (c?.from !== entry.from || c.to !== entry.to) return null;
	if (c.nextSibling?.name !== 'CloseBrace') return null;
	let from = open.from;
	while (isBlankChar(text[from - 1])) from--;
	if (last === open) return [replaceSpan(file, { from, to: body.to }, '')];
	return [
		replaceSpan(file, { from, to: open.to }, ''),
		replaceSpan(file, { from: Math.min(line, entry.from), to: body.to }, ''),
	];
}

export function planRemoveStatusNote(
	ctx: EditContext,
	intent: IntentOf<'removeStatusNote'>,
): IntentPlan {
	const { at } = intent;
	const entry = entryOf(ctx, intent);
	if (isRefused(entry)) return entry;
	const { task, file, node } = entry;
	const { block } = task.decl;
	const inDecl = block.file === at.file && block.from <= at.from && at.to <= block.to;
	const whole = inDecl ? unwrap(file, block, node) : null;
	const ops = whole && reading(whole, [at]);
	// A macro call behind the task could join its header.
	if (ops && !ops.some((op) => checkOp(ctx, op))) return ops;
	return reading([removeStatement(file, at)], [at]);
}

export const STATUS_NOTE_HANDLERS: {
	readonly addStatusNote: IntentHandler<'addStatusNote'>;
	readonly setStatusNote: IntentHandler<'setStatusNote'>;
	readonly removeStatusNote: IntentHandler<'removeStatusNote'>;
} = {
	addStatusNote: { plan: planAddStatusNote },
	setStatusNote: { plan: planSetStatusNote },
	removeStatusNote: { plan: planRemoveStatusNote },
};

// Not in apply.ts's list: the views that show status notes load this module (addHandlers).
addHandlers(STATUS_NOTE_HANDLERS, lateEditNames);
