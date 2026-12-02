// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import {
	BUILD_ONLY,
	FONT_PACKAGES,
	checkComponents,
	checkLock,
	classifyLicense,
	parseSpdx,
	resolveDep,
} from '../../scripts/ci/licenses.mjs';
import { readPin } from '../../engine/ruby-wasm/release.mjs';

describe('classifyLicense', () => {
	it.each([
		'MIT',
		'ISC',
		'BSD-2-Clause',
		'BSD-3-Clause',
		'0BSD',
		'Zlib',
		'Unlicense',
		'CC0-1.0',
		'BlueOak-1.0.0',
		'Python-2.0',
		'GPL-2.0-only',
		'GPL-2.0-or-later',
		'GPL-2.0+',
		'LGPL-2.1-or-later',
	])('accepts %s', (id) => {
		expect(classifyLicense(id).ok).toBe(true);
	});

	it.each([
		'Apache-2.0',
		'GPL-3.0-only',
		'GPL-3.0-or-later',
		'AGPL-3.0-only',
		'LGPL-3.0-only',
		'LGPL-3.0-or-later',
		'MPL-2.0',
		'CC-BY-4.0',
		'BSD-4-Clause',
	])('rejects %s', (id) => {
		expect(classifyLicense(id)).toMatchObject({ ok: false, reason: 'not GPL-2.0 compatible' });
	});

	it('accepts a dual license when one option is compatible', () => {
		expect(classifyLicense('MIT OR Apache-2.0').ok).toBe(true);
		expect(classifyLicense('(Apache-2.0 OR MIT)').ok).toBe(true);
		expect(classifyLicense('LGPL-3.0-only OR GPL-2.0-or-later').ok).toBe(true);
		expect(classifyLicense('Apache-2.0 OR GPL-3.0-only').ok).toBe(false);
	});

	it('requires every part of a conjunction to be compatible', () => {
		expect(classifyLicense('MIT AND ISC').ok).toBe(true);
		expect(classifyLicense('MIT AND Apache-2.0').ok).toBe(false);
		expect(classifyLicense('Apache-2.0 AND LGPL-3.0-or-later AND MIT').ok).toBe(false);
	});

	it('binds AND tighter than OR', () => {
		expect(parseSpdx('MIT OR Apache-2.0 AND GPL-3.0-only')).toEqual({
			op: 'or',
			args: [
				{ id: 'MIT' },
				{
					op: 'and',
					args: [{ id: 'Apache-2.0' }, { id: 'GPL-3.0-only' }],
				},
			],
		});
		expect(classifyLicense('MIT OR Apache-2.0 AND GPL-3.0-only').ok).toBe(true);
		expect(classifyLicense('(MIT OR Apache-2.0) AND GPL-3.0-only').ok).toBe(false);
	});

	it('handles WITH exceptions', () => {
		expect(classifyLicense('Apache-2.0 WITH LLVM-exception').ok).toBe(true);
		expect(classifyLicense('GPL-2.0-only WITH Classpath-exception-2.0').ok).toBe(true);
		expect(classifyLicense('GPL-3.0-only WITH GCC-exception-3.1').ok).toBe(false);
		expect(classifyLicense('Apache-2.0 WITH Some-other-exception').ok).toBe(false);
	});

	it('reads legacy license objects and arrays', () => {
		expect(classifyLicense({ type: 'MIT' }).ok).toBe(true);
		expect(classifyLicense([{ type: 'MIT' }, { type: 'Apache-2.0' }]).ok).toBe(true);
		expect(classifyLicense([{ type: 'Apache-2.0' }]).ok).toBe(false);
	});

	it('fails missing, proprietary and malformed licenses', () => {
		expect(classifyLicense(undefined)).toMatchObject({ ok: false, reason: 'no license declared' });
		expect(classifyLicense('')).toMatchObject({ ok: false, reason: 'no license declared' });
		expect(classifyLicense('UNLICENSED').ok).toBe(false);
		expect(classifyLicense('SEE LICENSE IN LICENSE.md').ok).toBe(false);
		expect(classifyLicense('(MIT').reason).toMatch(/not a valid SPDX expression/);
		expect(classifyLicense('MIT OR').reason).toMatch(/not a valid SPDX expression/);
		expect(classifyLicense('MIT Apache-2.0').reason).toMatch(/not a valid SPDX expression/);
	});
});

type Entry = {
	version?: string;
	license?: string;
	dev?: boolean;
	optional?: boolean;
	dependencies?: Record<string, string>;
	optionalDependencies?: Record<string, string>;
	peerDependencies?: Record<string, string>;
};

function lock(rootDeps: string[], packages: Record<string, Entry>) {
	return {
		lockfileVersion: 3,
		packages: {
			'': { dependencies: Object.fromEntries(rootDeps.map((d) => [d, '*'])) },
			...packages,
		},
	};
}

const none = { buildOnly: new Map<string, string>() };

