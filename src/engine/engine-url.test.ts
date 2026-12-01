// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { engineAssetUrl, engineDirUrl, engineManifestUrl } from './engine-url.ts';

const WORKER = 'https://example.test/mainspring/_astro/worker.abc123.js';

describe('engineDirUrl', () => {
	it('puts the engine at /engine/ for the root base', () => {
		expect(engineDirUrl('/', 'http://localhost:4321/_astro/worker.abc123.js').href).toBe(
			'http://localhost:4321/engine/',
		);
	});

	it('puts the engine under a project base path', () => {
		expect(engineDirUrl('/mainspring/', WORKER).href).toBe('https://example.test/mainspring/engine/');
	});

	it('accepts a base without its trailing slash', () => {
		expect(engineDirUrl('/mainspring', WORKER).href).toBe('https://example.test/mainspring/engine/');
	});

	it('does not depend on where the worker script itself is served', () => {
		// `astro dev` serves the worker from its source path.
		const dev = 'http://localhost:4321/mainspring/src/engine/worker.ts?worker_file&type=module';
		expect(engineDirUrl('/mainspring/', dev).href).toBe('http://localhost:4321/mainspring/engine/');
	});

	it('resolves the asset names of the manifest inside the directory', () => {
		const dir = engineDirUrl('/mainspring/', WORKER);
		expect(new URL('manifest.json', dir).pathname).toBe('/mainspring/engine/manifest.json');
	});
});

describe('engineManifestUrl', () => {
	it('names the build that asks, and the assets still resolve beside it', () => {
		const url = engineManifestUrl(engineDirUrl('/mainspring/', WORKER), '3f2a91bc-202611131402');
		expect(url.href).toBe(
			'https://example.test/mainspring/engine/manifest.json?build=3f2a91bc-202611131402',
		);
		expect(new URL('ruby.4b814fc9d135.wasm.gz', url).href).toBe(
			'https://example.test/mainspring/engine/ruby.4b814fc9d135.wasm.gz',
		);
	});
});

describe('engineAssetUrl', () => {
	const dir = engineDirUrl('/mainspring/', WORKER);

	it('names an asset beside the manifest', () => {
		expect(engineAssetUrl(dir, 'ruby.4b814fc9d135.wasm.gz').href).toBe(
			'https://example.test/mainspring/engine/ruby.4b814fc9d135.wasm.gz',
		);
	});

	it('marks the second fetch after a failed check, keeping the path', () => {
		const url = engineAssetUrl(dir, 'ruby.4b814fc9d135.wasm.gz', true);
		expect(url.pathname).toBe('/mainspring/engine/ruby.4b814fc9d135.wasm.gz');
		expect(url.search).toBe('?recheck=1');
	});
});

