#!/usr/bin/env node
// SPDX-License-Identifier: GPL-2.0-or-later
//
// compare-release.mjs - is a fresh build of the recipe the interpreter the app ships? (phase-4 T13)
//
//   node engine/ruby-wasm/compare-release.mjs <ruby+stdlib.wasm> [--against <file.wasm[.gz]>]
//                                             [--json <file>] [--report-if-recipe-changed]
//
// Compares a binary (ruby-wasm.yml's build) with the pinned one (engine/ruby-wasm/release/, or
// --against). The build is not byte for byte reproducible across machines: wasi-vfs packs the
// standard library by running the interpreter and snapshotting its heap (the data section), and
// the snapshot's layout changes with the order the host lists directories in (two runs of
// ruby-wasm.yml on the same commit gave data sections 2,484 bytes apart; README.md, section 3). So
// it checks what a build decides:
// - every section except the data section, byte for byte (types, imports, functions, tables,
//   globals, exports, elements and the code: the compiled interpreter);
// - the packed file tree: each file under /usr and /bundle with its size and SHA-256, read through
//   the interpreter itself (each binary booted in Node; Ruby's own digest, not OpenSSL).
// Exits 0 when both match ("same interpreter, same files"), 1 otherwise. Identical bytes pass
// without booting anything. --report-if-recipe-changed (ruby-wasm.yml): when the recipe files are
// not the ones the pin records (pin.json `recipe`), a difference is expected, so it is reported as
// a notice to pin the new build (pin-release.mjs) and the exit is 0.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { ConsoleStdout, File, OpenFile, WASI } from '@bjorn3/browser_wasi_shim';
import { RubyVM } from '@ruby/wasm-wasi';
import { RECIPE_FILES, readReleaseBinary, recipeHashes } from './release.mjs';

const sha256 = (/** @type {Uint8Array} */ b) => createHash('sha256').update(b).digest('hex');

/**
 * The top-level sections of a wasm binary, in order: id, custom name and SHA-256 of the contents.
 * @param {Uint8Array} buf
 */
export function sections(buf) {
	if (buf[0] !== 0 || buf[1] !== 0x61 || buf[2] !== 0x73 || buf[3] !== 0x6d) throw new Error('not a wasm binary');
	let p = 8;
	const leb = () => {
		let r = 0;
		let s = 0;
		let b;
		do {
			b = buf[p++];
			r += (b & 0x7f) * 2 ** s;
			s += 7;
		} while (b & 0x80);
		return r;
	};
	/** @type {{ id: number, name: string, bytes: number, sha256: string }[]} */
	const out = [];
	while (p < buf.length) {
		const id = buf[p++];
		const size = leb();
		const start = p;
		let name = '';
		if (id === 0) {
			const n = leb();
			name = new TextDecoder().decode(buf.subarray(p, p + n));
		}
		out.push({ id, name, bytes: size, sha256: sha256(buf.subarray(start, start + size)) });
		p = start + size;
	}
	return out;
}

/**
 * What differs between two binaries outside the data section (empty when nothing does).
 * @param {ReturnType<typeof sections>} a
 * @param {ReturnType<typeof sections>} b
 */
export function sectionDifferences(a, b) {
	const key = (/** @type {{ id: number, name: string }} */ s) => (s.id === 0 ? `custom:${s.name}` : `section ${s.id}`);
	const out = [];
	const ka = a.map(key).join(' ');
	const kb = b.map(key).join(' ');
	if (ka !== kb) return [`section order differs: ${ka} / ${kb}`];
	a.forEach((s, i) => {
		const t = b[i];
		if (s.id !== 11 && (s.bytes !== t.bytes || s.sha256 !== t.sha256)) out.push(`${key(s)} differs (${s.bytes} / ${t.bytes} bytes)`);
	});
	return out;
}

/**
 * The files the interpreter packs: [path, size, sha256] under /usr and /bundle, sorted.
 * @param {Uint8Array} bytes
 * @returns {Promise<[string, number, string][]>}
 */
