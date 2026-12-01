// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the conflict view shows and what its choices come to (phase-4.md 8.3; T16). Pure, so that it
 * is tested without a page; part of the view's lazy chunk.
 *
 * - **Groups.** Attribute conflicts are grouped by the task or resource they are in ("Build API":
 *   effort, allocate), every other kind stands alone: a block, a run of text outside any block, a
 *   file. The order is the merge's (by file, then place).
 * - **Choices.** Keep mine, Take theirs, Keep both (only where `MergeConflict.both` says it is
 *   meaningful, and only the side `only` names when it names one) and Edit…, which is the person's
 *   own text for the region. A choice is held as a `Pick` with the edited text beside it; it becomes
 *   a `Resolution` here and nowhere else.
 * - **Nothing is built here.** The resolved text of a file is `resolve()`'s (tjp/merge/resolve.ts),
 *   and only the controller applies it. This module hands over `Resolution`s: `ours`, `theirs` and
 *   `both` by name, and for Edit… the person's text as the region's own unit (below), never the
 *   text of a file.
 * - **Edit…** gives the region's text in the unit of the conflict's sides (types.ts `Take`): a
 *   `text` or `block` conflict is whole lines each ending in a line end, an `attribute` is the
 *   statement without indentation or line end, a `file` is the whole file. A text field does not
 *   know that, so `regionText` puts what was typed into that unit, in the region's own line endings
 *   (CRLF where the region has them): otherwise a block typed without its last line end would run
 *   into the line after it.
 * - **No silent loss.** `effectOf` says in words what a pick leaves out, and it is shown under the
 *   choices; the view applies nothing until every conflict has a choice.
 */
import type { TjpDiagnostic } from '../tjp/diagnostics-types';
import type { Files, MergeConflict, Owner, Resolution, Take } from '../tjp/merge/types';
import type { MergeReview, SyncOutcome } from './types';
import { conflictStrings as S, type Place } from '../strings-conflict';

export type Pick = 'ours' | 'theirs' | 'both' | 'edit';

/** The person's choices so far: a pick per conflict id, and the text typed for each Edit…. */
export interface Drafts {
	readonly picks: ReadonlyMap<string, Pick>;
	readonly edits: ReadonlyMap<string, string>;
	/** Ours' text of a conflict when its Edit… was begun, to tell the person if it changed since (N5). */
	readonly seen: ReadonlyMap<string, string | null>;
}

export const EMPTY_DRAFTS: Drafts = { picks: new Map(), edits: new Map(), seen: new Map() };

/**
 * Where an attribute's region sits in the merged file: `inline` when other text shares its line (a
 * one-line body, `{ effort 5d }`), `crlf` when the file's lines end in CRLF. Edit… needs both: a
 * comment typed into a shared line would comment out what follows it, and a statement of several
 * lines keeps the file's line ends (T16 review L4, N3).
 */
export interface Shape {
	readonly inline: boolean;
	readonly crlf: boolean;
}

/** The shape of `c`'s region in the merged `files`. */
export function shapeOf(files: Files, c: MergeConflict): Shape {
	const text = files.get(c.file) ?? '';
	const from = Math.min(c.at.from, text.length);
	const start = text.lastIndexOf('\n', from - 1) + 1;
	const nl = text.indexOf('\n', c.at.to);
	const end = nl < 0 ? text.length : nl;
	const before = text.slice(start, from);
	const after = text.slice(Math.min(c.at.to, end), end);
	return {
		inline: before.trim() !== '' || after.trim() !== '',
		crlf: nl >= 0 ? text[nl - 1] === '\r' : text.includes('\r\n'),
	};
}

/** `line` without a trailing `#` or `//` comment (not one inside a quoted string). */
function withoutComments(text: string): string {
	// The string state runs across lines: a quoted string may span them, and so may TaskJuggler's
	// `-8<-` … `->8-` string (T16 re-check L-b). A comment runs to the end of its line.
	let out = '';
	let quote = '';
	for (let i = 0; i < text.length; i++) {
		const ch = text[i] as string;
		if (quote === '-8<-') {
			if (text.startsWith('->8-', i)) {
				out += '->8-';
				i += 3;
				quote = '';
			} else out += ch;
		} else if (quote) {
			out += ch;
			if (ch === '\\' && i + 1 < text.length) out += text[++i] as string;
			else if (ch === quote) quote = '';
		} else if (text.startsWith('-8<-', i)) {
			out += '-8<-';
			i += 3;
			quote = '-8<-';
		} else if (ch === '"' || ch === "'") {
			out += ch;
			quote = ch;
		} else if (ch === '#' || (ch === '/' && text[i + 1] === '/')) {
			const nl = text.indexOf('\n', i);
			if (nl < 0) break;
			i = nl - 1;
		} else out += ch;
	}
	return out;
}

