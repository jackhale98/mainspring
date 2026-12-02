// SPDX-License-Identifier: GPL-2.0-or-later
// pages.yml deploys only an engine built on the pinned interpreter (phase-4 T13).
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { engineReleaseProblems } from '../../scripts/ci/engine-release.mjs';
import { readPin } from '../../engine/ruby-wasm/release.mjs';
import { ENGINE_ROLES } from '../../scripts/astro-sw.mjs';

const NOTICES = 'Mainspring engine: licenses and notices\n';
const RELEASE = { sha256: 'a'.repeat(64), version: '2.10.1-no-openssl' };
/** The manifest's interpreter entry (its key spelled once, in astro-sw.mjs). */
const [INTERP] = ENGINE_ROLES;
const manifest = (version: unknown, sha256: unknown = RELEASE.sha256) => ({
	[INTERP]: { sha256 },
	rubyWasm: { package: '@ruby/3.4-wasm-wasi', version },
});

describe('engineReleaseProblems', () => {
	it('accepts the pinned interpreter', () => {
		expect(engineReleaseProblems(manifest(RELEASE.version), NOTICES, RELEASE)).toEqual([]);
	});

	it('refuses a custom interpreter by its version suffix or its notices', () => {
		expect(engineReleaseProblems(manifest('2.10.1+no-openssl'), NOTICES, RELEASE)).toEqual([
			'rubyWasm.version is 2.10.1+no-openssl: an engine built on a test interpreter (build-bundle.mjs --ruby-wasm) is not for release',
		]);
		const custom = `NOTE: the interpreter in this build is not the pinned one. Not for release.\n\n${NOTICES}`;
		expect(engineReleaseProblems(manifest(RELEASE.version), custom, RELEASE)).toEqual([
			'NOTICES.txt says the interpreter is not for release',
		]);
	});

	it('refuses any interpreter but the pinned one, whatever its label', () => {
		// The stock binary of @ruby/3.4-wasm-wasi (it links OpenSSL), labelled as it used to be.
		expect(engineReleaseProblems(manifest('2.10.1', 'b'.repeat(64)), NOTICES, RELEASE)).toEqual([
			'rubyWasm.version is 2.10.1, but the pinned interpreter is 2.10.1-no-openssl',
			`the interpreter's sha256 is ${'b'.repeat(64)}, not the pinned one's ${RELEASE.sha256} (engine/ruby-wasm/release/pin.json)`,
		]);
		expect(
			engineReleaseProblems(manifest(RELEASE.version, 'b'.repeat(64)), NOTICES, RELEASE),
		).toHaveLength(1);
	});

	it('refuses a manifest without a version, or an engine without its notices', () => {
		expect(
			engineReleaseProblems({ [INTERP]: { sha256: RELEASE.sha256 } }, NOTICES, RELEASE),
		).toEqual(['manifest.json has no rubyWasm.version']);
		expect(engineReleaseProblems(manifest(''), NOTICES, RELEASE)).toEqual([
			'manifest.json has no rubyWasm.version',
		]);
		expect(engineReleaseProblems(manifest(RELEASE.version), null, RELEASE)).toEqual([
			'NOTICES.txt is missing next to manifest.json',
		]);
	});
});

describe('the command', () => {
	const dir = mkdtempSync(join(tmpdir(), 'engine-release-'));
	afterAll(() => rmSync(dir, { recursive: true, force: true }));
	const pin = readPin();
	const site = (name: string, m: unknown) => {
		const engine = join(dir, name, 'engine');
		mkdirSync(engine, { recursive: true });
		writeFileSync(join(engine, 'manifest.json'), JSON.stringify(m));
		writeFileSync(join(engine, 'NOTICES.txt'), NOTICES);
		return join(engine, 'manifest.json');
	};
	const run = (file: string) =>
		spawnSync(process.execPath, ['scripts/ci/engine-release.mjs', file], { encoding: 'utf8' });

	it('exits 0 for an engine on the pinned interpreter and 1 for any other', () => {
		expect(run(site('release', manifest(pin.version, pin.sha256))).status).toBe(0);
		const r = run(site('test', manifest('2.10.1+no-openssl', pin.sha256)));
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('must not be deployed');
		expect(run(site('stock', manifest('2.10.1', 'c'.repeat(64)))).status).toBe(1);
	});
});