describe('resolveDep', () => {
	const packages = {
		'': {},
		'node_modules/a': {},
		'node_modules/b': {},
		'node_modules/a/node_modules/b': {},
		'node_modules/@s/c': {},
	};
	it('finds the nearest node_modules copy, as Node does', () => {
		expect(resolveDep(packages, 'node_modules/a', 'b')).toBe('node_modules/a/node_modules/b');
		expect(resolveDep(packages, 'node_modules/a/node_modules/b', 'a')).toBe('node_modules/a');
		expect(resolveDep(packages, '', 'b')).toBe('node_modules/b');
		expect(resolveDep(packages, 'node_modules/a', '@s/c')).toBe('node_modules/@s/c');
		expect(resolveDep(packages, '', 'missing')).toBeNull();
	});
});

describe('checkLock', () => {
	it('passes a compatible production tree', () => {
		const report = checkLock(
			lock(['app'], {
				'node_modules/app': { license: 'MIT', dependencies: { util: '*' } },
				'node_modules/util': { license: 'ISC' },
			}),
			none,
		);
		expect(report.failures).toEqual([]);
		expect(report.checked.map((c: { name: string }) => c.name).sort()).toEqual(['app', 'util']);
	});

	it('fails a transitive Apache-2.0-only runtime dependency', () => {
		const report = checkLock(
			lock(['app'], {
				'node_modules/app': { license: 'MIT', dependencies: { dexie: '*' } },
				'node_modules/dexie': { version: '4.0.0', license: 'Apache-2.0' },
			}),
			none,
		);
		expect(report.failures).toEqual([
			expect.objectContaining({ path: 'node_modules/dexie', license: 'Apache-2.0' }),
		]);
	});

	it('checks the nested copy that a package actually resolves', () => {
		const report = checkLock(
			lock(['app'], {
				'node_modules/app': { license: 'MIT', dependencies: { x: '*' } },
				'node_modules/app/node_modules/x': { license: 'GPL-3.0-only' },
				'node_modules/x': { license: 'MIT' },
			}),
			none,
		);
		expect(report.failures.map((f: { path: string }) => f.path)).toEqual([
			'node_modules/app/node_modules/x',
		]);
	});

	it('ignores dev dependencies that no production package reaches', () => {
		const report = checkLock(
			lock(['app'], {
				'node_modules/app': { license: 'MIT' },
				'node_modules/typescript': { license: 'Apache-2.0', dev: true },
			}),
			none,
		);
		expect(report.failures).toEqual([]);
	});

	it('follows optional and peer dependencies, and skips ones that are not installed', () => {
		const report = checkLock(
			lock(['app'], {
				'node_modules/app': {
					license: 'MIT',
					optionalDependencies: { native: '*', absent: '*' },
					peerDependencies: { peer: '*' },
				},
				'node_modules/native': { license: 'LGPL-3.0-or-later', optional: true },
				'node_modules/peer': { license: 'AGPL-3.0-only' },
			}),
			none,
		);
		expect(report.failures.map((f: { path: string }) => f.path).sort()).toEqual([
			'node_modules/native',
			'node_modules/peer',
		]);
	});

	it('does not enter build-only packages, but still checks what shipped code reaches', () => {
		const report = checkLock(
			lock(['astro', 'svelte'], {
				'node_modules/astro': { license: 'MIT', dependencies: { sharp: '*' } },
				'node_modules/sharp': { license: 'Apache-2.0', dependencies: { 'detect-libc': '*' } },
				'node_modules/detect-libc': { license: 'Apache-2.0' },
				'node_modules/svelte': { license: 'MIT', dependencies: { 'aria-query': '*' } },
				'node_modules/aria-query': { license: 'Apache-2.0' },
				'node_modules/other': { license: 'MIT', dependencies: { 'detect-libc': '*' } },
			}),
			{ buildOnly: new Map([['sharp', 'build-time image service']]) },
		);
		expect(report.buildOnlyRoots).toEqual(['sharp']);
		expect(report.buildOnlyPackages.sort()).toEqual([
			'node_modules/detect-libc',
			'node_modules/other',
			'node_modules/sharp',
		]);
		// aria-query is not listed, so the shipped svelte package still makes it fail.
		expect(report.failures.map((f: { path: string }) => f.path)).toEqual([
			'node_modules/aria-query',
		]);
	});

	it('fails a build-only package that is declared as a direct dependency', () => {
		const report = checkLock(
			lock(['typescript'], { 'node_modules/typescript': { license: 'Apache-2.0' } }),
			{ buildOnly: new Map([['typescript', 'compiler']]) },
		);
		expect(report.failures).toEqual([
			expect.objectContaining({ path: 'node_modules/typescript', reason: expect.any(String) }),
		]);
	});

	it('warns about stale build-only entries', () => {
		const report = checkLock(lock([], {}), {
			buildOnly: new Map([['gone', 'no longer used']]),
		});
		expect(report.failures).toEqual([]);
		expect(report.warnings).toEqual([expect.stringContaining('"gone"')]);
	});

	it('falls back to the installed package.json for a lock entry without a license', () => {
		const tree = lock(['a'], { 'node_modules/a': {} });
		expect(checkLock(tree, { ...none, readLicense: () => 'MIT' }).failures).toEqual([]);
		expect(checkLock(tree, none).failures).toEqual([
			expect.objectContaining({ path: 'node_modules/a', reason: 'no license declared' }),
		]);
	});

	it('has no exception list: OpenSSL went with the stock binary (T13)', async () => {
		const mod: Record<string, unknown> = await import('../../scripts/ci/licenses.mjs');
		expect(mod['EMBEDDED_EXCEPTIONS']).toBeUndefined();
		expect(checkLock(lock([], {}))).not.toHaveProperty('exceptions');
	});
});

