// SPDX-License-Identifier: GPL-2.0-or-later
//
// release.mjs - the OpenSSL-free ruby.wasm that the app ships (phase-4 T13; ADR-0020, amendment
// 2026-12-02). engine/build-bundle.mjs builds the engine on it; scripts/ci/engine-release.mjs and
// scripts/ci/licenses.mjs check against it.
//
// engine/ruby-wasm/release/ holds:
//   pin.json             what the binary is: the SHA-256 and size of its uncompressed bytes, the
//                        version the engine manifest records, the ruby-wasm.yml run that built it
//                        (commit, artifact), the hashes of the recipe files it was built from, and
//                        the components linked into it with their licences (SPDX)
//   ruby+stdlib.wasm.gz  the binary, gzip -9 as bundle-lib.mjs writes it (the repo keeps the
//                        compressed form; the hash is of the uncompressed bytes)
//   provenance.json      build.sh's record of that build: inputs, tools, outputs
//   NOTICE.txt           the binary's notices, which build-bundle.mjs copies into NOTICES.txt
// pin-release.mjs writes the first three from a ruby-wasm.yml artifact; NOTICE.txt is edited by
// hand from the sources the recipe pins (README.md, section 4).
//
// The binary is a file in the repo, not a download: `npm ci && npm run build` stays offline and
// reproducible, and CI artifacts expire. ruby-wasm.yml rebuilds it from the recipe and compares
// (compare-release.mjs).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

export const RELEASE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'release');
export const PIN_FILE = 'pin.json';
/** The recipe files whose bytes decide the binary; pin.json records their SHA-256. */
export const RECIPE_FILES = /** @type {const} */ (['build.sh', 'build.rb', 'Gemfile', 'Gemfile.lock', 'inputs.json']);

const HEX64 = /^[0-9a-f]{64}$/;

/**
 * @typedef {{ name: string, version: string, license: string, where: string }} Component
 * @typedef {{
 *   version: string,
 *   rubyWasm: string,
 *   ruby: string,
 *   file: string,
 *   sha256: string,
 *   bytes: number,
 *   built: { workflow: string, run: string, commit: string, artifact: string, artifactDigest: string },
 *   recipe: Record<string, string>,
 *   components: Component[],
 * }} Pin
 */

/**
 * What is wrong with parsed pin.json (empty when nothing is).
 * @param {unknown} pin
 * @returns {string[]}
 */
export function pinProblems(pin) {
	const p = /** @type {Record<string, any>} */ (pin);
	if (!p || typeof p !== 'object' || Array.isArray(p)) return ['pin.json is not an object'];
	const out = [];
	// A release label: never a "+<build>" one, which marks a test interpreter (build-bundle.mjs).
	if (typeof p.version !== 'string' || !/^[0-9A-Za-z.-]+$/.test(p.version)) out.push('version must be a label without "+" or spaces');
	if (typeof p.rubyWasm !== 'string' || !/^\d+\.\d+\.\d+$/.test(p.rubyWasm)) out.push('rubyWasm must be the ruby.wasm version x.y.z');
	if (typeof p.ruby !== 'string' || !/^\d+\.\d+\.\d+$/.test(p.ruby)) out.push('ruby must be the CRuby version x.y.z');
	if (typeof p.file !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9.+_-]*\.wasm\.gz$/.test(p.file)) out.push('file must be a plain *.wasm.gz name');
	if (typeof p.sha256 !== 'string' || !HEX64.test(p.sha256)) out.push('sha256 must be 64 lower-case hex digits');
	if (!Number.isSafeInteger(p.bytes) || p.bytes <= 0) out.push('bytes must be a positive integer');
	const b = p.built;
	if (!b || typeof b !== 'object') out.push('built is missing');
	else {
		for (const k of ['workflow', 'run', 'artifact']) if (typeof b[k] !== 'string' || !b[k]) out.push(`built.${k} is missing`);
		if (typeof b.commit !== 'string' || !/^[0-9a-f]{40}$/.test(b.commit)) out.push('built.commit must be a full commit hash');
		if (typeof b.artifactDigest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(b.artifactDigest)) out.push('built.artifactDigest must be sha256:<hex>');
	}
	const r = p.recipe;
	if (!r || typeof r !== 'object') out.push('recipe is missing');
	else for (const f of RECIPE_FILES) if (typeof r[f] !== 'string' || !HEX64.test(r[f])) out.push(`recipe.${f} must be a SHA-256`);
	if (!Array.isArray(p.components) || p.components.length === 0) out.push('components must list what the binary links');
	else {
		p.components.forEach((/** @type {any} */ c, /** @type {number} */ i) => {
			for (const k of ['name', 'version', 'license', 'where']) {
				if (typeof c?.[k] !== 'string' || !c[k]) out.push(`components[${i}].${k} is missing`);
			}
		});
	}
	return out;
}

/**
 * What is wrong with `raw` as the pinned binary (empty when it is the one).
 * @param {Uint8Array} raw the uncompressed bytes
 * @param {Pick<Pin, 'sha256' | 'bytes'>} pin
 * @returns {string[]}
 */
export function binaryProblems(raw, pin) {
	const out = [];
	if (raw.length !== pin.bytes) out.push(`${raw.length} bytes, pin.json says ${pin.bytes}`);
	const sha = createHash('sha256').update(raw).digest('hex');
	if (sha !== pin.sha256) out.push(`sha256 ${sha}, pin.json says ${pin.sha256}`);
	return out;
}

/**
 * pin.json of `dir`, checked.
 * @param {string} [dir]
 * @returns {Pin}
 */
export function readPin(dir = RELEASE_DIR) {
	const pin = JSON.parse(fs.readFileSync(path.join(dir, PIN_FILE), 'utf8'));
	const problems = pinProblems(pin);
	if (problems.length) throw new Error(`${path.join(dir, PIN_FILE)}: ${problems.join('; ')}`);
	return pin;
}

/**
 * The pinned binary's uncompressed bytes and its pin. Throws unless the bytes are the ones
 * pin.json names.
 * @param {string} [dir]
 * @returns {{ pin: Pin, raw: Uint8Array }}
 */
export function readReleaseBinary(dir = RELEASE_DIR) {
	const pin = readPin(dir);
	const file = path.join(dir, pin.file);
	const raw = new Uint8Array(gunzipSync(fs.readFileSync(file)));
	const problems = binaryProblems(raw, pin);
	if (problems.length) throw new Error(`${file} is not the pinned interpreter: ${problems.join('; ')}`);
	return { pin, raw };
}

/**
 * SHA-256 of each recipe file in `recipeDir` (engine/ruby-wasm), as pin.json's `recipe` records.
 * @param {string} [recipeDir]
 * @returns {Record<string, string>}
 */
export function recipeHashes(recipeDir = path.dirname(RELEASE_DIR)) {
	return Object.fromEntries(
		RECIPE_FILES.map((f) => [f, createHash('sha256').update(fs.readFileSync(path.join(recipeDir, f))).digest('hex')]),
	);
}
