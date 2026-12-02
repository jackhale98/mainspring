#!/usr/bin/env node
// SPDX-License-Identifier: GPL-2.0-or-later
//
// pin-release.mjs - make a ruby-wasm.yml build the interpreter the app ships (phase-4 T13).
//
//   node engine/ruby-wasm/pin-release.mjs --artifact <dir> --run <url> --commit <sha>
//        --artifact-digest sha256:<hex> [--version <label>]
//
// <dir> is the unzipped `ruby-wasm-no-openssl` artifact of a ruby-wasm.yml run (it holds
// engine/ruby-wasm/out/ruby+stdlib.wasm and provenance.json); --run is that run's URL, --commit the
// commit it built, --artifact-digest the artifact's digest as the Actions API lists it. Before it
// writes anything it checks that:
// - the binary has none of check-binary.mjs's OpenSSL markers;
// - provenance.json describes this binary (its sha256 and size), a wasi-sdk build with wasi-vfs,
//   and inputs whose sha256 equal inputs.json's pins;
// - the recipe files (release.mjs RECIPE_FILES) at --commit are byte for byte the ones in this
//   checkout, so the pin's recipe hashes are those of the files that built it.
// It then writes release/ruby+stdlib.wasm.gz (gzip -9, as bundle-lib.mjs writes engine assets),
// release/provenance.json (as the build wrote it) and pin.json, keeping pin.json's components.
// Check NOTICE.txt and the components by hand when the inputs changed (README.md, section 4).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipDeterministic } from '../bundle-lib.mjs';
import { inspectBuffer, problems as opensslProblems } from './check-binary.mjs';
import { PIN_FILE, RECIPE_FILES, RELEASE_DIR, binaryProblems, pinProblems, recipeHashes } from './release.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const sha256 = (/** @type {Uint8Array} */ b) => createHash('sha256').update(b).digest('hex');

const { values } = parseArgs({
	options: {
		artifact: { type: 'string' },
		run: { type: 'string' },
		commit: { type: 'string' },
		'artifact-digest': { type: 'string' },
		version: { type: 'string' },
	},
});
for (const k of ['artifact', 'run', 'commit', 'artifact-digest']) {
	if (!values[/** @type {'artifact'} */ (k)]) {
		console.error(`pin-release: --${k} is required`);
		process.exit(2);
	}
}
const artifact = path.resolve(/** @type {string} */ (values.artifact));
const out = path.join(artifact, 'engine', 'ruby-wasm', 'out');
const raw = new Uint8Array(fs.readFileSync(path.join(out, 'ruby+stdlib.wasm')));
const provenance = JSON.parse(fs.readFileSync(path.join(out, 'provenance.json'), 'utf8'));
const inputs = JSON.parse(fs.readFileSync(path.join(HERE, 'inputs.json'), 'utf8')).inputs;
const commit = /** @type {string} */ (values.commit);

/** @type {string[]} */
const problems = [];
problems.push(...opensslProblems(inspectBuffer(Buffer.from(raw)), false));
const recorded = provenance.outputs?.['ruby+stdlib.wasm'];
if (recorded?.sha256 !== sha256(raw) || recorded?.bytes !== raw.length) {
	problems.push('provenance.json does not describe this ruby+stdlib.wasm');
}
if (provenance.toolchain !== 'wasi-sdk' || provenance.vfs !== true) {
	problems.push(`provenance.json: toolchain ${provenance.toolchain}, vfs ${provenance.vfs}; the app ships wasi-sdk with wasi-vfs`);
}
for (const [key, used] of Object.entries(provenance.inputs ?? {})) {
	const pinned = inputs[key]?.sha256;
	if (!pinned || /** @type {any} */ (used).sha256 !== pinned) problems.push(`input ${key}: built from ${/** @type {any} */ (used).sha256}, inputs.json pins ${pinned}`);
}
const here = recipeHashes();
for (const f of RECIPE_FILES) {
	const then = sha256(execFileSync('git', ['-C', REPO, 'show', `${commit}:engine/ruby-wasm/${f}`]));
	if (then !== here[f]) problems.push(`engine/ruby-wasm/${f} differs from ${commit.slice(0, 10)}'s: build again from this recipe`);
}
if (problems.length) {
	console.error(`pin-release: not pinned:\n  ${problems.join('\n  ')}`);
	process.exit(1);
}

const pinPath = path.join(RELEASE_DIR, PIN_FILE);
const old = fs.existsSync(pinPath) ? JSON.parse(fs.readFileSync(pinPath, 'utf8')) : {};
const rubyWasm = old.rubyWasm ?? '2.10.1';
const pin = {
	comment: old.comment ?? 'The interpreter the app ships. See engine/ruby-wasm/release.mjs.',
	version: values.version ?? old.version ?? `${rubyWasm}-no-openssl`,
	rubyWasm,
	ruby: old.ruby ?? '3.4.1',
	file: 'ruby+stdlib.wasm.gz',
	sha256: sha256(raw),
	bytes: raw.length,
	built: {
		workflow: '.github/workflows/ruby-wasm.yml',
		run: values.run,
		commit,
		artifact: 'ruby-wasm-no-openssl',
		artifactDigest: values['artifact-digest'],
	},
	recipe: here,
	components: old.components ?? [],
};
const shape = pinProblems(pin);
if (shape.length) {
	console.error(`pin-release: pin.json would be invalid: ${shape.join('; ')}`);
	process.exit(1);
}
fs.mkdirSync(RELEASE_DIR, { recursive: true });
const gz = gzipDeterministic(raw);
fs.writeFileSync(path.join(RELEASE_DIR, pin.file), gz);
fs.copyFileSync(path.join(out, 'provenance.json'), path.join(RELEASE_DIR, 'provenance.json'));
fs.writeFileSync(pinPath, `${JSON.stringify(pin, null, '\t')}\n`);
if (binaryProblems(raw, pin).length) throw new Error('internal: the pin does not match');
console.log(`pin-release: ${pin.file} ${gz.length} bytes (${raw.length} raw), sha256 ${pin.sha256}, version ${pin.version}`);
