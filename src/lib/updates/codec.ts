// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The links of ADR-0024 as text and back. One byte for the version and the kind, a checksum of what
 * follows, the numbers as bytes, then the names and notes, compressed with the browser's own deflate
 * when that is shorter.
 *
 * Reading never trusts a link: its length is bounded before anything is unpacked, unpacking stops at
 * `MAX_TEXT`, every number has a limit, a task is in it once, days worked are in order and apart and no
 * more than `MAX_DAYS`, and no text may be left over. A link that fails any of this is `damaged`; there
 * is no half-read one. The writers do not check: whoever makes a link of what somebody typed reads it
 * back first (UpdatePage.svelte).
 */
import { checksum, fromBase64Url, Reader, toBase64Url, Unreadable, Writer } from './bytes';
import {
	MAX_DAYS,
	MAX_RANGES,
	STATUSES,
	UNITS,
	type Amount,
	type Answer,
	type Ask,
	type AskTask,
	type LinkProblem,
	type Read,
	type Reply,
} from './types';

const VERSION = 1;
const KINDS = { ask: 1, reply: 2 } as const;
type Kind = keyof typeof KINDS;
/** What stands before the text in the address; also how a link is found in a mail. */
const MARK: Record<Kind, string> = { ask: '#ask=', reply: '#reply=' };

/** A link with more characters is not made (ask.ts leaves tasks out): some mail programs cut it. */
export const MAX_LINK = 2000;
/** Longer text is not looked at: a reply with long notes on 40 tasks stays below. */
export const MAX_READ = 48_000;
const MAX_TEXT = 64 * 1024;
export const MAX_TASKS = 200;
/** The year 2243. */
const MAX_DAY = 100_000;
const MAX_MINUTE = MAX_DAY * 1440;
/** Hundredths. */
const MAX_AMOUNT = 100_000_000;
/** Longest texts, in characters; longer ones are cut when a link is made. */
export const MAX_NAME = 200;
export const MAX_NOTE = 1000;

const SEP = '\u0000';

async function through(b: Uint8Array<ArrayBuffer>, by: GenericTransformStream, max: number) {
	const reader = new Blob([b]).stream().pipeThrough(by).getReader() as ReadableStreamDefaultReader;
	const out = new Writer();
	for (let size = 0; ;) {
		const { done, value } = await reader.read();
		if (done) return out.done();
		size += (value as Uint8Array).length;
		if (size > max) {
			await reader.cancel();
			throw new Unreadable();
		}
		out.bytes(value as Uint8Array);
	}
}

/** The texts, in the order they are read back. */
class Texts {
	readonly #all: string[] = [];
	add(s: string, max: number): void {
		// By code point, so that a cut never leaves half a character.
		this.#all.push([...s.replaceAll(SEP, '')].slice(0, max).join(''));
	}
	async pack(w: Writer): Promise<void> {
		const raw = new TextEncoder().encode(this.#all.join(SEP)) as Uint8Array<ArrayBuffer>;
		const small = await through(raw, new CompressionStream('deflate-raw'), Infinity);
		const shorter = small.length < raw.length;
		w.byte(shorter ? 1 : 0).bytes(shorter ? small : raw);
	}
	/** Reads them one by one; `end` once all should have been read. */
	static async unpack(r: Reader): Promise<{ next: () => string; end: () => void }> {
		const packed = r.byte();
		if (packed > 1) throw new Unreadable();
		const b = r.rest();
		const raw = packed ? await through(b, new DecompressionStream('deflate-raw'), MAX_TEXT) : b;
		const all = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw).split(SEP);
		let i = 0;
		return {
			next: () => {
				const s = all[i++];
				if (s === undefined) throw new Unreadable();
				return s;
			},
			end: () => {
				if (i !== all.length) throw new Unreadable();
			},
		};
	}
}

const hundredths = (n: number): number => Math.round(n * 100);

/** An amount, or 0 for none; the unit shares its first number. */
function writeAmount(w: Writer, a: Amount | null): void {
	if (!a) w.count(0);
	else w.count(UNITS.indexOf(a.unit) + 1).count(hundredths(a.amount));
}
function readAmount(r: Reader): Amount | null {
	const i = r.count(UNITS.length);
	const unit = UNITS[i - 1];
	return unit ? { unit, amount: r.count(MAX_AMOUNT) / 100 } : null;
}

/** One answer, and one tick, for each task. */
function once(rows: ReadonlyArray<{ readonly ref: number }>): void {
	if (new Set(rows.map((r) => r.ref)).size !== rows.length) throw new Unreadable();
}

const start = (kind: Kind): number => (VERSION << 4) | KINDS[kind];

async function seal(kind: Kind, body: Writer, texts: Texts): Promise<string> {
	await texts.pack(body);
	const b = body.done();
	return toBase64Url(new Writer().byte(start(kind)).word(checksum(b)).bytes(b).done());
}

/** The body of a link's text, or what is wrong with it. */
function open(kind: Kind, text: string): Reader | LinkProblem {
	const b = text.length <= MAX_READ ? fromBase64Url(text) : null;
	if (!b || b.length < 6) return 'damaged';
	const r = new Reader(b);
	const first = r.byte();
	if (first >> 4 !== VERSION) return first >> 4 > VERSION ? 'newer' : 'damaged';
	const sum = r.word();
	const body = r.rest();
	if (checksum(body) !== sum) return 'damaged';
	if ((first & 15) !== KINDS[kind]) return 'other-kind';
	return new Reader(body);
}

async function read<T>(
	kind: Kind,
	text: string,
	parse: (r: Reader) => Promise<T>,
): Promise<Read<T>> {
	const r = open(kind, text);
	if (typeof r === 'string') return { ok: false, problem: r };
	try {
		return { ok: true, value: await parse(r) };
	} catch {
		// Unreadable, not UTF-8, or not what deflate gives: all the same to the reader.
		return { ok: false, problem: 'damaged' };
	}
}

