// SPDX-License-Identifier: GPL-2.0-or-later
// The precache list builder and the service worker script it emits (scripts/astro-sw.mjs;
// phase-4.md 9.1, 13.1 "Precache list generation (every dist file, base path)"). The engine's
// assets are named by the builder's own roles (`ENGINE_ROLES`): the interpreter, the TaskJuggler
// files and the keyword docs.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	bundleServiceWorker,
	ENGINE_ROLES,
	NOT_PRECACHED,
	precacheList,
	urlOf,
} from '../../scripts/astro-sw.mjs';

type Role = (typeof ENGINE_ROLES)[number];
const [INTERP, FILES, DOCS] = ENGINE_ROLES;

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const RAW: Record<Role, Buffer> = {
	[INTERP]: Buffer.from('\0asm interp'),
	[FILES]: Buffer.from('{"files":{}}'),
	[DOCS]: Buffer.from('{}'),
};
const GZ = Object.fromEntries(ENGINE_ROLES.map((r) => [r, gzipSync(RAW[r])])) as Record<
	Role,
	Buffer
>;
const NAMES: Record<Role, string> = {
	[INTERP]: 'interp.4b814fc9d135.wasm.gz',
	[FILES]: 'tj-files.8cbf15e0a41a.json.gz',
	[DOCS]: 'tj-docs.951e36ef993e.json.gz',
};

let dir = '';

function put(rel: string, body: Buffer | string): void {
	const file = path.join(dir, rel);
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, body);
}

function manifest(o: { docs?: boolean } = {}): string {
	const ref = (k: Role) => ({
		path: NAMES[k],
		sha256: sha(RAW[k]),
		bytes: GZ[k].length,
		rawBytes: RAW[k].length,
	});
	return JSON.stringify({
		schemaVersion: 1,
		[INTERP]: ref(INTERP),
		[FILES]: ref(FILES),
		...(o.docs === false ? {} : { [DOCS]: ref(DOCS) }),
	});
}

beforeAll(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'astro-sw-'));
	put('index.html', '<!doctype html><title>home</title>');
	put('app/index.html', '<!doctype html><title>app</title>');
	put('dev/engine/index.html', 'dev');
	put('_astro/App.wsZCr6Bm.js', 'export{}');
	put('_astro/inter-latin.Dx4kXJAl.woff2', 'font');
	put('favicon.svg', '<svg/>');
	put('icons/icon-192.png', 'png');
	put('manifest.webmanifest', '{}');
	put('fonts/NOTICES.txt', 'ofl');
	put('engine/NOTICES.txt', 'notices');
	put('engine/manifest.json', manifest());
	for (const k of ENGINE_ROLES) put(`engine/${NAMES[k]}`, GZ[k]);
	// Left from an older engine build: the manifest does not name it.
	put('engine/interp.000000000000.wasm.gz', 'old');
	put('version.json', '{"id":"b"}');
	put('sw.js', 'old worker');
	// The host's headers (scripts/astro-csp.mjs): Cloudflare reads it and never serves it.
	put('_headers', '/*\n  X-Content-Type-Options: nosniff\n');
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('urlOf', () => {
	it('keys pages by their URL ending in a slash, under the base', () => {
		expect(urlOf('/', 'index.html')).toBe('/');
		expect(urlOf('/mainspring/', 'index.html')).toBe('/mainspring/');
		expect(urlOf('/mainspring/', 'app/index.html')).toBe('/mainspring/app/');
		expect(urlOf('/mainspring/', '_astro/a b.js')).toBe('/mainspring/_astro/a%20b.js');
		expect(urlOf('/', 'notes/index.html.txt')).toBe('/notes/index.html.txt');
	});
});

