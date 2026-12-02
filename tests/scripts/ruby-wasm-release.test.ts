// SPDX-License-Identifier: GPL-2.0-or-later
// The interpreter the app ships is the OpenSSL-free ruby.wasm pinned in engine/ruby-wasm/release/
// (phase-4 T13). These tests hold the pin to its file, its build record and the recipe in this
// checkout, and run the licence gate (check-binary.mjs) on the very bytes that ship.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { inspectBuffer, problems } from '../../engine/ruby-wasm/check-binary.mjs';
import {
	fileDifferences,
	sectionDifferences,
	sections,
} from '../../engine/ruby-wasm/compare-release.mjs';
import {
	RECIPE_FILES,
	RELEASE_DIR,
	binaryProblems,
	pinProblems,
	readPin,
	readReleaseBinary,
	recipeHashes,
} from '../../engine/ruby-wasm/release.mjs';

const pin = readPin();
const provenance = JSON.parse(readFileSync(join(RELEASE_DIR, 'provenance.json'), 'utf8'));

describe('the pinned interpreter', () => {
	it('is the file pin.json names, and has no OpenSSL marker', () => {
		const { raw } = readReleaseBinary();
		expect(raw.length).toBe(pin.bytes);
		const report = inspectBuffer(Buffer.from(raw));
		expect(problems(report, false)).toEqual([]);
		expect(report.extensions).not.toContain('openssl');
		expect(report.extensions).toEqual(
			expect.arrayContaining(['js', 'zlib', 'psych', 'json/ext/parser']),
		);
	});

	it('was built by ruby-wasm.yml with wasi-sdk and wasi-vfs, from the inputs inputs.json pins', () => {
		expect(provenance.outputs['ruby+stdlib.wasm']).toEqual({
			bytes: pin.bytes,
			sha256: pin.sha256,
		});
		expect(provenance.toolchain).toBe('wasi-sdk');
		expect(provenance.vfs).toBe(true);
		expect(provenance.exts.dropped).toEqual(['openssl']);
		const inputs = JSON.parse(readFileSync('engine/ruby-wasm/inputs.json', 'utf8')).inputs;
		for (const [key, used] of Object.entries<{ sha256: string }>(provenance.inputs)) {
			expect(used.sha256, key).toBe(inputs[key].sha256);
		}
		expect(pin.built.workflow).toBe('.github/workflows/ruby-wasm.yml');
	});

	it('was built from this recipe: a change to it needs a new build and pin (pin-release.mjs)', () => {
		expect(Object.keys(pin.recipe).sort()).toEqual([...RECIPE_FILES].sort());
		expect(recipeHashes()).toEqual(pin.recipe);
	});

	it('is labelled as a release, never as a test interpreter', () => {
		expect(pin.version).toBe('2.10.1-no-openssl');
		expect(pin.version).not.toContain('+');
		const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
		expect(pkg.dependencies['@ruby/wasm-wasi']).toBe(pin.rubyWasm);
		// The stock binary links OpenSSL: only checks and comparisons use it.
		expect(pkg.dependencies['@ruby/3.4-wasm-wasi']).toBeUndefined();
		expect(pkg.devDependencies['@ruby/3.4-wasm-wasi']).toBe(pin.rubyWasm);
	});

	it('ships its notices, which name no OpenSSL licence', () => {
		const notice = readFileSync(join(RELEASE_DIR, 'NOTICE.txt'), 'utf8');
		for (const part of [
			'compiler-rt',
			'wasi-vfs 0.6.2',
			'compiler_builtins 0.1.160',
			'hashbrown',
			'wasi-libc',
			'zlib 1.3.1',
			'LibYAML',
		]) {
			expect(notice, part).toContain(part);
		}
		expect(notice).not.toMatch(/OpenSSL Project|openssl\.org|OpenSSL License/i);
	});
});

describe('pinProblems and binaryProblems', () => {
	it('accept the committed pin', () => {
		expect(pinProblems(pin)).toEqual([]);
	});

	it('reject a "+<build>" label, a short hash and missing components', () => {
		expect(pinProblems({ ...pin, version: '2.10.1+no-openssl' })).toEqual([
			'version must be a label without "+" or spaces',
		]);
		expect(pinProblems({ ...pin, sha256: 'abc' })).toEqual([
			'sha256 must be 64 lower-case hex digits',
		]);
		expect(pinProblems({ ...pin, components: [] })).toEqual([
			'components must list what the binary links',
		]);
		expect(pinProblems({ ...pin, components: [{ name: 'x', version: '1', license: '' }] })).toEqual(
			['components[0].license is missing', 'components[0].where is missing'],
		);
		expect(pinProblems(null)).toEqual(['pin.json is not an object']);
	});

	it('reject bytes of another size or hash', () => {
		const bytes = new Uint8Array([0, 0x61, 0x73, 0x6d]);
		expect(binaryProblems(bytes, { sha256: 'a'.repeat(64), bytes: 4 })).toEqual([
			expect.stringMatching(/^sha256 [0-9a-f]{64}, pin.json says a{64}$/),
		]);
		expect(binaryProblems(bytes, { sha256: 'a'.repeat(64), bytes: 5 })).toHaveLength(2);
	});
});

describe('compare-release.mjs (ruby-wasm.yml: a fresh build against the pin)', () => {
	const mod = (data: number[]) =>
		new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 1, 0, 11, data.length, ...data]);

	it('looks at every section but the data section', () => {
		const a = sections(mod([1, 2, 3]));
		expect(a.map((s) => s.id)).toEqual([1, 11]);
		expect(sectionDifferences(a, sections(mod([4, 5])))).toEqual([]);
		const other = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 2, 0, 0, 11, 1, 9]);
		expect(sectionDifferences(a, sections(other))).toEqual(['section 1 differs (1 / 2 bytes)']);
		expect(() => sections(new Uint8Array([1, 2, 3, 4]))).toThrow('not a wasm binary');
	});

	it('names packed files that differ or are on one side only', () => {
		const a: [string, number, string][] = [
			['/usr/a.rb', 1, 'x'],
			['/usr/b.rb', 2, 'y'],
		];
		expect(fileDifferences(a, a)).toEqual([]);
		expect(
			fileDifferences(a, [
				['/usr/a.rb', 1, 'z'],
				['/usr/c.rb', 3, 'w'],
			]),
		).toEqual([
			'differs: /usr/a.rb (1 / 1 bytes)',
			'only in the build: /usr/b.rb',
			'only in the pinned binary: /usr/c.rb',
		]);
	});
});
