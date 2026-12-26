// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Copies a report's page into a new document that has only the elements and attributes named here
 * (ADR-0031 #7). A plan's author can put any HTML into a report, and what is forbidden cannot be listed
 * to the end: a browser that reads a cleaned page again may find an element in it that was text before,
 * or was hidden in a template. So what is written is known instead: whatever a browser makes of the
 * page, it has no tag and no attribute that is not below.
 *
 * The source is only read through a `TreeWalker`. A form's fields and a page's pictures can take the
 * names of the document's and the form's own properties (`<form name="head">`), so nothing is asked of
 * a form or of the source document itself.
 */

/** TaskJuggler's own pages use a, div, h1 to h3, hr, i, li, ol, p, span, table, tbody, td, tr and ul. */
const HTML = new Set(
	`a abbr address article aside b bdi bdo big blockquote br caption center cite code col colgroup dd del
	details dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i ins kbd li main
	mark nav ol p pre q s samp section small span strike strong sub summary sup table tbody td tfoot th
	thead time tr tt u ul var wbr`.split(/\s+/),
);
const HTML_ATTRIBUTES = new Set(
	`align alt bgcolor border cellpadding cellspacing class color colspan dir face headers height id lang
	nowrap open role rowspan scope size span start style title type valign value width`.split(/\s+/),
);
/** TaskJuggler draws a trace report's chart with svg, g, line, polyline and text. */
const SVG = new Set('svg g line polyline polygon path rect circle ellipse text tspan'.split(' '));
const SVG_ATTRIBUTES = new Set(
	`class cx cy d dx dy fill fill-opacity fill-rule font-family font-size font-style font-weight height id
	opacity points preserveAspectRatio r rx ry stroke stroke-dasharray stroke-linecap stroke-linejoin
	stroke-opacity stroke-width style text-anchor transform viewBox width x x1 x2 y y1 y2`.split(/\s+/),
);
/** Their content is no text of the page. Every other unknown element goes and leaves its words. */
const SILENT = new Set(
	'script noscript template iframe frameset noembed noframes audio video datalist'.split(' '),
);
const SVG_NS = 'http://www.w3.org/2000/svg';
const HTML_NS = 'http://www.w3.org/1999/xhtml';

/** Gives the element a picture becomes, or null for none. `out` makes it. */
export type Picture = (out: Document, from: Element) => Element | null;

/** The page in a new document: its title, its styles in order in the head, and its body. */
export function cleanPage(html: string, picture: Picture): Document {
	const source = new DOMParser().parseFromString(html, 'text/html');
	const out = document.implementation.createHTMLDocument('');
	const { head, body } = out;
	const walker = document.createTreeWalker(source);

	/** Goes through the children of the walker's node, and leaves the walker on that node again. */
	function children(into: Element): void {
		if (!walker.firstChild()) return;
		do copy(walker.currentNode, into);
		while (walker.nextSibling());
		walker.parentNode();
	}

	function copy(node: Node, into: Element): void {
		if (node instanceof HTMLFormElement) return children(into);
		if (node.nodeType === Node.TEXT_NODE) {
			if (into !== head) into.append(node.nodeValue ?? '');
			return;
		}
		if (!(node instanceof Element)) return;
		const name = node.localName;
		if (node.namespaceURI === SVG_NS) {
			const inside = into.namespaceURI === SVG_NS;
			// What SVG does not name here can hold HTML again, so it goes with all that is in it.
			if (!SVG.has(name) && name !== 'a') return;
			if (name === 'a' || (!inside && name !== 'svg')) return children(into);
			const to = out.createElementNS(SVG_NS, name);
			attributes(node, to, SVG_ATTRIBUTES);
			into.append(to);
			return children(to);
		}
		if (node.namespaceURI !== HTML_NS) return children(into);
		if (into.namespaceURI === SVG_NS || SILENT.has(name)) return;
		if (name === 'html') {
			attributes(node, out.documentElement, HTML_ATTRIBUTES);
			return children(head);
		}
		if (name === 'head') return children(head);
		if (name === 'body') {
			attributes(node, body, HTML_ATTRIBUTES);
			return children(body);
		}
		if (name === 'title' && into === head) {
			out.title = node.textContent ?? '';
			return;
		}
		if (name === 'style') {
			const style = out.createElement('style');
			const media = node.getAttribute('media');
			if (media !== null) style.setAttribute('media', media);
			// Nothing in a style can end it.
			style.textContent = (node.textContent ?? '').replace(/<(?=\/)/g, '\\3c ');
			head.append(style);
			return;
		}
		if (into === head) return;
		if (name === 'object' || name === 'img') {
			const to = picture(out, node);
			if (to) into.append(to);
			return;
		}
		if (!HTML.has(name)) return children(into);
		const to = out.createElement(name);
		attributes(node, to, HTML_ATTRIBUTES);
		if (name === 'a') {
			const href = node.getAttribute('href');
			if (href !== null) to.setAttribute('href', href);
			// The old way to name a place in a page.
			const place = node.getAttribute('name');
			if (place !== null && !to.id) to.id = place;
		}
		into.append(to);
		children(to);
	}

	children(body);
	return out;
}

function attributes(from: Element, to: Element, known: ReadonlySet<string>): void {
	for (const { name, value } of from.attributes)
		// `ms_…` are the app's own ids.
		if (
			(known.has(name) && !(name === 'id' && value.startsWith('ms_'))) ||
			name.startsWith('aria-')
		)
			to.setAttribute(name, value);
}
