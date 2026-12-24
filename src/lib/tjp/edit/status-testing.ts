// SPDX-License-Identifier: GPL-2.0-or-later
// Shared by the status-note tests: words that mean something to TaskJuggler, and random notes.
import fc from 'fast-check';
import type { StatusNote } from './types';

/** Words that would be read as something else, or break the file, when written as they are. */
export const ODD: readonly string[] = [
	'say "hi" and \'bye\'',
	'a [[link]] and [http://x y]',
	"''it'' '''bold''' ''''code''''",
	'== title ==',
	'* one',
	'# one',
	'----',
	'<nowiki>',
	'</nowiki>',
	'x</nowiki',
	'a </nowiki><nowiki> b',
	'<nowiki></nowiki>',
	'${name}',
	'$${?name "x"}',
	'${}',
	'$(HOME) and $( HOME )',
	'$',
	'->8-',
	'  ->8- cut',
	'-8<-',
	'<-query a="b"->',
	'<[block]>',
	'<html>&amp;<b>',
	'ends in \\',
	'\\"',
	'\\\\',
	"\\'",
	'/* a */ b */',
	'// no comment # none',
	'{ } , ; ( )',
	'emoji \u{1f600} and \u00e4\u00f6 \u6f22\u5b57',
	'non\u00a0breaking \u3000',
	'"',
	"'",
	'<',
	'alert red } journalentry',
];

export const note = (
	date: string,
	headline: string,
	more: Partial<StatusNote> = {},
): StatusNote => ({ date, headline, alert: null, author: null, details: null, ...more });

const PIECES = ['$', '{', '(', '<', '/nowiki>', 'nowiki>', '\\', '"', '*', '/', 'a', ' '];

/** Words as somebody may type them. */
export const typed: fc.Arbitrary<string> = fc.oneof(
	fc.constantFrom(...ODD),
	fc.string({ maxLength: 20 }),
	fc.string({ unit: 'grapheme', maxLength: 12 }),
	fc.array(fc.constantFrom(...PIECES), { maxLength: 10 }).map((x) => x.join('')),
);

/** Several lines, some of them empty or with blanks before them. */
export const typedLines: fc.Arbitrary<string> = fc
	.tuple(
		fc.array(fc.tuple(fc.constantFrom('', '', ' ', '\t', '    '), typed), { maxLength: 5 }),
		fc.constantFrom('\n', '\r\n'),
	)
	.map(([lines, eol]) => lines.map(([a, b]) => a + b).join(eol));
