// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Custom attribute values as text (custom-attr.ts, task-add-custom.ts): `Issue "https://…"
 * { label "#12" }`, `Points 5`.
 *
 * - Strings: `unsafe-text` for `${`, `$(` and line breaks (checkSafeText), and for a text no quoted
 *   string can hold (a trailing backslash). Quotes are escaped.
 * - A reference's URL must not be empty or hold a blank (`invalid-value`), and neither it nor the
 *   label may hold `<-` (`unsafe-text`): TaskJuggler builds the rich text `[url label]` from them for
 *   its reports, where the first breaks the link and the second stops the whole run (checked with
 *   tj3 3.8.4). An empty label is no label. A rich text may not hold `<-` either: a query or a block
 *   there does not load.
 * - Numbers and dates are TaskJuggler text, printed in its canonical form; a date must be on the
 *   timing resolution where it is written (rule_date), but may lie outside the project.
 */
import type { SourceRange } from '../index';
import { parseValue, printString, printValue, type TypedValue } from '../values';
import { checkSafeText } from './refuse';
import { checkAttrValue } from './task-attrs-value';
import { isRefused, refused, type CustomValue, type EditContext, type Refused } from './types';

/** The strings, or the typed value, an intent's value stands for, checked (module comment). */
export type CheckedValue =
	| { readonly kind: 'string'; readonly text: string; readonly label: string | null }
	| { readonly kind: 'typed'; readonly value: TypedValue };

export function checkCustomValue(
	value: CustomValue,
	at: readonly SourceRange[],
): CheckedValue | Refused {
	if (value.type === 'number' || value.type === 'date') {
		const p = parseValue(value.type, value.text);
		return p.ok ? { kind: 'typed', value: p.value } : refused('invalid-value', at);
	}
	const link = value.type === 'reference';
	const text = link ? value.url : value.text;
	const label = (link && value.label) || null;
	for (const s of [text, label ?? '']) {
		const unsafe = checkSafeText(s, at);
		if (unsafe) return unsafe;
		if (value.type !== 'text' && s.includes('<-')) return refused('unsafe-text', at);
	}
	if (link && !/^\S+$/.test(text)) return refused('invalid-value', at);
	return { kind: 'string', text, label };
}

/** The date check of the module comment, for a value written at `pos`. */
export function checkCustomDate(
	ctx: EditContext,
	attr: string,
	v: CheckedValue,
	pos: SourceRange,
	at: readonly SourceRange[],
): Refused | null {
	return v.kind === 'typed' ? checkAttrValue(ctx, attr, v.value, pos, at) : null;
}

export function quoted(s: string, at: readonly SourceRange[]): string | Refused {
	const p = printString(s);
	return p.ok ? p.value : refused('unsafe-text', at);
}

/** The whole statement for a checked value. */
export function customStatement(
	attr: string,
	v: CheckedValue,
	at: readonly SourceRange[],
): string | Refused {
	if (v.kind === 'typed') {
		const p = printValue(v.value);
		return p.ok ? `${attr} ${p.value}` : refused('invalid-value', at);
	}
	const text = quoted(v.text, at);
	if (isRefused(text)) return text;
	if (v.label === null) return `${attr} ${text}`;
	const label = quoted(v.label, at);
	return isRefused(label) ? label : `${attr} ${text} { label ${label} }`;
}
