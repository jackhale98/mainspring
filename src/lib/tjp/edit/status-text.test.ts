// SPDX-License-Identifier: GPL-2.0-or-later
// The words of a status note as text and back (status-text.ts). What TaskJuggler shows for the source
// was compared with native tj3 for these words and 300 random ones, in LF and CRLF files.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ODD, typed, typedLines } from './status-testing';
import {
	detailsSource,
	detailsWords,
	headlineSource,
	headlineWords,
	plainDetails,
	plainWords,
	SPLIT,
	noteParts,
} from './status-text';

/** The scanner's macro calls and environment references (ProjectFileScanner.rb). */
const EXPANDED = /\$\{|\$\(/;

describe('the headline', () => {
	it('is one line without control characters', () => {
		expect(headlineWords('  one \r\n two\n\n\tthree\u2028four ')).toBe('one two three four');
		expect(headlineWords('a\u0000b\u0007c\ufeff')).toBe('abc');
		expect(headlineWords('half \ud83d')).toBe('half \ufffd');
		expect(headlineWords(' \n\t')).toBe('');
	});

	it('is written as it is unless something in it has a meaning', () => {
		for (const s of ['Waiting for parts', '[[x]] == y', "''it''", '<nowiki> $5 a*b'])
			expect(headlineSource(s)).toBe(s);
		expect(headlineSource('${x}')).toBe(`$${SPLIT}{x}`);
		expect(headlineSource('a\\')).toBe(`a\\${SPLIT}`);
		expect(headlineSource('*/')).toBe(`*${SPLIT}/`);
	});

	it('comes back as it was typed', () => {
		const check = (s: string): void => {
			const words = headlineWords(s);
			const source = headlineSource(words);
			expect(plainWords(source)).toBe(words);
			expect(source).not.toMatch(EXPANDED);
			expect(source.endsWith('\\')).toBe(false);
		};
		ODD.forEach(check);
		fc.assert(fc.property(typed, check), { numRuns: 500 });
	});
});

describe('the details', () => {
	it('are none when there is nothing in them', () => {
		expect(detailsWords(null)).toBeNull();
		expect(detailsWords(' \n\t\r\n')).toBeNull();
		expect(detailsWords('  a  \n   \nb  \n')).toBe('a  \n\nb');
	});

	it('come back as they were typed', () => {
		const check = (s: string): void => {
			const words = detailsWords(s);
			if (words === null) return;
			const source = detailsSource(words);
			expect(plainDetails(`${source}\n`)).toEqual({ text: words, markup: false });
			expect(source).not.toMatch(EXPANDED);
			expect(source).not.toMatch(/^\s*->8-/m);
		};
		ODD.forEach(check);
		fc.assert(fc.property(typedLines, check), { numRuns: 500 });
	});

	it('written by hand are given as they are, and say when they hold markup', () => {
		expect(plainDetails('Two words.\n')).toEqual({ text: 'Two words.', markup: false });
		for (const s of [
			"''it''",
			'* one\n* two',
			'see [http://x y]',
			'<nowiki>a</nowiki> b',
			'== t ==',
		])
			expect(plainDetails(s)).toEqual({ text: s, markup: true });
		const two = '<nowiki>a</nowiki> and <nowiki>b</nowiki>';
		expect(plainDetails(two)).toEqual({ text: two, markup: true });
	});
});

describe('noteParts', () => {
	it('takes the first line as the headline and the rest as the details', () => {
		expect(noteParts('  Rain  ')).toEqual({ headline: 'Rain', details: null });
		expect(noteParts('\n\nRain\r\n\n  all week\nand more\n')).toEqual({
			headline: 'Rain',
			details: 'all week\nand more',
		});
		expect(noteParts(' \n ')).toEqual({ headline: '', details: null });
	});
});
