// SPDX-License-Identifier: GPL-2.0-or-later
// A4 (phase-4.md 35.3; ADR-0015 #3): a cached result is never shown for any text but its own.
// - The text key (`textKey`) of a request changes under every mutation of what the request
//   carries (the entry, a path, a file's text, a file added or removed) and does not change when
//   only the key order of `files` changes. Texts are drawn with CR, CRLF, a BOM, astral characters
//   and lone surrogates, because the key hashes the text exactly as sent.
// - With a fake IndexedDB holding an entry written for the original request, `lookup` answers the
//   original (and the same request with `files` in another key order), and answers null for every
//   mutated one. The entry is put straight into the store the contract names (database
//   `mainspring-schedules`, version 1, store `last`, out-of-line keys), so this test does not need
//   the writer.
// SCHEDULE_CACHE_RUNS sizes the runs (100 on push; the nightly run sets 2,000); FC_SEED fixes the
// seed, as in the other property tests.
import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ScheduleRequest, ScheduleResult } from '../../engine/protocol';
import { createScheduleCache, textKey, type CachedSchedule } from './schedule-cache';
import type { WorkspaceId } from './types';

const SEED = process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };
const RUNS = Number(process.env['SCHEDULE_CACHE_RUNS'] ?? (process.env['NIGHTLY'] ? 2000 : 100));

const IDENTITY = { build: 'test-build', host: 'test-host' };
const PLAN = 'plan-1' as WorkspaceId;
const NOW = Date.UTC(2026, 11, 17, 12, 0, 0);

type Files = Record<string, string>;
interface Input {
	readonly entry: string;
	readonly files: Files;
}

// --- Generators -----------------------------------------------------------------------------

const piece = fc.oneof(
	{ weight: 6, arbitrary: fc.string({ maxLength: 12 }) },
	{ weight: 1, arbitrary: fc.constantFrom('\r', '\r\n', '\n', '\uFEFF', ' ', '"', '\\') },
	// Astral characters (surrogate pairs), as the engine reads them.
	{ weight: 1, arbitrary: fc.constantFrom('\u{1F600}', '\u{10FFFF}', '\u{1D11E}', 'a\u{20BB7}') },
	// Lone surrogates: JSON escapes them, so they must stay distinct from one another.
	{ weight: 1, arbitrary: fc.constantFrom('\uD800', '\uDBFF', '\uDC00', '\uDFFF') },
	{ weight: 1, arbitrary: fc.constantFrom('\uFFFD', '\u0000', '\u2028') },
);
const text = fc.array(piece, { maxLength: 8 }).map((a) => a.join(''));
const segment = fc.stringMatching(/^[a-z]{1,5}$/);
const path = fc
	.tuple(fc.array(segment, { maxLength: 2 }), segment, fc.constantFrom('.tjp', '.tji'))
	.map(([dirs, name, ext]) => [...dirs, name + ext].join('/'));

const input: fc.Arbitrary<Input> = fc
	.tuple(fc.uniqueArray(path, { minLength: 1, maxLength: 5 }), fc.array(text, { minLength: 5 }))
	.chain(([paths, texts]) =>
		fc.nat({ max: paths.length - 1 }).map((e) => ({
			entry: paths[e] ?? '',
			files: Object.fromEntries(paths.map((p, i) => [p, texts[i] ?? ''])),
		})),
	);

// --- Mutations ------------------------------------------------------------------------------

type Mutation = (i: Input, pick: number) => Input | null;

