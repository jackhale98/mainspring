// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Text of the file as text of the plan. TaskJuggler expands `${…}` and `$(…)` in every string and reads
 * markup in a note, and nothing in it lets one write them as they are: a space after the `$` keeps the
 * first from being read, and `<nowiki>` the second.
 */
import { printString } from '../../tjp/values/string-literal';

/** Without control characters, halves of characters and what TaskJuggler would expand. */
const harmless = (s: string): string =>
	s
		.replace(/\r\n?/g, '\n')
		// eslint-disable-next-line no-control-regex
		.replace(/[\0-\x08\x0b-\x1f\x7f-\x9f\ufeff\ufffe\uffff]/g, '')
		.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd')
		.replace(/\$(?=[{(])/g, '$ ');

/** A name: one line, as new-plan.ts `cleanPlanName` makes it. */
export const clean = (s: string): string => harmless(s).replace(/\s+/g, ' ').trim();

/** A name as a value that prints: a backslash at the end would hide the closing quote, so a space follows. */
export const printable = (s: string): string => harmless(s.endsWith('\\') ? `${s} ` : s);

export function quoted(s: string): string {
	const r = printString(printable(s));
	if (!r.ok) throw new Error(`import: ${r.error.code}`);
	return r.value;
}

/** What TaskJuggler's rich text would read as markup (RichText/Scanner.rb). */
const MARKUP = /\[|<[-[]|<\/?(?:nowiki|html|fcol)|''|==|^[ \t]*(?:[*#]{1,4}[ \t]|----)|\n[ \t]+\S/m;

/** A note; null when there is nothing in it. */
export function noteText(s: string): string | null {
	const text = harmless(s).trim();
	if (text === '') return null;
	if (!MARKUP.test(text)) return quoted(text);
	return quoted(`<nowiki>${text.replace(/<(?=\/nowiki>)/g, '< ')}</nowiki>`);
}
