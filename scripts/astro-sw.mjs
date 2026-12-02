// SPDX-License-Identifier: GPL-2.0-or-later
// @ts-check
// Astro integration for the service worker (phase-4.md 9.1; ADR-0020 #4; ADR-0006). After each
// build it makes the precache list of that exact build from the output directory, then bundles
// src/pwa/sw.ts with the list baked in (`__SW_PRECACHE__`) into `<out>/sw.js`. Nothing else is
// generated and no runtime dependency is added (Vite, which Astro builds with, bundles it).
//
// The list (src/pwa/precache.ts `Precache`): every file of the build except sw.js, version.json
// and _headers, with the base path in every URL. `_astro/` files carry their content hash in their
// name and are cached as fetched; every other file (the pages, keyed by their URL ending in a
// slash; icons; the web manifest; the engine manifest.json; the notices) is checked against its
// SHA-256 when cached. The engine assets that public/engine/manifest.json names go to the engine
// cache with the SHA-256 of the published file and of its uncompressed bytes. A hashed engine file
// the manifest does not name (left from an older engine build) is not precached.
//
// It needs the build's id, which scripts/astro-build-id.mjs writes to version.json in its own
// `astro:build:done`: list this integration after that one.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/** @typedef {import('../src/pwa/precache').Precache} Precache */
/** @typedef {import('../src/pwa/precache').EngineEntry} EngineEntry */

/**
 * Top-level files of the build that are never precached. `_headers` is the host's configuration
 * (scripts/astro-csp.mjs): Cloudflare reads it and does not serve it.
 */
export const NOT_PRECACHED = new Set(['sw.js', 'version.json', '_headers']);
/** A hashed engine file name, as engine/build-bundle.mjs writes them. */
const ENGINE_FILE = /^engine\/[A-Za-z0-9_-]+\.[0-9a-f]{12}\.[A-Za-z0-9.]+$/;
/** The engine manifest's assets, in order (engine/build-bundle.mjs; docs since ADR-0017). */
export const ENGINE_ROLES = /** @type {const} */ (['ruby', 'bundle', 'docs']);

/** @param {Uint8Array} b */
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/** Every file under `dir`, as sorted POSIX paths relative to it. @param {string} dir */
export function listFiles(dir) {
	/** @type {string[]} */
	const out = [];
	/** @param {string} rel */
	const walk = (rel) => {
		for (const e of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
			const p = rel === '' ? e.name : `${rel}/${e.name}`;
			if (e.isDirectory()) walk(p);
			else out.push(p);
		}
	};
	walk('');
	return out.sort();
}

/**
 * The URL path of a built file under `base`: a page `x/index.html` is `<base>x/`.
 * @param {string} base @param {string} rel
 */
export function urlOf(base, rel) {
	const page = rel === 'index.html' ? '' : rel.endsWith('/index.html') ? rel.slice(0, -10) : null;
	const p = page ?? rel;
	return base + p.split('/').map(encodeURIComponent).join('/');
}

/**
 * The precache list of the build in `dir` (module comment).
 * @param {string} dir the build output
 * @param {string} base with both slashes
 * @param {string} build the build id (ADR-0012)
 * @returns {{ precache: Precache, skipped: string[] }}
 */
export function precacheList(dir, base, build) {
	const read = (/** @type {string} */ rel) => readFileSync(path.join(dir, rel));
	/** @type {Map<string, { role: EngineEntry['role'], rawSha256: string }>} */
	const named = new Map();
	const files = listFiles(dir);
	if (files.includes('engine/manifest.json')) {
		const m = JSON.parse(read('engine/manifest.json').toString('utf8'));
		for (const role of ENGINE_ROLES) {
			const ref = m[role];
			if (ref === undefined && role === 'docs') continue;
			if (typeof ref?.path !== 'string' || typeof ref.sha256 !== 'string') {
				throw new Error(`astro-sw: engine/manifest.json has no ${role} asset`);
			}
			named.set(`engine/${ref.path}`, { role, rawSha256: ref.sha256 });
		}
	}
	/** @type {string[]} */
	const hashed = [];
	/** @type {[string, string][]} */
	const checked = [];
	/** @type {EngineEntry[]} */
	const engine = [];
	/** @type {string[]} */
	const skipped = [];
	const bytes = { app: 0, engine: 0 };
	for (const rel of files) {
		if (NOT_PRECACHED.has(rel)) continue;
		const asset = named.get(rel);
		if (asset) {
			const b = read(rel);
			engine.push({ ...asset, url: urlOf(base, rel), sha256: sha256(b), bytes: b.length });
			bytes.engine += b.length;
			continue;
		}
		if (ENGINE_FILE.test(rel)) {
			skipped.push(rel);
			continue;
		}
		const b = read(rel);
		bytes.app += b.length;
		if (rel.startsWith('_astro/')) hashed.push(urlOf(base, rel));
		else checked.push([urlOf(base, rel), sha256(b)]);
	}
	engine.sort((a, b) => ENGINE_ROLES.indexOf(a.role) - ENGINE_ROLES.indexOf(b.role));
	for (const rel of named.keys()) {
		if (!files.includes(rel))
			throw new Error(`astro-sw: the engine manifest names ${rel}, which is not in the build`);
	}
	return { precache: { build, base, hashed, checked, engine, bytes }, skipped };
}

/**
 * Bundles src/pwa/sw.ts with `precache` baked in; returns the script.
 * @param {string} root the repository @param {Precache} precache
 */
export async function bundleServiceWorker(root, precache) {
	const { build } = await import('vite');
	const out = await build({
		configFile: false,
		root,
		logLevel: 'warn',
		publicDir: false,
		define: { __SW_PRECACHE__: JSON.stringify(precache) },
		build: {
			write: false,
			minify: true,
			emptyOutDir: false,
			copyPublicDir: false,
			lib: {
				entry: path.join(root, 'src/pwa/sw.ts'),
				formats: ['iife'],
				name: 'mainspringServiceWorker',
				fileName: () => 'sw.js',
			},
		},
	});
	const result = Array.isArray(out) ? out[0] : out;
	const chunk = result && 'output' in result ? result.output.find((o) => o.type === 'chunk') : null;
	if (!chunk || chunk.type !== 'chunk') throw new Error('astro-sw: the bundle has no script');
	return chunk.code;
}

/** @returns {import('astro').AstroIntegration} */
export function serviceWorker() {
	let base = '/';
	let root = process.cwd();
	return {
		name: 'mainspring-sw',
		hooks: {
			'astro:config:done': ({ config }) => {
				base = config.base.endsWith('/') ? config.base : `${config.base}/`;
				root = fileURLToPath(config.root);
			},
			'astro:build:done': async ({ dir, logger }) => {
				const out = fileURLToPath(dir);
				const { id } = JSON.parse(readFileSync(path.join(out, 'version.json'), 'utf8'));
				const { precache, skipped } = precacheList(out, base, id);
				const code = await bundleServiceWorker(root, precache);
				writeFileSync(path.join(out, 'sw.js'), code);
				const files = precache.hashed.length + precache.checked.length + precache.engine.length;
				const mb = (/** @type {number} */ n) => (n / 1e6).toFixed(2);
				logger.info(
					`sw.js ${code.length} bytes (${gzipSync(code).length} gzip): ${files} files, ` +
						`app ${mb(precache.bytes.app)} MB, engine ${mb(precache.bytes.engine)} MB`,
				);
				if (skipped.length > 0)
					logger.warn(`not precached (no engine manifest names them): ${skipped.join(', ')}`);
			},
		},
	};
}
