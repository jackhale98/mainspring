// SPDX-License-Identifier: GPL-2.0-or-later
// engine-release.mjs - deploy only an engine built on the pinned interpreter (phase-4 T13).
//
//   node scripts/ci/engine-release.mjs <site>/engine/manifest.json
//
// The app ships the OpenSSL-free ruby.wasm pinned in engine/ruby-wasm/release/ (pin.json: its
// SHA-256 and the version the manifest records). engine/build-bundle.mjs --ruby-wasm (or
// MAINSPRING_RUBY_WASM) builds the engine on another binary, for checks such as
// .github/workflows/ruby-wasm.yml or a comparison with the stock binary of @ruby/3.4-wasm-wasi
// (which links OpenSSL). It records that binary's rubyWasm version with a "+<build>" suffix (it
// refuses a label without one) and puts a "Not for release" line in NOTICES.txt. pages.yml runs
// this on the built site before uploading it, so only the pinned interpreter is ever deployed: the
// manifest must name its SHA-256 and version, carry no "+<build>" label, and have NOTICES.txt
// next to it (the engine's licences) without that line.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPin } from '../../engine/ruby-wasm/release.mjs';

/**
 * What stops this engine from being deployed (empty when nothing does).
 * @param {unknown} manifest the parsed manifest.json
 * @param {string | null} notices NOTICES.txt next to it, or null when it is missing
 * @param {{ sha256: string, version: string }} release the pinned interpreter (pin.json)
 * @returns {string[]}
 */
export function engineReleaseProblems(manifest, notices, release) {
	const problems = [];
	const m =
		/** @type {{ rubyWasm?: { version?: unknown }, ruby?: { sha256?: unknown } } | null} */ (
			manifest
		);
	const version = m?.rubyWasm?.version;
	if (typeof version !== 'string' || version === '') {
		problems.push('manifest.json has no rubyWasm.version');
	} else if (version.includes('+')) {
		problems.push(
			`rubyWasm.version is ${version}: an engine built on a test interpreter (build-bundle.mjs --ruby-wasm) is not for release`,
		);
	} else if (version !== release.version) {
		problems.push(
			`rubyWasm.version is ${version}, but the pinned interpreter is ${release.version}`,
		);
	}
	const sha256 = m?.ruby?.sha256;
	if (sha256 !== release.sha256) {
		problems.push(
			`the interpreter's sha256 is ${typeof sha256 === 'string' ? sha256 : 'missing'}, not the pinned one's ${release.sha256} (engine/ruby-wasm/release/pin.json)`,
		);
	}
	if (notices === null) problems.push('NOTICES.txt is missing next to manifest.json');
	else if (/not for release/i.test(notices)) {
		problems.push('NOTICES.txt says the interpreter is not for release');
	}
	return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const file = process.argv[2];
	if (!file) {
		console.error('usage: engine-release.mjs <site>/engine/manifest.json');
		process.exit(2);
	}
	const noticesFile = join(dirname(file), 'NOTICES.txt');
	const problems = engineReleaseProblems(
		JSON.parse(readFileSync(file, 'utf8')),
		existsSync(noticesFile) ? readFileSync(noticesFile, 'utf8') : null,
		readPin(),
	);
	if (problems.length) {
		console.error(`engine-release: ${file} must not be deployed:\n  ${problems.join('\n  ')}`);
		process.exit(1);
	}
	console.log(`engine-release: ${file} is a release engine`);
}