describe.each(['/', '/mainspring/'])('precacheList under %s', (base) => {
	it('lists every file of the build but sw.js, version.json and _headers, with the base in every URL', () => {
		const { precache: p, skipped } = precacheList(dir, base, '3f2a91bc-202611131402');
		expect(p.build).toBe('3f2a91bc-202611131402');
		expect(p.base).toBe(base);
		expect(p.hashed).toEqual([
			`${base}_astro/App.wsZCr6Bm.js`,
			`${base}_astro/inter-latin.Dx4kXJAl.woff2`,
		]);
		expect(p.checked.map(([u]) => u).sort()).toEqual(
			[
				base,
				`${base}app/`,
				`${base}dev/engine/`,
				`${base}engine/NOTICES.txt`,
				`${base}engine/manifest.json`,
				`${base}favicon.svg`,
				`${base}fonts/NOTICES.txt`,
				`${base}icons/icon-192.png`,
				`${base}manifest.webmanifest`,
			].sort(),
		);
		const all = [...p.hashed, ...p.checked.map(([u]) => u), ...p.engine.map((e) => e.url)];
		expect(all.every((u) => u.startsWith(base))).toBe(true);
		for (const name of NOT_PRECACHED) expect(all).not.toContain(base + name);
		expect(skipped).toEqual(['engine/interp.000000000000.wasm.gz']);
	});

	it('checks the files without a hash in their name by their SHA-256', () => {
		const { precache: p } = precacheList(dir, base, 'b');
		const shaOf = new Map(p.checked);
		expect(shaOf.get(`${base}app/`)).toBe(sha('<!doctype html><title>app</title>'));
		expect(shaOf.get(`${base}engine/manifest.json`)).toBe(sha(manifest()));
	});

	it('puts the engine assets the manifest names in the engine cache, by both hashes', () => {
		const { precache: p } = precacheList(dir, base, 'b');
		expect(p.engine).toEqual(
			ENGINE_ROLES.map((role) => ({
				role,
				url: `${base}engine/${NAMES[role]}`,
				sha256: sha(GZ[role]),
				rawSha256: sha(RAW[role]),
				bytes: GZ[role].length,
			})),
		);
		expect(p.bytes.engine).toBe(GZ[INTERP].length + GZ[FILES].length + GZ[DOCS].length);
		expect(p.bytes.app).toBeGreaterThan(0);
	});
});

describe('engine manifests', () => {
	it('takes a manifest without docs (before ADR-0017)', () => {
		put('engine/manifest.json', manifest({ docs: false }));
		try {
			const { precache: p, skipped } = precacheList(dir, '/', 'b');
			expect(p.engine.map((e) => e.role)).toEqual([INTERP, FILES]);
			expect(skipped).toContain(`engine/${NAMES[DOCS]}`);
		} finally {
			put('engine/manifest.json', manifest());
		}
	});

	it('fails a build whose engine manifest names a file that is not there', () => {
		const other = mkdtempSync(path.join(tmpdir(), 'astro-sw-'));
		try {
			mkdirSync(path.join(other, 'engine'));
			writeFileSync(path.join(other, 'engine/manifest.json'), manifest());
			expect(() => precacheList(other, '/', 'b')).toThrow(/names engine\/interp\./);
		} finally {
			rmSync(other, { recursive: true, force: true });
		}
	});
});

describe('bundleServiceWorker', () => {
	it('bakes the list into one classic script with no imports', async () => {
		const { precache: p } = precacheList(dir, '/mainspring/', 'b-1');
		const code = await bundleServiceWorker(process.cwd(), p);
		expect(code).not.toMatch(/^\s*(import|export)\b/m);
		expect(code).not.toMatch(/\beval\(|new Function\(/);
		// The minifier writes the list as an object literal: its strings are all there.
		for (const s of [
			'b-1',
			...p.hashed,
			...p.checked.flat(),
			...p.engine.flatMap((e) => [e.url, e.sha256, e.rawSha256]),
		]) {
			expect(code).toContain(s);
		}
		expect(code).not.toContain('__SW_PRECACHE__');
	}, 60_000);
});
