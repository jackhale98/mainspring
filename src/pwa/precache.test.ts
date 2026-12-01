// SPDX-License-Identifier: GPL-2.0-or-later
// The service worker's decisions (phase-4.md 9.1, 13.1 "SW logic"): the fetch rules as a pure
// function from a request to a strategy, the caches and engine entries an activate deletes, and the
// status it reports. sw.ts does only the I/O around these.
import { describe, expect, it } from 'vitest';
import { appCacheName, engineCacheName, RECHECK_PARAM } from './messages';
import {
	appKeys,
	buildTime,
	cacheBuild,
	engineState,
	engineUrls,
	expectedEngineSha,
	hash12,
	isAppPage,
	keptBuilds,
	missing,
	olderThan,
	route,
	routeTable,
	staleCaches,
	staleEngineEntries,
	isQuotaError,
	isWasmType,
	storesUncompressed,
	upgradable,
	WASM_HEADERS,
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
			'icons/icon-192.png',
		]) {
			expect(route(get(base + p), t), p).toEqual({ kind: 'app', key: base + p });
		}
	});

	it('looks for any hashed _astro file in every app cache (a tab still on an older build)', () => {
		const old = `${base}_astro/ResourcesView.ivAoWFEc.js`;
		expect(route(get(old), t)).toEqual({ kind: 'app', key: old });
	});

	it('serves the engine manifest of the build that asks, its own by default', () => {
		const key = `${base}engine/manifest.json`;
		expect(route(get(key, { cache: 'no-cache' }), t)).toEqual({
			kind: 'manifest',
			key,
			build: null,
		});
		expect(route(get(`${key}?build=3f2a91bc-202611131402`), t)).toEqual({
			kind: 'manifest',
			key,
			build: '3f2a91bc-202611131402',
		});
	});

	it('serves engine assets cache-first, and from the network after a failed check', () => {
		const ruby = `${base}engine/ruby.4b814fc9d135.wasm.gz`;
		expect(route(get(ruby), t)).toEqual({ kind: 'engine', key: ruby, fresh: false });
		// The worker's retry after a failed check says so (`?recheck`); the entry keeps its key.
		expect(route(get(`${ruby}?${RECHECK_PARAM}=1`, { cache: 'reload' }), t)).toEqual({
			kind: 'engine',
			key: ruby,
			fresh: true,
		});
		// Chromium gives every worker request `cache: 'reload'` while its cache is off (DevTools,
		// Playwright's routing): that alone stays cache-first (T12).
		for (const cache of ['reload', 'no-cache', 'no-store'])
			expect(route(get(ruby, { cache }), t), cache).toEqual({
				kind: 'engine',
				key: ruby,
				fresh: false,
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

describe('versioning (9.1; review M1, L1)', () => {
	it('keeps this build and the builds of the open windows, and everything while one is unknown', () => {
		const reported = new Map([
			['a', 'new-1'],
			['b', 'old-0'],
		]);
		expect(keptBuilds('new-1', ['a', 'b'], reported)).toEqual(new Set(['new-1', 'old-0']));
		expect(keptBuilds('new-1', ['a'], reported)).toEqual(new Set(['new-1']));
		expect(keptBuilds('new-1', [], reported)).toEqual(new Set(['new-1']));
		expect(keptBuilds('new-1', ['a', 'c'], reported)).toBeNull();
	});

	it('deletes the older app caches of builds not kept, under this base only', () => {
		const NEW = 'abcdef01-202612011200';
		const OLD = 'abcdef00-202611011200';
		const OLDER = '00000000-202001010000';
		const NEWER = 'ffffffff-209912312359';
		const names = [
			appCacheName(NEW, '/'),
			appCacheName(OLD, '/'),
			appCacheName(OLDER, '/'),
			appCacheName(NEWER, '/'),
			appCacheName('dev', '/'),
			appCacheName(OLD, '/mainspring/'),
			appCacheName('x', '/other/'),
			engineCacheName('/'),
			'someone-else',
		];
		expect(staleCaches(names, new Set([NEW, OLD]), '/', NEW)).toEqual([appCacheName(OLDER, '/')]);
		expect(staleCaches(names, new Set([NEW]), '/mainspring/', NEW)).toEqual([
			appCacheName(OLD, '/mainspring/'),
		]);
		// A newer build (one that installs or waits) and a build of unknown age are never deleted.
		expect(staleCaches(names, new Set([OLD]), '/', OLD)).toEqual([appCacheName(OLDER, '/')]);
		expect(cacheBuild(appCacheName('b-1', '/'), '/')).toBe('b-1');
		expect(cacheBuild(appCacheName('b-1', '/mainspring/'), '/')).toBeNull();
		expect(cacheBuild(engineCacheName('/'), '/')).toBeNull();
	});

	it('orders builds by the minute that ends their id (re-review B1)', () => {
		expect(buildTime('3f2a91bc-202611131402')).toBe('202611131402');
		expect(buildTime('unknown-202611131402')).toBe('202611131402');
		expect(buildTime('dev')).toBeNull();
		expect(olderThan('a-202611131402', 'b-202611131403')).toBe(true);
		expect(olderThan('b-202611131403', 'a-202611131402')).toBe(false);
		expect(olderThan('a-202611131402', 'b-202611131402')).toBe(false);
		expect(olderThan('dev', 'b-202611131403')).toBe(false);
	});

	it('counts only app pages under this base as windows that say a build (re-review L1)', () => {
		expect(isAppPage('/app/', '/')).toBe(true);
		expect(isAppPage('/app', '/')).toBe(true);
		expect(isAppPage('/mainspring/app/', '/mainspring/')).toBe(true);
		expect(isAppPage('/', '/')).toBe(false);
		expect(isAppPage('/mainspring/', '/mainspring/')).toBe(false);
		expect(isAppPage('/other/app/', '/')).toBe(false);
		expect(isAppPage('/apple/', '/')).toBe(false);
		expect(isAppPage('/dev/engine', '/')).toBe(false);
	});

	it('deletes the engine entries under this base that no kept build names', () => {
		const p = precache('/mainspring/');
		const old = '/mainspring/engine/ruby.000000000000.wasm.gz';
		const elsewhere = '/engine/ruby.000000000000.wasm.gz';
		const named = new Set(p.engine.map((e) => e.url));
		const cached = [old, elsewhere, ...named];
		expect(staleEngineEntries(cached, named, '/mainspring/')).toEqual([old]);
		expect(staleEngineEntries(cached, new Set([...named, old]), '/mainspring/')).toEqual([]);
	});

	it('reads what a kept build’s engine manifest names', () => {
		const m = {
			schemaVersion: 1,
			ruby: { path: 'ruby.000000000000.wasm.gz' },
			bundle: { path: 'tj-bundle.111111111111.json.gz' },
		};
		expect(engineUrls(m, '/m/')).toEqual([
			'/m/engine/ruby.000000000000.wasm.gz',
			'/m/engine/tj-bundle.111111111111.json.gz',
		]);
		expect(engineUrls({ ...m, docs: { path: 'tj-docs.222222222222.json.gz' } }, '/')).toHaveLength(
			3,
		);
		expect(engineUrls({ ruby: m.ruby }, '/')).toBeNull();
		expect(engineUrls(null, '/')).toBeNull();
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

describe('the uncompressed ruby.wasm (phase-4.md 9.3)', () => {
	it('keeps only the interpreter uncompressed, typed so that compileStreaming takes it', () => {
		expect(storesUncompressed({ role: 'ruby' })).toBe(true);
		expect(storesUncompressed({ role: 'bundle' })).toBe(false);
		expect(storesUncompressed({ role: 'docs' })).toBe(false);
		expect(new Headers(WASM_HEADERS).get('content-type')).toBe('application/wasm');
		expect(isWasmType(new Headers(WASM_HEADERS).get('content-type'))).toBe(true);
	});

	it('tells the wasm content type, whatever its case and parameters', () => {
		expect(isWasmType('application/wasm')).toBe(true);
		expect(isWasmType('Application/WASM; charset=binary')).toBe(true);
		expect(isWasmType('application/gzip')).toBe(false);
		expect(isWasmType('application/octet-stream')).toBe(false);
		expect(isWasmType(null)).toBe(false);
	});

	it('puts in again the ruby.wasm an older build kept as published, and nothing else', () => {
		expect(upgradable({ role: 'ruby' }, 'application/gzip')).toBe(true);
		expect(upgradable({ role: 'ruby' }, null)).toBe(true);
		expect(upgradable({ role: 'ruby' }, 'application/wasm')).toBe(false);
		expect(upgradable({ role: 'bundle' }, 'application/gzip')).toBe(false);
		expect(upgradable({ role: 'docs' }, null)).toBe(false);
	});

	it('tells a write over the quota from any other failure', () => {
		expect(isQuotaError(new DOMException('over', 'QuotaExceededError'))).toBe(true);
		expect(isQuotaError({ name: 'QuotaExceededError' })).toBe(true);
		expect(isQuotaError(new DOMException('gone', 'InvalidStateError'))).toBe(false);
		expect(isQuotaError(new TypeError('network'))).toBe(false);
		expect(isQuotaError(null)).toBe(false);
		expect(isQuotaError('QuotaExceededError')).toBe(false);
	});
});
