// SPDX-License-Identifier: GPL-2.0-or-later
// The service worker's decisions (phase-4.md 9.1, 13.1 "SW logic"): the fetch rules as a pure
// function from a request to a strategy, the caches and engine entries an activate deletes, and the
// status it reports. sw.ts does only the I/O around these.
import { describe, expect, it } from 'vitest';
import { appCacheName, ENGINE_CACHE } from './messages';
import {
	appKeys,
	engineState,
	expectedEngineSha,
	hash12,
	missing,
	route,
	routeTable,
	staleCaches,
	staleEngineEntries,
	type Precache,
	type RouteRequest,
} from './precache';

const ORIGIN = 'https://jackhale98.github.io';

function precache(base: string): Precache {
	return {
		build: '3f2a91bc-202611131402',
		base,
		hashed: [`${base}_astro/App.wsZCr6Bm.js`, `${base}_astro/inter-latin.Dx4kXJAl.woff2`],
		checked: [
			[base, 'a'.repeat(64)],
			[`${base}app/`, 'b'.repeat(64)],
			[`${base}manifest.webmanifest`, 'c'.repeat(64)],
			[`${base}engine/manifest.json`, 'd'.repeat(64)],
			[`${base}icons/icon-192.png`, 'e'.repeat(64)],
		],
		engine: [
			{
				role: 'ruby',
				url: `${base}engine/ruby.4b814fc9d135.wasm.gz`,
				sha256: '1'.repeat(64),
				rawSha256: '2'.repeat(64),
				bytes: 9,
			},
			{
				role: 'bundle',
				url: `${base}engine/tj-bundle.8cbf15e0a41a.json.gz`,
				sha256: '3'.repeat(64),
				rawSha256: '4'.repeat(64),
				bytes: 4,
			},
			{
				role: 'docs',
				url: `${base}engine/tj-docs.951e36ef993e.json.gz`,
				sha256: '5'.repeat(64),
				rawSha256: '6'.repeat(64),
				bytes: 3,
			},
		],
		bytes: { app: 10, engine: 16 },
	};
}

const get = (path: string, o: Partial<RouteRequest> = {}): RouteRequest => ({
	url: path.startsWith('http') ? path : ORIGIN + path,
	method: 'GET',
	mode: 'cors',
	cache: 'default',
	...o,
});
const nav = (path: string): RouteRequest => get(path, { mode: 'navigate' });

describe.each(['/', '/mainspring/'])('route under base %s', (base) => {
	const t = routeTable(precache(base), ORIGIN);

	it('opens the cached shell for the start URL and deep links, the search ignored', () => {
		for (const p of ['app/', 'app', 'app/index.html', 'app?sample=ui-basic', 'app/?hooks=edits']) {
			expect(route(nav(base + p), t), p).toEqual({ kind: 'page', key: `${base}app/` });
		}
		expect(route(nav(base), t)).toEqual({ kind: 'page', key: base });
		expect(route(nav(`${base}index.html`), t)).toEqual({ kind: 'page', key: base });
	});

	it('leaves navigations to anything that is not a page of the build to the network', () => {
		for (const p of ['dev/engine', 'app/other', 'nope/', 'version.json']) {
			expect(route(nav(base + p), t), p).toEqual({ kind: 'pass' });
		}
	});

	it('serves this build’s files cache-first, the engine manifest included', () => {
		for (const p of [
			'_astro/App.wsZCr6Bm.js',
			'_astro/inter-latin.Dx4kXJAl.woff2',
			'engine/manifest.json',
			'icons/icon-192.png',
		]) {
			expect(route(get(base + p), t), p).toEqual({ kind: 'app', key: base + p });
		}
		// The engine worker revalidates the manifest; the page still boots its own build's engine.
		expect(route(get(`${base}engine/manifest.json`, { cache: 'no-cache' }), t).kind).toBe('app');
	});

	it('serves engine assets cache-first, and from the network after a failed check', () => {
		const ruby = `${base}engine/ruby.4b814fc9d135.wasm.gz`;
		expect(route(get(ruby), t)).toEqual({ kind: 'engine', key: ruby, fresh: false });
		expect(route(get(ruby, { cache: 'reload' }), t)).toEqual({
			kind: 'engine',
			key: ruby,
			fresh: true,
		});
		// Another build's engine file still goes through the engine cache (and the network).
		const other = `${base}engine/ruby.000000000000.wasm.gz`;
		expect(route(get(other), t)).toEqual({ kind: 'engine', key: other, fresh: false });
	});

	it('asks the network first for the web manifest', () => {
		expect(route(get(`${base}manifest.webmanifest`), t)).toEqual({
			kind: 'network-first',
			key: `${base}manifest.webmanifest`,
		});
	});

	it('never touches version.json, sw.js, other files, other methods or other origins', () => {
		const pass = { kind: 'pass' };
		expect(route(get(`${base}version.json?t=1700000000000`), t)).toEqual(pass);
		expect(route(get(`${base}sw.js`), t)).toEqual(pass);
		expect(route(get(`${base}_astro/not-in-the-build.js`), t)).toEqual(pass);
		expect(route(get(`${base}engine/NOTICES.txt`), t)).toEqual(pass);
		expect(route(get(`${base}app/`), t), 'a page fetched, not navigated').toEqual(pass);
		expect(route(get(`${base}_astro/App.wsZCr6Bm.js`, { method: 'POST' }), t)).toEqual(pass);
		expect(route(get(`${base}_astro/App.wsZCr6Bm.js`, { method: 'HEAD' }), t)).toEqual(pass);
		for (const url of [
			'https://api.github.com/repos/o/r/git/refs/heads/main',
			'https://mainspring-relay.example.workers.dev/device/code',
			`https://cdn.example.com${base}_astro/App.wsZCr6Bm.js`,
		]) {
			expect(route(get(url), t), url).toEqual(pass);
			expect(route({ ...nav('/'), url }, t), url).toEqual(pass);
		}
		expect(route(get('not a url'), t)).toEqual(pass);
	});
});