/** Whether Edit… leaves out a comment of `typed` because the statement shares its line (L4). */
export function commentDropped(typed: string, shape: Shape | undefined): boolean {
	return !!shape?.inline && withoutComments(lf(typed)) !== lf(typed);
}

/** The picks a conflict offers, in the order they are shown. */
export function allowed(c: MergeConflict): readonly Pick[] {
	const out: Pick[] = [];
	if (c.only !== 'theirs') out.push('ours');
	if (c.only !== 'ours') out.push('theirs');
	if (c.both && c.only === null) out.push('both');
	out.push('edit');
	return out;
}

export const isAllowed = (c: MergeConflict, p: Pick): boolean => allowed(c).includes(p);

/** `\r` is not shown or typed in a text field; a region's own line endings are put back (below). */
const lf = (t: string): string => t.replace(/\r\n?/g, '\n');

/** Whether the region is written with CRLF line ends (ours' first, as the editor holds ours). */
function crlf(c: MergeConflict): boolean {
	for (const t of [c.ours, c.theirs, c.base])
		if (t !== null && t.includes('\n')) return t.includes('\r\n');
	return false;
}

/** `ours`, `theirs` or both put one after the other, as `resolve` joins them (resolve.ts). */
function joined(ours: string, theirs: string): string {
	if (ours === '' || theirs === '' || ours.endsWith('\n')) return ours + theirs;
	return `${ours}\n${theirs}`;
}

/** What a text field starts with for `from` (display only; line ends as the field has them). */
export function startOf(c: MergeConflict, from: 'ours' | 'theirs' | 'both'): string {
	const o = lf(c.ours ?? '');
	const t = lf(c.theirs ?? '');
	return from === 'ours' ? o : from === 'theirs' ? t : joined(o, t);
}

/** The side an Edit… starts from: yours, or theirs where yours is not there (deleted) or not allowed. */
export const seedSide = (c: MergeConflict): 'ours' | 'theirs' =>
	c.only === 'theirs' || c.ours === null ? 'theirs' : 'ours';

/**
 * The region's text for what the person typed (module comment: Edit…). Empty stays empty: it
 * removes the region. `shape` is the attribute's place in the file (`shapeOf`).
 */
export function regionText(c: MergeConflict, typed: string, shape?: Shape): string {
	let t = lf(typed);
	const s = c.subject;
	if (s.kind === 'attribute') {
		if (shape?.inline) t = withoutComments(t);
		t = t.trim();
	} else if (s.kind !== 'file' && t !== '' && !t.endsWith('\n')) t += '\n';
	const eol = s.kind === 'attribute' && shape ? shape.crlf : crlf(c);
	return eol ? t.replace(/\n/g, '\r\n') : t;
}

/** The pick a stored choice is, with the text to show for an Edit…. */
function pickOf(t: Take): { pick: Pick; text?: string } {
	return typeof t === 'object' ? { pick: 'edit', text: lf(t.text) } : { pick: t };
}

/** Drafts from choices the controller holds (`ConflictState.choices`), added to `from`. */
export function withStored(from: Drafts, choices: readonly Resolution[]): Drafts {
	if (choices.length === 0) return from;
	const picks = new Map(from.picks);
	const edits = new Map(from.edits);
	for (const r of choices) {
		if (picks.has(r.conflict)) continue;
		const p = pickOf(r.take);
		picks.set(r.conflict, p.pick);
		if (p.text !== undefined) edits.set(r.conflict, p.text);
	}
	return { picks, edits, seen: from.seen };
}

/** `p` chosen for `c`; Edit… starts from `seedSide` when nothing was typed for it yet. */
export function withPick(d: Drafts, c: MergeConflict, p: Pick): Drafts {
	if (!isAllowed(c, p)) return d;
	const picks = new Map(d.picks).set(c.id, p);
	if (p !== 'edit') return { ...d, picks };
	const seen = d.seen.has(c.id) ? d.seen : new Map(d.seen).set(c.id, c.ours);
	if (d.edits.has(c.id)) return { ...d, picks, seen };
	return { picks, seen, edits: new Map(d.edits).set(c.id, startOf(c, seedSide(c))) };
}