export async function packedFiles(bytes) {
	const module = await WebAssembly.compile(bytes);
	const err = [];
	const wasi = new WASI([], ['LANG=C.UTF-8'], [
		new OpenFile(new File([])),
		ConsoleStdout.lineBuffered(() => undefined),
		ConsoleStdout.lineBuffered((l) => err.push(l)),
	], { debug: false });
	const { vm } = await RubyVM.instantiateModule({ module, wasip1: wasi });
	const json = vm.eval(`require "json"; require "digest/sha2"
		files = Dir.glob(["/usr/**/*", "/bundle/**/*"], File::FNM_DOTMATCH).select { |f| File.file?(f) }.sort
		JSON.generate(files.map { |f| [f, File.size(f), Digest::SHA256.file(f).hexdigest] })`).toString();
	return JSON.parse(json);
}

/**
 * Files only one side has, or with other contents.
 * @param {[string, number, string][]} a
 * @param {[string, number, string][]} b
 */
export function fileDifferences(a, b) {
	const mb = new Map(b.map((f) => [f[0], f]));
	const out = [];
	for (const f of a) {
		const g = mb.get(f[0]);
		if (!g) out.push(`only in the build: ${f[0]}`);
		else if (g[1] !== f[1] || g[2] !== f[2]) out.push(`differs: ${f[0]} (${f[1]} / ${g[1]} bytes)`);
		mb.delete(f[0]);
	}
	for (const name of mb.keys()) out.push(`only in the pinned binary: ${name}`);
	return out;
}

async function main() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			against: { type: 'string' },
			json: { type: 'string' },
			'report-if-recipe-changed': { type: 'boolean', default: false },
		},
	});
	if (positionals.length !== 1) {
		console.error('usage: compare-release.mjs <ruby+stdlib.wasm> [--against <file>] [--json <file>]');
		process.exit(2);
	}
	const read = (/** @type {string} */ f) => {
		const b = new Uint8Array(fs.readFileSync(f));
		return b[0] === 0x1f && b[1] === 0x8b ? new Uint8Array(gunzipSync(b)) : b;
	};
	const built = read(positionals[0]);
	const release = readReleaseBinary();
	const pinned = values.against ? read(values.against) : release.raw;
	const here = recipeHashes();
	const changed = RECIPE_FILES.filter((f) => here[f] !== release.pin.recipe[f]);
	const label = values.against ? path.basename(values.against) : 'the pinned interpreter';
	/** @type {Record<string, unknown>} */
	const report = { build: { bytes: built.length, sha256: sha256(built) }, pinned: { bytes: pinned.length, sha256: sha256(pinned) } };
	let problems = [];
	if (report.build.sha256 === report.pinned.sha256) {
		console.log(`compare-release: ${positionals[0]} is ${label}, byte for byte`);
		report.identical = true;
	} else {
		const sa = sections(built);
		const sb = sections(pinned);
		const data = (/** @type {typeof sa} */ s) => s.find((x) => x.id === 11)?.bytes ?? 0;
		problems = sectionDifferences(sa, sb);
		console.log(`compare-release: ${built.length} / ${pinned.length} bytes; data section ${data(sa)} / ${data(sb)}; ` +
			`other sections ${problems.length ? 'DIFFER' : 'identical'}`);
		const [fa, fb] = [await packedFiles(built), await packedFiles(pinned)];
		const files = fileDifferences(fa, fb);
		console.log(`compare-release: packed files ${fa.length} / ${fb.length}, ${files.length ? `${files.length} differ` : 'identical (path, size, SHA-256)'}`);
		problems.push(...files);
		Object.assign(report, { identical: false, dataBytes: [data(sa), data(sb)], files: fa.length, sectionsAndFiles: problems });
	}
	if (values.json) fs.writeFileSync(values.json, `${JSON.stringify(report, null, 2)}\n`);
	if (problems.length && values['report-if-recipe-changed'] && changed.length) {
		console.log(`::notice title=ruby.wasm: a new interpreter::${changed.join(', ')} changed since the pinned build, and this build differs from it (${problems.length} differences). To ship it, pin it: engine/ruby-wasm/pin-release.mjs with this run's artifact.`);
		return;
	}
	if (problems.length) {
		console.error(`compare-release: not the same interpreter as ${label}:\n  ${problems.slice(0, 40).join('\n  ')}`);
		process.exit(1);
	}
	if (!report.identical) console.log(`compare-release: the same interpreter and files as ${label}; only the heap snapshot's layout differs`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().catch((error) => {
		console.error(error instanceof Error ? error.stack : error);
		process.exit(1);
	});
}
