// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * A report's page made fit to be shown and saved (ADR-0031 #5, #7). A plan's author can put any HTML
 * into a report, and plans are opened from strangers, so:
 *
 * - The page is shown in a frame with `sandbox` and without `allow-scripts`, which alone stops every
 *   script (SANDBOX). A saved page has no frame, so it forbids them itself: a policy as its first
 *   element, which also stops anything from being fetched.
 * - Scripts, handlers and addresses of scripts are taken out as well: nothing rests on one wall.
 *
 * TaskJuggler's numbers and words are not touched. What changes is what cannot work here: its flags
 * are image files beside the page (drawn here as a sign in the level's color), other pictures are not
 * part of the plan's text (their description stays), and links to other reports become addresses inside the
 * frame, which the view reads (`reportOfHash`): a frame without scripts tells nobody of a press.
 */
import { LOOK } from './look';

/** `allow-same-origin` lets the app read the page's size and links, `allow-popups` a link open a tab. */
export const SANDBOX = 'allow-same-origin allow-modals allow-popups allow-popups-to-escape-sandbox';

const POLICY =
	"default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";

/** The address a link to another report has inside the frame; the report's id follows. */
const REPORT_HASH = '#report=';

export interface PageOptions {
	/** The reports that can be shown, by the name of their file without its ending: to their id. */
	readonly reports?: ReadonlyMap<string, string>;
	/** The colors of the plan's alert levels, by id. */
	readonly levels?: ReadonlyMap<string, string>;
}
export interface ScreenOptions extends PageOptions {
	/** More rules for the screen alone (`screenLook`); a saved page and the paper have everything. */
	readonly look?: string;
}

/** The page to show in the frame. */
export function screenPage(html: string, opts: ScreenOptions = {}): string {
	const doc = readPage(html, opts.levels);
	doc.head.lastElementChild?.append(opts.look ?? '');
	for (const a of doc.querySelectorAll('a[href]')) {
		const href = a.getAttribute('href') ?? '';
		if (/^(https?|mailto):/i.test(href)) {
			a.setAttribute('target', '_blank');
			a.setAttribute('rel', 'noopener noreferrer');
			continue;
		}
		const id = opts.reports?.get(reportName(href));
		// `#here` alone would be an address of the app: a page without an address has the app's as its base.
		if (href.startsWith('#')) a.setAttribute('href', `about:srcdoc${href}`);
		else if (id !== undefined)
			a.setAttribute('href', `about:srcdoc${REPORT_HASH}${encodeURIComponent(id)}`);
		else a.removeAttribute('href');
	}
	return written(doc);
}

/** The page to save or to print: it needs nothing but itself, so a link to another report is only words. */
export function savedPage(html: string, opts: PageOptions = {}): string {
	return written(savedDocument(html, opts));
}

export function savedDocument(html: string, opts: PageOptions = {}): Document {
	const doc = readPage(html, opts.levels);
	for (const a of doc.querySelectorAll('a[href]'))
		if (!/^(https?:|mailto:|#)/i.test(a.getAttribute('href') ?? '')) a.removeAttribute('href');
	return doc;
}

/** The report a link in the frame asked for; null for every other address. */
export function reportOfHash(hash: string): string | null {
	if (!hash.startsWith(REPORT_HASH)) return null;
	try {
		return decodeURIComponent(hash.slice(REPORT_HASH.length));
	} catch {
		return null;
	}
}

export function written(doc: Document): string {
	return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
}

/** "f-20-web%20tasks.html#x" is the report "f-20-web tasks"; TaskJuggler writes names as they are, too. */
function reportName(href: string): string {
	const name = href.replace(/[?#].*$/, '').replace(/\.html$/, '');
	try {
		return decodeURIComponent(name);
	} catch {
		return name;
	}
}

/** What runs, loads or leads away by itself; TaskJuggler's self-contained pages have none of it. */
const REMOVED =
	'script, noscript, base, link, iframe, frame, frameset, embed, portal, meta[http-equiv="refresh" i]';

/** Reads the page without running anything of it, takes out what could run, and puts in policy and look. */
function readPage(html: string, levels?: ReadonlyMap<string, string>): Document {
	const doc = new DOMParser().parseFromString(html, 'text/html');
	for (const e of doc.querySelectorAll(REMOVED)) e.remove();
	for (const e of doc.querySelectorAll('*'))
		for (const { name, value } of [...e.attributes])
			// Browsers read past spaces and line ends in an address: "java\nscript:" is one, too.
			if (/^on/i.test(name) || /^javascript:/i.test(value.replace(/[\s\u0000-\u001f]/g, '')))
				e.removeAttribute(name);
	for (const e of doc.querySelectorAll('object, img')) picture(doc, e, levels);
	const policy = doc.createElement('meta');
	policy.httpEquiv = 'Content-Security-Policy';
	policy.content = POLICY;
	const look = doc.createElement('style');
	look.textContent = LOOK;
	doc.head.prepend(policy);
	doc.head.append(look);
	return doc;
}

function picture(doc: Document, e: Element, levels?: ReadonlyMap<string, string>): void {
	const from = e.getAttribute(e.localName === 'object' ? 'data' : 'src') ?? '';
	if (e.localName === 'img' && /^data:image\//i.test(from)) return;
	const flag = /(?:^|\/)icons\/flag-([\w-]+)\.png$/.exec(from)?.[1];
	const words = doc.createElement('span');
	const alt = (e.getAttribute('alt') ?? '').replace(/^\[(.*)\]$/, '$1');
	if (flag === undefined) words.textContent = alt;
	else {
		words.className = 'ms_flag';
		words.textContent = `\u2691 ${alt}: `;
		const color = levels?.get(flag) ?? '';
		if (/^#[0-9a-f]{3,8}$/i.test(color)) words.setAttribute('style', `color:${color}`);
	}
	e.replaceWith(words);
}
