// SPDX-License-Identifier: GPL-2.0-or-later
// Custom attribute values as text (custom-text.ts).
import { describe, expect, it } from 'vitest';
import { checkCustomValue, customStatement } from './custom-text';
import { isRefused, type CustomValue } from './types';

const text = (v: CustomValue): string => {
	const c = checkCustomValue(v, []);
	const s = isRefused(c) ? c : customStatement('Attr', c, []);
	return isRefused(s) ? s.reason : s;
};
const ref = (url: string, label?: string): string =>
	text({ type: 'reference', url, ...(label === undefined ? {} : { label }) });

describe('customStatement', () => {
	it('writes each type', () => {
		expect(ref('https://x/1', '#1')).toBe('Attr "https://x/1" { label "#1" }');
		expect(ref('https://x/1')).toBe('Attr "https://x/1"');
		expect(ref('https://x/1', '')).toBe('Attr "https://x/1"');
		expect(text({ type: 'text', text: '' })).toBe('Attr ""');
		expect(text({ type: 'richtext', text: "'''bold'''" })).toBe("Attr \"'''bold'''\"");
		expect(text({ type: 'number', text: '2.5' })).toBe('Attr 2.5');
		expect(text({ type: 'date', text: '2026-03-02' })).toBe('Attr 2026-03-02');
	});

	it('escapes quotes in a label', () => {
		expect(ref('u', 'the "big" one')).toBe('Attr "u" { label "the \\"big\\" one" }');
	});

	it.each(['a ${b}', 'a $(B)', 'a\nb', 'a\r\nb', 'a\\'])('refuses %j as unsafe-text', (s) => {
		expect(text({ type: 'text', text: s })).toBe('unsafe-text');
		expect(ref('u', s)).toBe('unsafe-text');
	});

	it('refuses the markup that stops a TaskJuggler report, in links only', () => {
		expect(ref('u', '<-x->')).toBe('unsafe-text');
		expect(text({ type: 'text', text: '<-x->' })).toBe('Attr "<-x->"');
	});

	it('refuses an empty URL, one with a blank, and text that is no number or date', () => {
		expect(ref('')).toBe('invalid-value');
		expect(ref('a b')).toBe('invalid-value');
		for (const s of ['', '-1', 'five', '1 2', '5d'])
			expect(text({ type: 'number', text: s })).toBe('invalid-value');
		for (const s of ['', 'soon', '2026-13-40'])
			expect(text({ type: 'date', text: s })).toBe('invalid-value');
	});
});