/** Every mutation except reordering keys. Null: this input has nothing to mutate that way. */
const MUTATIONS: Readonly<Record<string, Mutation>> = {
	'append a character to a file': (i, n) => {
		const p = pathAt(i, n);
		return { ...i, files: { ...i.files, [p]: (i.files[p] ?? '') + 'x' } };
	},
	'prepend a character to a file': (i, n) => {
		const p = pathAt(i, n);
		return { ...i, files: { ...i.files, [p]: 'x' + (i.files[p] ?? '') } };
	},
	'drop the last character of a file': (i, n) => {
		const p = pathAt(i, n);
		const t = i.files[p] ?? '';
		if (t === '') return null;
		// Drop a whole code point, so a surrogate pair does not leave a lone half that another
		// text could also give (that would be a different mutation, still a different key).
		return { ...i, files: { ...i.files, [p]: [...t].slice(0, -1).join('') } };
	},
	'add a BOM to a file': (i, n) => {
		const p = pathAt(i, n);
		return { ...i, files: { ...i.files, [p]: '\uFEFF' + (i.files[p] ?? '') } };
	},
	'LF to CRLF in a file': (i, n) => {
		const p = pathAt(i, n);
		const t = i.files[p] ?? '';
		const out = t.replace(/(?<!\r)\n/g, '\r\n');
		return out === t ? null : { ...i, files: { ...i.files, [p]: out } };
	},
	'CRLF to LF in a file': (i, n) => {
		const p = pathAt(i, n);
		const t = i.files[p] ?? '';
		const out = t.replace(/\r\n/g, '\n');
		return out === t ? null : { ...i, files: { ...i.files, [p]: out } };
	},
	'replace a lone high surrogate with another': (i, n) => {
		const p = pathAt(i, n);
		const t = i.files[p] ?? '';
		const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/;
		const m = lone.exec(t);
		if (m === null || m[0] === '\uDBFF') return null;
		return { ...i, files: { ...i.files, [p]: t.replace(lone, '\uDBFF') } };
	},
	'rename a file': (i, n) => {
		const p = pathAt(i, n);
		const to = p + '2';
		if (to in i.files) return null;
		const files = Object.fromEntries(
			Object.entries(i.files).map(([k, v]) => [k === p ? to : k, v]),
		);
		return { entry: i.entry === p ? to : i.entry, files };
	},
	'add a file': (i) => {
		const to = 'added/new.tji';
		return to in i.files ? null : { ...i, files: { ...i.files, [to]: '' } };
	},
	'remove a file the entry does not name': (i, n) => {
		const others = Object.keys(i.files).filter((p) => p !== i.entry);
		const p = others[n % Math.max(others.length, 1)];
		if (p === undefined) return null;
		return { ...i, files: Object.fromEntries(Object.entries(i.files).filter(([k]) => k !== p)) };
	},
	'another entry': (i, n) => {
		const others = Object.keys(i.files).filter((p) => p !== i.entry);
		const to = others[n % Math.max(others.length, 1)];
		return to === undefined ? null : { ...i, entry: to };
	},
	'swap the texts of two files': (i) => {
		const [a, b] = Object.keys(i.files);
		if (a === undefined || b === undefined || i.files[a] === i.files[b]) return null;
		return { ...i, files: { ...i.files, [a]: i.files[b] ?? '', [b]: i.files[a] ?? '' } };
	},
};

function pathAt(i: Input, n: number): string {
	const paths = Object.keys(i.files);
	return paths[n % paths.length] ?? '';
}

/** The same input with `files` inserted in the opposite key order. */
function reordered(i: Input): Input {
	return { ...i, files: Object.fromEntries(Object.entries(i.files).reverse()) };
}

const mutation = fc.constantFrom(...Object.keys(MUTATIONS));

// --- Fake storage ---------------------------------------------------------------------------

const request = (i: Input): ScheduleRequest => ({ files: i.files, entry: i.entry, revision: 7 });

/** A result that no clock decides: a fixed `now` far from NOW, so only the text can decide. */
const RESULT = {
	revision: 1,
	ok: true,
	project: { id: 'p', name: 'P', now: '2026-03-16T09:00:00Z' },
	tasks: [],
	resources: [],
	bookings: [],
	messages: [],
	timings: { writeFsMs: 0, parseMs: 0, scheduleMs: 0, serializeMs: 0, totalMs: 0 },
} as unknown as ScheduleResult;