describe('outside the base', () => {
	it('leaves the rest of the origin alone', () => {
		const t = routeTable(precache('/mainspring/'), ORIGIN);
		expect(route(get('/_astro/App.wsZCr6Bm.js'), t)).toEqual({ kind: 'pass' });
		expect(route(get('/engine/ruby.4b814fc9d135.wasm.gz'), t)).toEqual({ kind: 'pass' });
		expect(route(nav('/app/'), t)).toEqual({ kind: 'pass' });
		expect(route(nav('/other-project/'), t)).toEqual({ kind: 'pass' });
	});
});

describe('versioning (9.1)', () => {
	it('deletes every other build’s app cache and nothing else', () => {
		const p = precache('/');
		const names = [
			appCacheName(p.build),
			appCacheName('00000000-202601010000'),
			appCacheName('dev'),
			ENGINE_CACHE,
			'someone-else',
		];
		expect(staleCaches(names, p.build)).toEqual([
			appCacheName('00000000-202601010000'),
			appCacheName('dev'),
		]);
	});

	it('deletes the engine entries this build does not name', () => {
		const p = precache('/');
		const old = '/engine/ruby.000000000000.wasm.gz';
		const cached = [old, ...p.engine.map((e) => e.url), '/engine/tj-docs.111111111111.json.gz'];
		expect(staleEngineEntries(cached, p)).toEqual([old, '/engine/tj-docs.111111111111.json.gz']);
		expect(
			staleEngineEntries(
				p.engine.map((e) => e.url),
				p,
			),
		).toEqual([]);
	});

	it('is complete only when every key is cached', () => {
		const p = precache('/');
		const keys = appKeys(p);
		expect(keys).toHaveLength(p.hashed.length + p.checked.length);
		expect(missing(keys, keys)).toEqual([]);
		expect(missing(keys, keys.slice(1))).toEqual([keys[0]]);
	});
});

describe('status (6.6 contract notes)', () => {
	it('names the cached engine by the 12-digit hashes of its file names', () => {
		expect(engineState(precache('/mainspring/'))).toEqual({
			ruby: '4b814fc9d135',
			bundle: '8cbf15e0a41a',
			docs: '951e36ef993e',
		});
		const p = precache('/');
		expect(engineState({ ...p, engine: p.engine.filter((e) => e.role !== 'docs') })).toEqual({
			ruby: '4b814fc9d135',
			bundle: '8cbf15e0a41a',
			docs: null,
		});
		expect(engineState({ ...p, engine: [] })).toBeNull();
		expect(hash12('/engine/manifest.json')).toBeNull();
	});

	it('checks an engine asset against the gzip file, or its raw bytes when the server unzipped it', () => {
		const ruby = precache('/').engine[0]!;
		expect(expectedEngineSha(ruby, new Uint8Array([0x1f, 0x8b, 8]))).toBe(ruby.sha256);
		expect(expectedEngineSha(ruby, new Uint8Array([0, 0x61, 0x73, 0x6d]))).toBe(ruby.rawSha256);
	});
});