describe("checkComponents (the engine's interpreter, engine/ruby-wasm/release/pin.json)", () => {
	const c = (license: string) => ({ name: 'x', version: '1', license });

	it('accepts the pinned components, the LLVM exception and choices with a compatible branch', () => {
		const pinned = readPin().components;
		expect(checkComponents(pinned)).toEqual({ checked: pinned.length, failures: [] });
		for (const name of ['compiler-rt', 'wasi-vfs', 'Rust standard library', 'compiler_builtins']) {
			expect(
				pinned.some((p: { name: string }) => p.name.startsWith(name)),
				name,
			).toBe(true);
		}
		expect(
			checkComponents([c('Apache-2.0 WITH LLVM-exception AND (NCSA OR MIT)')]).failures,
		).toEqual([]);
		expect(checkComponents([c('Ruby OR BSD-2-Clause')]).failures).toEqual([]);
	});

	it('fails Apache-2.0 without the exception, as OpenSSL 3 is, and an unreadable expression', () => {
		expect(
			checkComponents([c('Apache-2.0'), c('MIT AND Apache-2.0'), c('MIT OR')]).failures,
		).toEqual([
			expect.objectContaining({ license: 'Apache-2.0', reason: 'not GPL-2.0 compatible' }),
			expect.objectContaining({ license: 'MIT AND Apache-2.0', reason: 'not GPL-2.0 compatible' }),
			expect.objectContaining({ reason: expect.stringContaining('not a valid SPDX expression') }),
		]);
	});

	it('lists no OpenSSL', () => {
		expect(
			readPin()
				.components.map((p: { name: string }) => p.name)
				.join(' '),
		).not.toMatch(/openssl/i);
	});
});

describe('BUILD_ONLY', () => {
	it('gives a reason for every entry', () => {
		for (const [name, reason] of BUILD_ONLY) {
			expect(reason.length, name).toBeGreaterThan(40);
		}
	});
});

describe('font packages (ADR-0005)', () => {
	const pkgs = {
		'node_modules/@fontsource-variable/inter': { version: '5.3.0', license: 'OFL-1.1' },
	};

	it('accepts OFL-1.1 for a listed font package', () => {
		const report = checkLock(lock(['@fontsource-variable/inter'], pkgs), none);
		expect(report.failures).toEqual([]);
	});

	it('lists exactly the self-hosted fonts', () => {
		expect([...FONT_PACKAGES].sort()).toEqual([
			'@fontsource-variable/inter',
			'@fontsource-variable/jetbrains-mono',
			'@fontsource/instrument-serif',
		]);
	});

	it('rejects OFL-1.1 for any other package, as code', () => {
		const report = checkLock(
			lock(['some-lib'], { 'node_modules/some-lib': { version: '1.0.0', license: 'OFL-1.1' } }),
			none,
		);
		expect(report.failures).toEqual([expect.objectContaining({ license: 'OFL-1.1' })]);
	});

	it('rejects a font package under any other non-compatible license', () => {
		const report = checkLock(
			lock(['@fontsource-variable/inter'], {
				'node_modules/@fontsource-variable/inter': { version: '5.3.0', license: 'Apache-2.0' },
			}),
			none,
		);
		expect(report.failures).toHaveLength(1);
	});

	it('rejects an OFL license combined with another term, and a nested copy', () => {
		expect(
			checkLock(
				lock(['@fontsource-variable/inter'], {
					'node_modules/@fontsource-variable/inter': {
						version: '5.3.0',
						license: 'OFL-1.1 AND Apache-2.0',
					},
				}),
				none,
			).failures,
		).toHaveLength(1);
		expect(
			checkLock(
				lock(['app'], {
					'node_modules/app': {
						license: 'MIT',
						dependencies: { '@fontsource-variable/inter': '*' },
					},
					'node_modules/app/node_modules/@fontsource-variable/inter': {
						version: '5.3.0',
						license: 'OFL-1.1',
					},
				}),
				none,
			).failures,
		).toHaveLength(1);
	});
});