export function encodeAsk(a: Ask): Promise<string> {
	const w = new Writer();
	const t = new Texts();
	w.word(a.round).word(a.person).count(a.day).count(a.tasks.length);
	t.add(a.planName, MAX_NAME);
	t.add(a.personName, MAX_NAME);
	t.add(a.replyTo, MAX_NAME);
	for (const k of a.tasks) {
		// Dates near the status date take a byte or two.
		w.word(k.ref)
			.signed(k.start - a.day)
			.count(k.end - k.start)
			.maybe(k.complete)
			.maybe(k.expected)
			.byte(k.milestone ? 1 : 0);
		writeAmount(w, k.effort);
		t.add(k.name, MAX_NAME);
	}
	for (const k of a.tasks) t.add(k.group, MAX_NAME);
	return seal('ask', w, t);
}

export const decodeAsk = (text: string): Promise<Read<Ask>> =>
	read('ask', text, async (r) => {
		const [round, person, day] = [r.word(), r.word(), r.count(MAX_DAY)];
		const rows = Array.from({ length: r.count(MAX_TASKS) }, () => {
			const ref = r.word();
			const start = day + r.signed(MAX_DAY);
			const end = start + r.count(MAX_DAY);
			const [complete, expected] = [r.maybe(100), r.maybe(100)];
			const milestone = r.count(1) === 1;
			return { ref, start, end, complete, expected, milestone, effort: readAmount(r) };
		});
		once(rows);
		const { next, end } = await Texts.unpack(r);
		const [planName, personName, replyTo] = [next(), next(), next()];
		const names = rows.map(next);
		const tasks = rows.map((k, i): AskTask => ({ ...k, name: names[i] as string, group: next() }));
		end();
		return { round, person, day, planName, personName, replyTo, tasks };
	});

export function encodeReply(p: Reply): Promise<string> {
	const w = new Writer();
	const t = new Texts();
	w.word(p.round).word(p.person).count(p.at).count(p.answers.length);
	t.add(p.note, MAX_NOTE);
	const today = Math.floor(p.at / 1440);
	for (const a of p.answers) {
		w.word(a.ref).maybe(a.was).maybe(a.complete).byte(STATUSES.indexOf(a.status));
		writeAmount(w, a.left);
		w.byte(a.end === null ? 0 : 1);
		if (a.end !== null) w.signed(a.end - today);
		w.count(a.days.length);
		for (const [from, to] of a.days) w.signed(from - today).count(to - from);
		t.add(a.note, MAX_NOTE);
	}
	return seal('reply', w, t);
}

export const decodeReply = (text: string): Promise<Read<Reply>> =>
	read('reply', text, async (r) => {
		const [round, person, at] = [r.word(), r.word(), r.count(MAX_MINUTE)];
		const today = Math.floor(at / 1440);
		const rows = Array.from({ length: r.count(MAX_TASKS) }, () => {
			const [ref, was, complete] = [r.word(), r.maybe(100), r.maybe(100)];
			const status = STATUSES[r.byte()];
			if (!status) throw new Unreadable();
			const left = readAmount(r);
			const end = r.count(1) === 1 ? today + r.signed(MAX_DAY) : null;
			let before = -Infinity;
			let sum = 0;
			const days = Array.from({ length: r.count(MAX_RANGES) }, () => {
				const from = today + r.signed(MAX_DAY);
				const to = from + r.count(MAX_DAYS);
				sum += to - from + 1;
				if (from <= before || sum > MAX_DAYS) throw new Unreadable();
				before = to;
				return [from, to] as const;
			});
			return { ref, was, complete, status, left, end, days };
		});
		once(rows);
		const { next, end } = await Texts.unpack(r);
		const note = next();
		const answers = rows.map((a): Answer => ({ ...a, note: next() }));
		end();
		return { round, person, at, note, answers };
	});

/** The address of a link: `page` is the page that reads it. */
export const linkOf = (kind: Kind, page: string, text: string): string => page + MARK[kind] + text;

/** The first link in an address or a mail (an answered one is quoted below), or the text alone. Mail programs break long lines and quote them. */
async function find<T>(
	kind: Kind,
	given: string,
	decode: (text: string) => Promise<Read<T>>,
): Promise<Read<T>> {
	const at = given.indexOf(MARK[kind]);
	const other = given.includes(MARK[kind === 'ask' ? 'reply' : 'ask']);
	if (at < 0 && other) return { ok: false, problem: 'other-kind' };
	const rest = (at < 0 ? given : given.slice(at + MARK[kind].length)).trimStart();
	// The text goes on over broken lines; only the checksum can say which one is its last.
	const lines = rest
		.slice(0, 2 * MAX_READ)
		.split('\n')
		.map((l) => l.replace(/^[> \t]+/, '').trimEnd());
	let text = '';
	let first: Read<T> | null = null;
	for (const line of lines.slice(0, 200)) {
		const part = /^[A-Za-z0-9_-]*/.exec(line)?.[0] ?? '';
		if (part === '') break;
		text += part;
		const r = await decode(text);
		// Any word can look like a link of a later version when nothing says it is one.
		if (r.ok || (at >= 0 && r.problem === 'newer') || r.problem === 'other-kind') return r;
		first ??= r;
		if (part.length < line.length) break;
	}
	return at < 0 ? { ok: false, problem: 'none' } : (first ?? { ok: false, problem: 'damaged' });
}

export const readAsk = (given: string): Promise<Read<Ask>> => find('ask', given, decodeAsk);
export const readReply = (given: string): Promise<Read<Reply>> => find('reply', given, decodeReply);
