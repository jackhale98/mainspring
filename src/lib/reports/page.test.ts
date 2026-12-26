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

describe('HTML that another reading would make something else of', () => {
	const load = '<img src=x onerror=steal()>';
	const PAGES = {
		'a form and a picture with the names of the page’s own parts': `<form name="head"></form><img name="body">
			<form name="querySelectorAll"></form><form name="createTreeWalker"></form><form name="documentElement"></form>`,
		'fields with the names of the form’s own': `<form><input name="attributes"><input name="localName">
			<input name="childNodes"><input name="nodeType"><b onclick="steal()">B</b></form>`,
		'a part of the page in a template': `<div><template shadowrootmode="open">${load}</template></div>`,
		'an address to go to, which the first reading takes for a style': `<form><math><mtext></form><form><mglyph>
			<style></math><meta http-equiv=refresh content="0;url=https://bad.example">`,
		'a picture, the same way': `<form><math><mtext></form><form><mglyph><style></math>${load}`,
		'HTML in a drawing': `<svg><foreignObject>${load}</foreignObject><desc>${load}</desc><style>${load}</style></svg>`,
		'text that is none': `<xmp>${load}</xmp><textarea>${load}</textarea><noembed>${load}</noembed><plaintext>${load}`,
	};
	it.each(Object.entries(PAGES))('%s', (_, html) => {
		for (const out of [
			savedPage(page(`<p>Before</p>${html}`)),
			screenPage(page(`<p>Before</p>${html}`)),
		]) {
			const doc = read(out);
			expect(doc.head.firstElementChild?.matches(POLICY)).toBe(true);
			expect(doc.body.textContent).toContain('Before');
			// Read once more, it is the same: nothing was hidden in it.
			expect(read(read(out).documentElement.outerHTML).documentElement.outerHTML).toBe(
				doc.documentElement.outerHTML,
			);
			const all = [...doc.querySelectorAll('*')];
			expect(
				all.flatMap((e) => e.getAttributeNames()).filter((n) => /^(on|name$|src$)/.test(n)),
			).toEqual([]);
			expect(
				new Set(all.map((e) => e.localName)).difference(
					new Set([
						'html',
						'head',
						'meta',
						'title',
						'style',
						'body',
						'p',
						'b',
						'div',
						'span',
						'svg',
					]),
				).size,
			).toBe(0);
		}
	});
	it('keeps what TaskJuggler writes: its drawing, spans over rows, and places in the page', () => {
		const own = `<table class="tj_table" cellspacing="1"><tbody><tr class="tabline" style="height:21px;"><td rowspan="2" colspan="3" style="background-color:#fff">A</td></tr></tbody></table><h2 id="Deliveries">Deliveries</h2><svg width="20" height="10"><g stroke="#000" stroke-width="1"><line x1="1" y1="2" x2="3" y2="4"></line><polyline points="1,2 3,4"></polyline><text x="1" y="2" fill="black" font-size="13">May</text></g></svg><hr class="tj_h">`;
		expect(read(savedPage(page(own))).body.innerHTML).toBe(own);
	});
	it('has the ids of the app to itself', () => {
		const doc = read(
			savedPage(page('<html id="ms_paper"><p id="ms_paper">a</p><p id="mine">b</p>')),
		);
		expect([...doc.querySelectorAll('[id]')].map((e) => e.id)).toEqual(['mine']);
	});
	it('keeps the styles in order, those of the body too, and none can end early', () => {
		const doc = read(
			savedPage(
				page('<style media="print">.a{}</style>x', '<style>.b::after{content:"<b>"}</style>'),
			),
		);
		const styles = [...doc.querySelectorAll('head > style')];
		expect(styles.slice(0, 3).map((s) => s.textContent)).toEqual([
			'.tabback{color:red}',
			'.b::after{content:"<b>"}',
			'.a{}',
		]);
		expect(styles[2]?.getAttribute('media')).toBe('print');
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
