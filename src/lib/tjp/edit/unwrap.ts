// SPDX-License-Identifier: GPL-2.0-or-later
import type { SyntaxNode } from '@lezer/common';
import type { TjpFile } from '../document';
import { bodyOf, type SourceRange } from '../tree';
import { fileText, isBlankChar, lineEnd, replaceSpan, statementNode } from './layout';
import type { EditOp, Span } from './types';

/**
 * Takes the braces of a declaration away with the statements `gone`, which undoes the edit that wrote both.
 * Null when anything else is in them, a comment too. A comment behind the opening brace stays.
 */
export function unwrap(file: TjpFile, block: SourceRange, gone: readonly Span[]): EditOp[] | null {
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
	const first = c;
	for (; c && c.name !== 'CloseBrace'; c = c.nextSibling) {
		const { from, to } = c;
		if (!gone.some((g) => g.from === from && g.to === to)) return null;
	}
	if (!first || first.name === 'CloseBrace' || c?.to !== body.to) return null;
	let from = open.from;
	while (isBlankChar(text[from - 1])) from--;
	if (last === open) return [replaceSpan(file, { from, to: body.to }, '')];
	return [
		replaceSpan(file, { from, to: open.to }, ''),
		replaceSpan(file, { from: Math.min(line, first.from), to: body.to }, ''),
	];
}