/** Puts one entry into the contract's store of a fresh fake database. */
async function stored(i: Input): Promise<IDBFactory> {
	const factory = new IDBFactory();
	const entry: CachedSchedule = {
		v: 1,
		text: await textKey(i),
		...IDENTITY,
		ranFrom: NOW - 60_000,
		clock: false,
		result: RESULT,
	};
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		const r = factory.open('mainspring-schedules', 1);
		r.onupgradeneeded = () => r.result.createObjectStore('last');
		r.onsuccess = () => resolve(r.result);
		r.onerror = () => reject(r.error);
	});
	await new Promise<void>((resolve, reject) => {
		const t = db.transaction('last', 'readwrite');
		t.objectStore('last').put(entry, PLAN);
		t.oncomplete = () => resolve();
		t.onerror = () => reject(t.error);
	});
	db.close();
	return factory;
}

// --- Properties -----------------------------------------------------------------------------

describe('the text key (A4)', () => {
	it('is 64 lowercase hex digits and stable', async () => {
		await fc.assert(
			fc.asyncProperty(input, async (i) => {
				const key = await textKey(i);
				expect(key).toMatch(/^[0-9a-f]{64}$/);
				expect(await textKey(i)).toBe(key);
			}),
			{ ...SEED, numRuns: RUNS },
		);
	});

	it('does not depend on the key order of files, or on the revision', async () => {
		await fc.assert(
			fc.asyncProperty(input, async (i) => {
				expect(await textKey(reordered(i))).toBe(await textKey(i));
				expect(await textKey({ ...request(i) })).toBe(await textKey(i));
			}),
			{ ...SEED, numRuns: RUNS },
		);
	});

	it('changes under any mutation but a reordering of keys', async () => {
		await fc.assert(
			fc.asyncProperty(input, mutation, fc.nat(), async (i, name, pick) => {
				const m = MUTATIONS[name]?.(i, pick);
				fc.pre(m !== null && m !== undefined);
				expect(await textKey(m!)).not.toBe(await textKey(i));
			}),
			{ ...SEED, numRuns: RUNS },
		);
	});

	it('keeps lone surrogates, the BOM and line endings apart', async () => {
		const files = (t: string): Input => ({ entry: 'a.tjp', files: { 'a.tjp': t } });
		const texts = [
			'',
			'\uD800',
			'\uDBFF',
			'\uDC00',
			'\uFFFD',
			'\uFEFF',
			'\r',
			'\r\n',
			'\n',
			'\u{1F600}',
		];
		const keys = await Promise.all(texts.map((t) => textKey(files(t))));
		expect(new Set(keys).size).toBe(texts.length);
	});
});

describe('lookup (A4)', () => {
	const cacheOn = (factory: IDBFactory) =>
		createScheduleCache({ factory, identity: IDENTITY, now: () => NOW, timeoutMs: 5_000 });

	it('answers its own request, whatever the key order of files', async () => {
		await fc.assert(
			fc.asyncProperty(input, async (i) => {
				const cache = cacheOn(await stored(i));
				expect(await cache.lookup(PLAN, request(i))).not.toBeNull();
				expect(await cache.lookup(PLAN, request(reordered(i)))).not.toBeNull();
			}),
			{ ...SEED, numRuns: Math.ceil(RUNS / 2) },
		);
	});

	it('answers null for any mutated request after writing the original', async () => {
		await fc.assert(
			fc.asyncProperty(input, mutation, fc.nat(), async (i, name, pick) => {
				const m = MUTATIONS[name]?.(i, pick);
				fc.pre(m !== null && m !== undefined);
				const cache = cacheOn(await stored(i));
				expect(await cache.lookup(PLAN, request(m!))).toBeNull();
			}),
			{ ...SEED, numRuns: RUNS },
		);
	});

	it('answers null under another plan id', async () => {
		await fc.assert(
			fc.asyncProperty(input, async (i) => {
				const cache = cacheOn(await stored(i));
				expect(await cache.lookup('other-plan' as WorkspaceId, request(i))).toBeNull();
			}),
			{ ...SEED, numRuns: Math.ceil(RUNS / 4) },
		);
	});
});
