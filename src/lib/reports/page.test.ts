// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { reportOfHash, savedPage, screenPage } from './page';

const page = (body: string, head = ''): string =>
	`<!DOCTYPE html><html><head><title>T</title><style>.tabback{color:red}</style>${head}</head><body>${body}</body></html>`;
const read = (html: string): Document => new DOMParser().parseFromString(html, 'text/html');
const POLICY = 'meta[http-equiv="Content-Security-Policy"]';

describe('what could run or fetch', () => {
	const HOSTILE = page(
		`<script>steal()</script><img src=x onerror=steal()><p onclick="steal()">Hi</p>
		<a href=" java&#10;script:steal()">a</a><a href="JavaScript:steal()">b</a>
		<svg><a xlink:href="java&#9;script:steal()"><text>c</text></a><script>steal()</script></svg>
		<iframe srcdoc="<script>steal()</script>"></iframe><embed src="https://bad.example/x">
		<object data="https://bad.example/x.swf"></object><form action="https://bad.example"></form>
		<noscript><style>@import url(https://bad.example/n.css)</style></noscript>`,
		'<link rel="preconnect" href="https://bad.example"><base href="https://bad.example/"><meta http-equiv="refresh" content="0;url=https://bad.example">',
	);
	for (const [name, make] of [
		['the page on screen', screenPage],
		['the saved page', savedPage],
	] as const)
		it(`${name} has none of it, and a policy before anything else`, () => {
			const html = make(HOSTILE);
			const doc = read(html);
			expect(
				doc.querySelectorAll('script, iframe, embed, object, base, noscript, link'),
			).toHaveLength(0);
			expect(doc.querySelector('meta[http-equiv="refresh"]')).toBeNull();
			expect(html).not.toMatch(/steal|java\s*script:/i);
			const first = doc.head.firstElementChild;
			expect(first?.matches(POLICY)).toBe(true);
			expect(first?.getAttribute('content')).toMatch(
				/^default-src 'none'; style-src 'unsafe-inline';/,
			);
			expect(doc.body.textContent).toContain('Hi');
		});
});

describe('links', () => {
	const LINKS =
		page(`<a id="web" href="https://taskjuggler.org/x">w</a><a id="mail" href="mailto:a@b.c">m</a>
		<a id="own" href="Status%20now.html">s</a><a id="part" href="Overview.html#Deliveries">o</a>
		<a id="none" href="Gone.html">g</a><a id="here" href="#fn1">1</a><a id="app" href="/app/">x</a>`);
	const href = (doc: Document, id: string): string | null =>
		doc.getElementById(id)?.getAttribute('href') ?? null;

	it('on screen, one to a report asks the app for it, one to the web opens a tab', () => {
		const doc = read(
			screenPage(LINKS, {
				reports: new Map([
					['Status now', 'now'],
					['Overview', 'a.b c'],
				]),
			}),
		);
		expect(href(doc, 'web')).toBe('https://taskjuggler.org/x');
		expect(doc.getElementById('web')?.getAttribute('target')).toBe('_blank');
		expect(doc.getElementById('web')?.getAttribute('rel')).toBe('noopener noreferrer');
		const asked = (id: string) => reportOfHash(href(doc, id)?.replace('about:srcdoc', '') ?? '');
		expect(asked('own')).toBe('now');
		expect(asked('part')).toBe('a.b c');
		expect(href(doc, 'none')).toBeNull();
		expect(href(doc, 'app')).toBeNull();
		// Without its own address the page has the app's as its base: a bare `#fn1` would load the app.
		expect(href(doc, 'here')).toBe('about:srcdoc#fn1');
		expect(reportOfHash('#fn1')).toBeNull();
		expect(reportOfHash('#report=%')).toBeNull();
	});
	it('in a saved page, only the web and the page itself are left', () => {
		const doc = read(savedPage(LINKS));
		expect(['web', 'mail', 'here'].map((id) => href(doc, id))).toEqual([
			'https://taskjuggler.org/x',
			'mailto:a@b.c',
			'#fn1',
		]);
		expect(['own', 'part', 'none', 'app'].map((id) => href(doc, id))).toEqual([
			null,
			null,
			null,
			null,
		]);
	});
});

describe('pictures', () => {
	const flag = (id: string): string =>
		`<h1><object data="icons/flag-${id}.png" type="image/png" alt="[Look out]"></object> Task</h1>`;
	const mark = (html: string, color: string): HTMLElement | null =>
		read(screenPage(page(html), { levels: new Map([['watch', color]]) })).querySelector('.ms_flag');

	it('draws the flag of a status note, in its level’s color where that is a color', () => {
		expect(mark(flag('watch'), '#FF8800')?.textContent).toBe('⚑ Look out: ');
		expect(mark(flag('watch'), '#FF8800')?.getAttribute('style')).toBe('color:#FF8800');
		expect(mark(flag('watch'), 'red;background:url(x)')?.hasAttribute('style')).toBe(false);
	});
	it('keeps one that is in the page, and the words of one that is not', () => {
		const doc = read(
			savedPage(
				page('<img src="data:image/png;base64,AA=="><img src="icons/logo.png" alt="Our logo">'),
			),
		);
		expect(doc.querySelectorAll('img')).toHaveLength(1);
		expect(doc.body.textContent).toBe('Our logo');
	});
});
