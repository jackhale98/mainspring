// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The XML of Microsoft Project, read without a `DOMParser`, which a worker does not have (ADR-0027 #2).
 * It reads elements and their text: UTF-8 and UTF-16, the five named entities and character references,
 * comments and CDATA. Attributes are skipped but for the root's namespace, and prefixes are dropped.
 *
 * A document type is refused, so no entity can be declared and none grows. Every step moves forward in
 * the text and the depth is bounded, so any input is read in time proportional to its size.
 */

export class XmlNode {
	text = '';
	kids: XmlNode[] = [];
	constructor(
		readonly name: string,
		readonly tag: string,
	) {}
}

export type XmlResult = 'ok' | 'not-xml' | 'cut-off' | 'stopped';

export interface XmlVisitor {
	/** The root's name and namespace; false stops. */
	root(name: string, namespace: string): boolean;
	/** An element that ended. True when it is done with, so that its parent does not keep it. */
	leave(node: XmlNode, parent: XmlNode | null): boolean;
}

/** Project's files are eight levels deep at most. */
const MAX_DEPTH = 64;

/** The text of a file, by its byte order mark, its first bytes or the encoding it declares. */
export function decodeXml(bytes: Uint8Array): string | null {
	const [a, b] = bytes;
	let label = 'utf-8';
	if ((a === 0xff && b === 0xfe) || (a === 0x3c && b === 0)) label = 'utf-16le';
	else if ((a === 0xfe && b === 0xff) || (a === 0 && b === 0x3c)) label = 'utf-16be';
	else {
		const head = String.fromCharCode(...bytes.subarray(0, 120));
		const said = /^(?:\xef\xbb\xbf)?\s*<\?xml[^>]*\sencoding\s*=\s*["']([\w.:-]+)["']/.exec(
			head,
		)?.[1];
		if (said && !/^utf-?16/i.test(said)) label = said;
	}
	for (const l of [label, 'utf-8'])
		try {
			return new TextDecoder(l).decode(bytes);
		} catch {
			// An encoding nobody knows: read it as UTF-8, or not at all.
		}
	return null;
}

const NAMED: Readonly<Record<string, string>> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
};
const plain = (s: string): string =>
	s.includes('&')
		? s.replace(/&(?:#(\d{1,8})|#[xX]([\da-fA-F]{1,8})|(\w{2,4}));/g, (all, dec, hex, name) => {
				if (name) return NAMED[name as string] ?? (all as string);
				const code = dec ? Number(dec) : parseInt(hex as string, 16);
				return code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
			})
		: s;

const NAME = /[^\s/>!?<"'=&]+/y;

/** The end of a tag: its `>`, outside of quotes. -1 when the text ends first, -2 at a `<`. */
function tagEnd(text: string, from: number): number {
	for (let i = from; i < text.length; i++) {
		const c = text[i];
		if (c === '>') return i;
		if (c === '<') return -2;
		if (c === '"' || c === "'") {
			i = text.indexOf(c, i + 1);
			if (i < 0) return -1;
		}
	}
	return -1;
}

export function walkXml(source: string, visit: XmlVisitor): XmlResult {
	const text = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
	const stack: XmlNode[] = [];
	const leave = (): boolean => {
		const node = stack.pop() as XmlNode;
		const parent = stack[stack.length - 1] ?? null;
		if (!visit.leave(node, parent)) parent?.kids.push(node);
		return parent === null;
	};
	for (let at = 0; ;) {
		const lt = text.indexOf('<', at);
		const top = stack[stack.length - 1];
		if (lt < 0) return top ? 'cut-off' : 'not-xml';
		if (lt > at) {
			if (top) {
				if (top.kids.length === 0) top.text += plain(text.slice(at, lt));
			} else if (text.slice(at, lt).trim() !== '') return 'not-xml';
		}
		const next = text[lt + 1];
		if (next === undefined) return 'cut-off';
		if (next === '/') {
			const end = text.indexOf('>', lt);
			if (end < 0) return 'cut-off';
			if (!top || text.slice(lt + 2, end).trimEnd() !== top.tag) return 'not-xml';
			at = end + 1;
			// What follows the root is not read.
			if (leave()) return 'ok';
		} else if (next === '?' || next === '!') {
			const [open, close] =
				next === '?' ? ['<?', '?>'] : text[lt + 2] === '-' ? ['<!--', '-->'] : ['<![CDATA[', ']]>'];
			if (!text.startsWith(open, lt)) {
				const rest = text.length - lt < open.length ? text.slice(lt) : null;
				return rest !== null && open.startsWith(rest) ? 'cut-off' : 'not-xml';
			}
			const end = text.indexOf(close, lt + open.length);
			if (end < 0) return 'cut-off';
			if (open === '<![CDATA[') {
				if (!top) return 'not-xml';
				top.text += text.slice(lt + open.length, end);
			}
			at = end + close.length;
		} else {
			NAME.lastIndex = lt + 1;
			const tag = NAME.exec(text)?.[0];
			if (tag === undefined) return 'not-xml';
			const from = lt + 1 + tag.length;
			const end = tagEnd(text, from);
			if (end < 0) return end === -1 ? 'cut-off' : 'not-xml';
			const node = new XmlNode(tag.slice(tag.indexOf(':') + 1), tag);
			if (!top) {
				const prefix = tag.includes(':') ? `:${tag.slice(0, tag.indexOf(':'))}` : '';
				const attrs = ` ${text.slice(from, end)}`;
				const ns = attrs.split(/\sxmlns/).find((s) => s.startsWith(`${prefix}=`));
				if (!visit.root(node.name, (ns ?? '').slice(prefix.length + 2).split(/["']/)[0] ?? ''))
					return 'stopped';
			}
			if (stack.length >= MAX_DEPTH) return 'stopped';
			stack.push(node);
			at = end + 1;
			if (text[end - 1] === '/' && leave()) return 'ok';
		}
	}
}
