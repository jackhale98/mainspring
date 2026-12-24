// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The words of a status note as text of the plan, and back (ADR-0029; status-notes.ts).
 *
 * TaskJuggler reads the headline of a `journalentry` as it is written and puts it between `<nowiki>` and
 * `</nowiki>` in its reports (Journal.rb `to_rText`), so nothing in it is markup. The details are rich
 * text, so the app writes that pair around them itself; there each line break starts a paragraph.
 *
 * Some words mean something inside the pair as well: `${name}` and `$(NAME)` are replaced before
 * anything else is read, `</nowiki>` ends the pair, a line that starts with `->8-` ends the
 * details, a backslash at the end of the headline hides the closing quote, and a block comment earlier on the
 * line runs to the last end mark on it. TaskJuggler has no escape for any of them. So `SPLIT`, an end and a new start of
 * the pair, goes in the middle of each: it shows as nothing. `plainWords` takes it out again; that is exact, because
 * no `</nowiki>` is written that is not from a `SPLIT` or the end of the details.
 *
 * Changed on purpose: control characters go, half a character becomes U+FFFD, a line of only blanks is
 * empty, blanks around the whole text go (TaskJuggler refuses a rich text that starts with one), and a
 * headline is one line.
 */

/** Ends the pair and starts it again: shows as nothing. */
export const SPLIT = '</nowiki><nowiki>';

const clean = (s: string): string =>
	s
		.replace(/\r\n?/g, '\n')
		// eslint-disable-next-line no-control-regex
		.replace(/[\0-\x08\x0b-\x1f\x7f-\x9f\ufeff\ufffe\uffff]/g, '')
		.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd')
		.replace(/^[ \t]+$/gm, '')
		.replace(/^[ \t\n]+|[ \t\n]+$/g, '');

const split = (s: string): string =>
	s.replace(/<(?=\/nowiki>)|\$(?=[{(])|\*(?=\/)/g, (c) => c + SPLIT);

/** The headline as one line of plain words; empty when there are none. */
export const headlineWords = (s: string): string =>
	clean(s).replace(/[ \t]*[\n\u2028\u2029]+[ \t\n\u2028\u2029]*/g, ' ');

/** The value of the headline's string for these words (`headlineWords`). */
export const headlineSource = (words: string): string =>
	split(words) + (words.endsWith('\\') ? SPLIT : '');

/** What somebody typed in one field: the first line is the headline, the rest the details. */
export function noteParts(typed: string): { headline: string; details: string | null } {
	const [first = '', ...rest] = clean(typed).split('\n');
	return { headline: headlineWords(first), details: detailsWords(rest.join('\n')) };
}

/** The details as plain words, or null when there are none. */
export const detailsWords = (s: string | null): string | null => clean(s ?? '') || null;

/**
 * The value of the details for these words (`detailsWords`), without its last line break. A tab at the
 * start of a line is split off too: the layout helpers read one there as an indent (lines.ts).
 */
export const detailsSource = (words: string): string =>
	`<nowiki>${split(words).replace(/^(?=\t|[ \t]*->8-)/gm, SPLIT)}</nowiki>`;

/** The headline's words, from its string's value or from the engine's result. */
export const plainWords = (source: string): string => source.split(SPLIT).join('');

/** What TaskJuggler's rich text would read as markup (RichText/Scanner.rb). */
const MARKUP = /\[|<[-[a-z/]|''|==|----|^[ \t*#]/m;

/**
 * The details' words, from their string's value or from the engine's result. `markup`: they were written
 * by hand with TaskJuggler's markup, and `text` is the source as it is.
 */
export function plainDetails(source: string): { text: string; markup: boolean } {
	const s = source.trimEnd();
	const words = /^<nowiki>([^]*)<\/nowiki>$/.exec(plainWords(s))?.[1];
	// Once the splits are out, a pair that ends inside is one written by hand, or the typed words.
	const pairs = s.split('</nowiki>').length - s.split(SPLIT).length;
	if (words !== undefined && pairs === 1) return { text: words, markup: false };
	return { text: s, markup: MARKUP.test(s) };
}