/** What the person typed for an Edit… (which is then the pick). */
export function withEdit(d: Drafts, c: MergeConflict, text: string): Drafts {
	return {
		picks: new Map(d.picks).set(c.id, 'edit'),
		edits: new Map(d.edits).set(c.id, text),
		seen: d.seen.has(c.id) ? d.seen : new Map(d.seen).set(c.id, c.ours),
	};
}

/** The text shown in an Edit… field. */
export const editOf = (d: Drafts, c: MergeConflict): string =>
	d.edits.get(c.id) ?? startOf(c, seedSide(c));

/** Your text in the plan is not what it was when this Edit… was begun (N5). */
export const staleEdit = (d: Drafts, c: MergeConflict): boolean =>
	d.picks.get(c.id) === 'edit' && d.seen.has(c.id) && d.seen.get(c.id) !== c.ours;

/** The choice for `c` as the controller takes it, or null when none (or none allowed) is made. */
export function takeOf(d: Drafts, c: MergeConflict, shape?: Shape): Take | null {
	const p = d.picks.get(c.id);
	if (p === undefined || !isAllowed(c, p)) return null;
	return p === 'edit' ? { text: regionText(c, editOf(d, c), shape) } : p;
}

/** The choices to hand to `resolve`: one per conflict of `conflicts` that has an allowed pick. */
export function resolutionsOf(
	conflicts: readonly MergeConflict[],
	d: Drafts,
	shapes?: ReadonlyMap<string, Shape>,
): readonly Resolution[] {
	const out: Resolution[] = [];
	for (const c of conflicts) {
		const take = takeOf(d, c, shapes?.get(c.id));
		if (take !== null) out.push({ conflict: c.id, take });
	}
	return out;
}

/** The conflicts that still need a choice. */
export const remainingOf = (conflicts: readonly MergeConflict[], d: Drafts): MergeConflict[] =>
	conflicts.filter((c) => takeOf(d, c) === null);

/** What a pick does, in words: what is kept and what is left out (module comment, "No silent loss"). */
export function effectOf(c: MergeConflict, p: Pick | null, place: Place): string {
	const side = S.side.theirs[place];
	switch (p) {
		case null:
			return S.effect.unchosen;
		case 'ours':
			return S.effect.ours(c.ours !== null && c.ours !== '', side);
		case 'theirs':
			return S.effect.theirs(c.theirs !== null && c.theirs !== '', side);
		case 'both':
			return S.effect.both(side);
		case 'edit':
			return S.effect.edit;
	}
}

/** The lines of a side's text, for display: no `\r`, no empty last line after the final line end. */
export function linesOf(text: string | null): readonly string[] {
	if (text === null) return [];
	const lines = lf(text).split('\n');
	if (lines.at(-1) === '') lines.pop();
	return lines;
}

/** One conflict as a group shows it. */
export interface ConflictItem {
	readonly conflict: MergeConflict;
	/** The row's name: the statement's keyword for an attribute, the group's for the others. */
	readonly label: string;
	readonly picks: readonly Pick[];
}

/** One group of the view: a task or resource with its attributes, or one block, text or file. */
export interface ConflictGroup {
	readonly key: string;
	readonly kind: 'attributes' | 'block' | 'text' | 'file';
	/** "Task", "Resource", "Project", "Plan text"; null for a file. */
	readonly kindLabel: string | null;
	/** The name: "Build API"; a file's path for a file. */
	readonly title: string;
	/** The block's id as the plan writes it ("phase1.build"), when it differs from the title. */
	readonly id: string | null;
	readonly file: string;
	/** A sentence that says what happened to a block, text or file; null for attributes. */
	readonly note: string | null;
	readonly items: readonly ConflictItem[];
}

/** A block's name; the top level (`other`) and a block without a readable name are named by the file. */
const ownerTitle = (o: Owner, file: string): string =>
	o.kind === 'other' ? file : (o.name ?? o.id ?? file);
const idOf = (o: Owner): string | null => (o.id !== null && o.id !== o.name ? o.id : null);

