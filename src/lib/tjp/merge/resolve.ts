// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Applying the user's choices to a merge (types.ts `ResolveFn`). Each conflict's region in the
 * merged text (`at`) is replaced by the chosen text, from the last region of a file to the first,
 * so earlier offsets stay valid:
 * - `text` and `block`: ours, theirs, ours' lines then theirs' (`both`), or the user's text; a side
 *   without the region gives '' (Take mine on `deleted-ours` removes the block);
 * - `attribute`: the statement; a side without it, or '', removes it, and its line when nothing
 *   else is left on it; one theirs added (an empty `at`) goes on its own line, indented like the
 *   statements around it, with the line ending of the line it joins (in a one-line body, on
 *   that line, between spaces);
 * - `file`: the whole text; a chosen side without the file keeps the base text (the kept rule).
 */
import type { MergeConflict, Resolution, Take, Unresolved, Files, WorkspaceMerge } from './types';
import type { WorkspacePath } from '../../workspace/paths';

const indentOf = (line: string): string => /^[ \t]*/.exec(line)?.[0] ?? '';

function lineAt(text: string, pos: number): { from: number; to: number } {
	const from = text.lastIndexOf('\n', pos - 1) + 1;
	const nl = text.indexOf('\n', pos);
	return { from, to: nl < 0 ? text.length : nl };
}

/** The indentation for a statement inserted at `pos` (module comment). */
export function indentFor(text: string, pos: number): string {
	const unit = /\n\t/.test(text) ? '\t' : '  ';
	const here = lineAt(text, pos);
	const before = text.slice(here.from, pos);
	if (before.trim() !== '') {
		return indentOf(before) + (before.trimEnd().endsWith('{') ? unit : '');
	}
	for (let at = here.from; at < text.length;) {
		const l = lineAt(text, at);
		const s = text.slice(l.from, l.to);
		if (s.trim() !== '') {
			if (!s.trim().startsWith('}')) return indentOf(s);
			break;
		}
		at = l.to + 1;
	}
	for (let end = here.from - 1; end > 0;) {
		const l = lineAt(text, end);
		const s = text.slice(l.from, l.to);
		if (s.trim() !== '') return indentOf(s) + (s.trimEnd().endsWith('{') ? unit : '');
		end = l.from - 1;
	}
	return '';
}

/** `text` with `stmt` inserted at `pos` on a line of its own. */
export function insertStatement(text: string, pos: number, stmt: string): string {
	const here = lineAt(text, pos);
	const eol = text[here.to - 1] === '\r' ? '\r\n' : '\n';
	const indent = indentFor(text, pos);
	if (text.slice(here.from, pos).trim() === '') {
		return text.slice(0, here.from) + indent + stmt + eol + text.slice(here.from);
	}
	if (text.slice(pos, here.to).trim() !== '') {
		// Inside a one-line body (`task a "A" { effort 1d }`): on that line, between spaces.
		const before = /\s/.test(text[pos - 1] ?? ' ') ? '' : ' ';
		const after = /\s/.test(text[pos] ?? ' ') ? '' : ' ';
		return `${text.slice(0, pos)}${before}${stmt}${after}${text.slice(pos)}`;
	}
	return text.slice(0, pos) + eol + indent + stmt + text.slice(pos);
}

/** `text` without [from, to), and without its line when only whitespace is left on it. */
export function removeStatement(text: string, from: number, to: number): string {
	const out = text.slice(0, from) + text.slice(to);
	if (to === from) return out;
	const l = lineAt(out, from);
	if (out.slice(l.from, l.to).trim() !== '') return out;
	return out.slice(0, l.from) + out.slice(l.to < out.length ? l.to + 1 : l.to);
}

function joinBoth(ours: string, theirs: string): string {
	if (ours === '' || theirs === '' || ours.endsWith('\n')) return ours + theirs;
	return `${ours}\n${theirs}`;
}

/**
 * `before + chosen + after` for a region that held `held`, with a line break only where the chosen
 * text would otherwise run into what is around it, so a choice is that side's text exactly
 * wherever that text stands on its own (review round 6):
 * - before it: the region was empty at the file's end, after a last line without a line break
 *   (the other side's block went onto that line: `}task z`, `+1mtask a`); or two word characters
 *   would meet;
 * - after it: the region's text ended its line and the chosen text does not (a side's last line,
 *   without a line break, followed by more of the file); or two word characters would meet.
 */
function joined(before: string, held: string, chosen: string, after: string): string {
	if (chosen === '') return before + after;
	const eol = /\r\n/.test(before + chosen + after) ? '\r\n' : '\n';
	const word = (x: string | undefined, y: string | undefined): boolean =>
		!!x && !!y && /[\w$.+-]/.test(x) && /[\w$.+-]/.test(y);
	const lastLine = before !== '' && !before.endsWith('\n') && held === '' && after.trim() === '';
	const head = lastLine || word(before[before.length - 1], chosen[0]) ? eol : '';
	const ended = held.endsWith('\n') && !chosen.endsWith('\n') && after !== '';
	const tail = ended || word(chosen[chosen.length - 1], after[0]) ? eol : '';
	return before + head + chosen + tail + after;
}

function apply(text: string, c: MergeConflict, take: Take): string {
	const { from, to } = c.at;
	const s = c.subject;
	if (s.kind === 'file') {
		if (typeof take === 'object') return take.text;
		return (take === 'theirs' ? c.theirs : c.ours) ?? c.base ?? '';
	}
	const chosen =
		typeof take === 'object'
			? take.text
			: take === 'both'
				? joinBoth(c.ours ?? '', c.theirs ?? '')
				: ((take === 'ours' ? c.ours : c.theirs) ?? '');
	if (s.kind !== 'attribute') {
		return joined(text.slice(0, from), text.slice(from, to), chosen, text.slice(to));
	}
	if (chosen === '') return removeStatement(text, from, to);
	if (from === to) return insertStatement(text, from, chosen);
	return text.slice(0, from) + chosen + text.slice(to);
}

/** types.ts `ResolveFn` (module comment). */
export function resolve(m: WorkspaceMerge, rs: readonly Resolution[]): Files | Unresolved {
	const known = new Map(m.conflicts.map((c) => [c.id, c]));
	const choice = new Map<string, Take>();
	for (const r of rs) if (known.has(r.conflict)) choice.set(r.conflict, r.take);
	const unresolved = m.conflicts
		.filter((c) => {
			const t = choice.get(c.id);
			return (
				t === undefined ||
				(t === 'both' && !c.both) ||
				(t === 'ours' && c.only === 'theirs') ||
				(t === 'theirs' && c.only === 'ours')
			);
		})
		.map((c) => c.id);
	if (unresolved.length > 0) return { unresolved };
	const byFile = new Map<WorkspacePath, MergeConflict[]>();
	for (const c of m.conflicts) {
		const list = byFile.get(c.file);
		if (list) list.push(c);
		else byFile.set(c.file, [c]);
	}
	const out = new Map(m.files);
	for (const [file, list] of byFile) {
		let text = out.get(file) ?? '';
		const order = [...list].sort((x, y) => y.at.from - x.at.from || y.at.to - x.at.to);
		for (const c of order) text = apply(text, c, choice.get(c.id) as Take);
		out.set(file, text);
	}
	return out;
}
