// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a custom attribute's statement says (`Issue "https://…" { label "#12" }`), read from its
 * `ExtensionStatement`, which the grammar leaves opaque. The type is not in the statement but in the
 * `extend` that declares the attribute, so reading has two steps: `readCustom` gives the parts of
 * one statement (scan-items.ts, and the edit API for their ranges), and `customValue` makes a value
 * of them once the type is known (link-finish.ts).
 *
 * The forms follow rule_extendAttributes (TjpSyntaxRules.rb:1250): a string, a number or a date, and
 * for a reference an optional body of `label` lines, of which TaskJuggler shows the first
 * (ReferenceAttribute#label, Attributes.rb:477).
 */
import type { SyntaxNode } from '@lezer/common';
import type { Span } from '../text-only';
import { statementHead } from '../tree';
import { stringValue } from './scan';
import type { CustomValue } from './types';

export interface CustomParts {
	/** The value token. */
	readonly token: Span;
	readonly kind: 'string' | 'number' | 'date';
	/** The string's value, or the number or date as written. */
	readonly text: string;
	/** The `{ … }`, if any. */
	readonly body: Span | null;
	/** The first `label`: its string token and value. */
	readonly label: { readonly at: Span; readonly text: string } | null;
}

const KIND: Readonly<Record<string, CustomParts['kind']>> = {
	String: 'string',
	Integer: 'number',
	Float: 'number',
	Date: 'date',
	DateExpr: 'date',
};

const COMMENTS: ReadonlySet<string> = new Set(['LineComment', 'BlockComment']);
const spanOf = (n: SyntaxNode): Span => ({ from: n.from, to: n.to });

/** The tokens below `node`, without comments. */
function leaves(node: SyntaxNode, out: SyntaxNode[] = []): SyntaxNode[] {
	for (let c = node.firstChild; c; c = c.nextSibling) {
		if (COMMENTS.has(c.name)) continue;
		if (c.firstChild) leaves(c, out);
		else out.push(c);
	}
	return out;
}

/** The parts of a custom attribute's statement, or null when it is not plain text of a known form. */
export function readCustom(stmt: SyntaxNode, text: string): CustomParts | null {
	const args: SyntaxNode[] = [];
	for (let c = statementHead(stmt)?.nextSibling ?? null; c; c = c.nextSibling) {
		if (!COMMENTS.has(c.name)) args.push(c);
	}
	const [token, body] = args;
	const kind = token && KIND[token.name];
	if (!token || !kind || args.length > 2 || (body && body.name !== 'Body')) return null;
	const raw = text.slice(token.from, token.to);
	const value = kind === 'string' ? stringValue(raw) : raw;
	if (value === null) return null;
	// `%{${start} + 1w}`: a date worked out from a macro.
	if (token.firstChild && raw.includes('$')) return null;
	let label: CustomParts['label'] = null;
	if (body) {
		const inner = leaves(body);
		if (inner.shift()?.name !== 'OpenBrace' || inner.pop()?.name !== 'CloseBrace') return null;
		for (let i = 0; i < inner.length; i += 2) {
			const word = inner[i] as SyntaxNode;
			const str = inner[i + 1];
			if (text.slice(word.from, word.to) !== 'label' || str?.name !== 'String') return null;
			const said = stringValue(text.slice(str.from, str.to));
			if (said === null) return null;
			label ??= { at: spanOf(str), text: said };
		}
	}
	return { token: spanOf(token), kind, text: value, body: body ? spanOf(body) : null, label };
}

/** The parts as a value of the declared type, or null when they do not fit it. */
export function customValue(parts: CustomParts, type: string): CustomValue | null {
	const { kind, text, body, label } = parts;
	if (type === 'reference') {
		if (kind !== 'string') return null;
		return { type, url: text, ...(label ? { label: label.text } : {}) };
	}
	if (body) return null;
	if (type === 'text' || type === 'richtext') return kind === 'string' ? { type, text } : null;
	return (type === 'number' || type === 'date') && kind === type ? { type, text } : null;
}