/** The groups of a merge's conflicts (module comment). */
export function groupsOf(conflicts: readonly MergeConflict[]): ConflictGroup[] {
	const groups: ConflictGroup[] = [];
	const byOwner = new Map<string, { group: ConflictGroup; items: ConflictItem[] }>();
	const item = (c: MergeConflict, label: string): ConflictItem => ({
		conflict: c,
		label,
		picks: allowed(c),
	});
	for (const c of conflicts) {
		const s = c.subject;
		if (s.kind === 'attribute') {
			const o = s.owner;
			const key = `${o.kind}:${o.id ?? o.name ?? `${c.file}#${c.id}`}`;
			let g = byOwner.get(key);
			if (!g) {
				const items: ConflictItem[] = [];
				const group: ConflictGroup = {
					key,
					kind: 'attributes',
					kindLabel: S.owner[o.kind],
					title: ownerTitle(o, c.file),
					id: idOf(o),
					file: c.file,
					note: null,
					items,
				};
				g = { group, items };
				byOwner.set(key, g);
				groups.push(group);
			}
			g.items.push(item(c, s.attr));
		} else if (s.kind === 'block') {
			groups.push({
				key: c.id,
				kind: 'block',
				kindLabel: S.owner[s.owner.kind],
				title: ownerTitle(s.owner, c.file),
				id: idOf(s.owner),
				file: c.file,
				note:
					s.change === 'added-twice' && c.both ? S.block['added-twice-both'] : S.block[s.change],
				items: [item(c, ownerTitle(s.owner, c.file))],
			});
		} else if (s.kind === 'file') {
			groups.push({
				key: c.id,
				kind: 'file',
				kindLabel: null,
				title: c.file,
				id: null,
				file: c.file,
				note: S.file[s.change],
				items: [item(c, c.file)],
			});
		} else {
			groups.push({
				key: c.id,
				kind: 'text',
				kindLabel: S.owner.other,
				title: c.file,
				id: null,
				file: c.file,
				note: S.text,
				items: [item(c, c.file)],
			});
		}
	}
	// A group's items were pushed after the group was made: freeze what the view reads.
	return groups.map((g) => ({ ...g, items: [...g.items] }));
}

/** The short commit id of a GitHub revision, as the header names it. */
export const shortRevision = (revision: string): string => revision.slice(0, 7);

/**
 * "2 conflicts with GitHub: commit 3f2a91b by its author, 10 min. ago", or for a folder "2
 * conflicts with the folder: changed on disk, 10 min. ago" (8.3). `ago` is the display of `at`.
 */
export function headerOf(
	place: Place,
	n: number,
	theirs: { readonly revision: string; readonly author: string | null },
	ago: string | null,
): string {
	return place === 'github'
		? S.header.github(n, shortRevision(theirs.revision), theirs.author, ago)
		: S.header.folder(n, ago);
}

/** What the view does with what `resolve` answered (module comment of the flow). */
export type Next =
	| { readonly kind: 'done'; readonly done: Done }
	| { readonly kind: 'again'; readonly conflicts: number }
	| { readonly kind: 'note'; readonly note: 'failed' | 'offline' }
	| { readonly kind: 'close' };

/** A merge applied: its text schedules (`ok`), or it does not (`blocked`), or it needs a look. */
export type Done =
	| {
			readonly kind: 'ok';
			readonly commit: boolean;
			/** A folder's merge that does not schedule (18.9: Save stays): the engine's errors (T16 review M1). */
			readonly errors?: readonly TjpDiagnostic[];
	  }
	| { readonly kind: 'blocked'; readonly errors: readonly TjpDiagnostic[] }
	| { readonly kind: 'review'; readonly review: MergeReview };

/** The step after Apply (8.3 "Apply and check"). */
export function nextOf(o: SyncOutcome): Next {
	switch (o.kind) {
		case 'merged':
			return {
				kind: 'done',
				done: { kind: 'ok', commit: o.commit, ...(o.errors ? { errors: o.errors } : {}) },
			};
		case 'blocked':
			return { kind: 'done', done: { kind: 'blocked', errors: o.errors } };
		case 'review':
			return { kind: 'done', done: { kind: 'review', review: o.review } };
		case 'conflict':
			return { kind: 'again', conflicts: o.conflicts };
		case 'cancelled':
			return { kind: 'close' };
		case 'failed':
			return { kind: 'note', note: o.error.kind === 'offline' ? 'offline' : 'failed' };
		default:
			return { kind: 'note', note: 'failed' };
	}
}

/** What the result says, for the view and for a view that was closed while it applied (L3). */
export function doneSentence(done: Done, place: Place): string {
	const D = S.done;
	if (done.kind === 'blocked') return D.blocked(done.errors.length);
	if (done.kind === 'review') return D.review(done.review.messages.length);
	if (!done.commit) return D.ok.nothing[place];
	if (done.errors)
		return done.errors.length > 0 ? D.ok.errors(done.errors.length) : D.ok.errorsUnknown;
	return D.ok[place];
}
