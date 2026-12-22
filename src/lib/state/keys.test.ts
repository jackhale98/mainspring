// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
import { afterEach, describe, expect, it } from 'vitest';
import {
	APP_KEYS,
	KeySequence,
	SECOND_MS,
	readLetterKeys,
	takesKeys,
	writeLetterKeys,
	type AppKeyEvent,
} from './keys';

const press = (key: string, over: Partial<AppKeyEvent> = {}): AppKeyEvent => ({
	key,
	ctrlKey: false,
	metaKey: false,
	altKey: false,
	shiftKey: false,
	...over,
});
const el = (html: string, at = '#at'): Element => {
	document.body.innerHTML = html;
	return document.querySelector(at)!;
};
afterEach(() => (document.body.innerHTML = ''));

function clock() {
	let now = 1000;
	const keys = new KeySequence(() => now);
	/** What the shell does with a press: the second letter first, then the rest. */
	const type = (e: AppKeyEvent) => keys.second(e) ?? keys.first(e);
	return { type, wait: (ms: number) => (now += ms) };
}

describe('the app keys', () => {
	it('gives every command keys of its own', () => {
		const all = Object.values(APP_KEYS).map((k) => k.join(' '));
		expect(new Set(all).size).toBe(all.length);
	});

	it.each(Object.entries(APP_KEYS))('%s', (command, keys) => {
		const { type } = clock();
		const got = keys.map((k) => type(press(/^[A-Z]$/.test(k) ? k.toLowerCase() : k)));
		expect(got.at(-1)).toBe(command);
		expect(got.slice(0, -1).every((g) => g === null)).toBe(true);
	});

	it('forgets G after a while, and after a letter that is none', () => {
		const { type, wait } = clock();
		type(press('g'));
		wait(SECOND_MS + 1);
		expect(type(press('w'))).toBeNull();
		type(press('g'));
		expect(type(press('x'))).toBeNull();
		expect(type(press('w'))).toBeNull();
	});

	it('takes ? with the Shift it needs, and no letter with a modifier', () => {
		const { type } = clock();
		expect(type(press('?', { shiftKey: true }))).toBe('help');
		for (const m of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey'] as const) {
			expect(type(press('n', { [m]: true })), m).toBeNull();
		}
	});

	it('leaves a key a list has used, a held key and an input method’s alone', () => {
		const { type } = clock();
		expect(type(press('n', { defaultPrevented: true }))).toBeNull();
		expect(type(press('n', { repeat: true }))).toBeNull();
		expect(type(press('n', { isComposing: true }))).toBeNull();
	});

	it('takes the letter after G even where a list uses it, never in a field', () => {
		const keys = new KeySequence(() => 0);
		keys.first(press('g'));
		expect(keys.second(press('l'))).toBe('workload');
		keys.first(press('g'));
		expect(keys.second(press('l', { target: el('<input id="at">') }))).toBeNull();
	});
});

describe('takesKeys', () => {
	it.each([
		'<input id="at">',
		'<textarea id="at"></textarea>',
		'<select id="at"></select>',
		'<div contenteditable="true"><span id="at"></span></div>',
		'<div role="menu"><button id="at"></button></div>',
	])('is true in %s', (html) => expect(takesKeys(el(html))).toBe(true));

	it.each([
		'<button id="at"></button>',
		'<input type="radio" id="at">',
		'<input type="checkbox" id="at">',
		'<div role="row" id="at"></div>',
		'<dialog><button id="at"></button></dialog>',
	])('is false on %s', (html) => expect(takesKeys(el(html))).toBe(false));
});

describe('the letters’ switch', () => {
	it('is on until it is turned off, and without storage', () => {
		localStorage.clear();
		expect(readLetterKeys(localStorage)).toBe(true);
		writeLetterKeys(localStorage, false);
		expect(readLetterKeys(localStorage)).toBe(false);
		writeLetterKeys(localStorage, true);
		expect(readLetterKeys(localStorage)).toBe(true);
		expect(readLetterKeys(null)).toBe(true);
	});
});
