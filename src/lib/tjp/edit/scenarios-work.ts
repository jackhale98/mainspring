// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The recorded work of a new scenario's parent (scenarios.ts). A booking counts in its own scenario alone,
 * so without a `trackingscenario` the new one would plan work that is done once more: each `booking` of the
 * parent is written again after it, for the new scenario, word for word. Then it starts with the parent's
 * dates. Below the tracking scenario TaskJuggler copies them itself (`takesWork`), and refuses one of the
 * scenario's own.
 *
 * Refused where the text cannot say what is recorded, since the dates would differ without a word:
 * `text-only` for work a macro writes, for its prefix or its days, and for a `trackingscenario` a macro
 * names; `unsupported-form` for a task that takes its work back with `purge booking`.
 */
import type { SyntaxNodeRef } from '@lezer/common';
import { MACRO_TOKENS } from '../grammar/parser';
import type { SymbolIndex } from '../index';
import { checkPurge, takesWork, unreadTracking } from './bookings-checks';
import { topScenario } from './dep-graph';
import { fileText, insertStatement } from './layout';
import { fileOf } from './props';
import { isRefused, refused, type EditContext, type EditOp, type Refused } from './types';
import type { SourceRange } from '../index';

/** The macros whose text has a `booking`, also through a macro they call. */
function bookingMacros(index: SymbolIndex): ReadonlySet<string> {
	const out = new Set<string>();
	for (let before = -1; before !== out.size;) {
		before = out.size;
		for (const [name, defs] of index.macros)
			if (defs.some((d) => d.words.has('booking') || [...out].some((m) => d.words.has(m))))
				out.add(name);
	}
	return out;
}

const CALL = /^\$\{\??\s*([A-Za-z_]\w*)/;
/** A scenario prefix with a comment behind it, which the index does not read as one. */
const APART = /:\s*(?:\/\*[^]*?\*\/\s*|(?:#|\/\/)[^\n]*\n\s*)+$/;

/** Bookings the index has not, or not whole (module comment). */
function unread(ctx: EditContext): SourceRange[] {
	const { ws, index } = ctx;
	const macros = bookingMacros(index);
	const out: SourceRange[] = [];
	for (const path of new Set(ws.includes.visits.map((v) => v.file))) {
		const file = ws.files.get(path);
		if (!file) continue;
		const text = fileText(file);
		if (macros.size === 0 && !text.includes('booking')) continue;
		const at = (n: SyntaxNodeRef): void => void out.push({ file: path, from: n.from, to: n.to });
		file.tree.iterate({
			enter: (n) => {
				if (n.name === 'MacroStatement') return false;
				const said = (): string => text.slice(n.from, n.to);
				if (n.name === 'MacroCallStatement') {
					if (/\bbooking\b/.test(said())) at(n);
				} else if (MACRO_TOKENS.has(n.name)) {
					if (macros.has(CALL.exec(said())?.[1] ?? '')) at(n);
				} else if (n.name === 'Keyword' && said() === 'booking') {
					if (APART.test(text.slice(Math.max(0, n.from - 500), n.from))) at(n);
				}
				return undefined;
			},
		});
	}
	return out;
}

/** The parent's recorded work, written for scenario `id` too. */
export function copiedWork(ctx: EditContext, id: string, parent: string): EditOp[] | Refused {
	const { index } = ctx;
	const top = topScenario(index);
	const hidden = unread(ctx);
	const macro = (at: SourceRange[]): Refused =>
		refused('text-only', at, { textOnly: 'macro-call' });
	if (hidden.length > 0 || index.bookings.length > 0) {
		const tracking = unreadTracking(ctx);
		if (tracking) return macro([tracking]);
	}
	if (takesWork(ctx, parent)) return [];
	if (hidden.length > 0) return macro(hidden);
	const own = index.bookings.filter((b) => (b.scenario ?? top) === parent);
	const odd = own.filter((b) => b.textOnly !== null).map((b) => b.statement);
	if (odd.length > 0) return macro(odd);
	const blocks = [...index.tasks.values(), ...index.resources.values()].flatMap((s) =>
		[s.decl, ...s.supplements].map((d) => d.block),
	);
	const out: EditOp[] = [];
	for (const b of own) {
		const task = b.task === null ? undefined : index.tasks.get(b.task);
		const purge = task && checkPurge(ctx, task);
		if (purge) return purge;
		const file = fileOf(ctx, b.statement);
		if (isRefused(file)) return file;
		const { from, to } = b.statement;
		// The innermost body: a group's holds its tasks' too.
		const block = blocks
			.filter((x) => x.file === b.statement.file && x.from <= from && to <= x.to)
			.sort((x, y) => x.to - x.from - (y.to - y.from))[0];
		if (!block) return refused('unknown-target', [b.statement]);
		const plain = fileText(file)
			.slice(from, to)
			.replace(/^\w+\s*:(?=\s*booking)/, '');
		const ops = insertStatement(file, block, `${id}:${plain.trimStart()}`, { after: b.statement });
		if (isRefused(ops)) return ops;
		out.push(...ops);
	}
	return out;
}
