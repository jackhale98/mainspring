// SPDX-License-Identifier: GPL-2.0-or-later
// The engine never evaluates a string as JavaScript (phase-4 T19, ADR-0020 amendment 2026-12-02):
// it boots and schedules where code generation from strings is refused, as a worker served with
// the CSP header (`script-src` without 'unsafe-eval') refuses it. Node's
// --disallow-code-generation-from-strings refuses `eval` and `Function(code)` the same way and still
// compiles WebAssembly, so it stands in for that worker. Without engine/bridge/wasm/tj_wasm_js.rb,
// `require 'js'` raises at the gem's first JS.eval and the engine cannot boot.
//
// It also checks the four values that patch gives the gem (JS::Undefined, Null, True, False) and
// that JS.eval is the gem's own once the gem is loaded. Opt-in with ENGINE_NO_EVAL=1 (CI's engine
// job); a missing engine then fails instead of skipping.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { REPO } from '../golden/corpus';

const ON = process.env['ENGINE_NO_EVAL'] === '1';
const run = promisify(execFile);
const NO_EVAL = '--disallow-code-generation-from-strings';

/** Runs node with `args` in the repository; its exit code and output. */
async function node(args: string[]): Promise<{ code: number; out: string }> {
	try {
		const r = await run(process.execPath, args, { cwd: REPO, maxBuffer: 64 * 2 ** 20 });
		return { code: 0, out: r.stdout + r.stderr };
	} catch (error) {
		const e = error as { code?: number; stdout?: string; stderr?: string };
		return { code: e.code ?? -1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
	}
}

// Boots a bare VM on the built engine, loads the bridge's js patch alone, and prints what the js
// library holds afterwards (one JSON line). The manifest's assets are named by their roles
// (scripts/astro-sw.mjs ENGINE_ROLES), as the other Node tools name them.
const PROBE = `
import fs from 'node:fs';
import { WASI } from '@bjorn3/browser_wasi_shim';
import { RubyVM } from '@ruby/wasm-wasi';
import { ENGINE_ROLES } from './scripts/astro-sw.mjs';
import { decodeText, loadAsset, loadManifest } from './src/engine/manifest.ts';
import { installTimeZoneHost, parseBundle } from './src/engine/runtime.ts';
import { BUNDLE_ROOT, WORKSPACE_ROOT, createEngineFs } from './src/engine/wasi-fs.ts';
const [INTERP, FILES] = ENGINE_ROLES;
const load = async (name) => new Uint8Array(fs.readFileSync('public/engine/' + name));
const m = await loadManifest(load);
const module = await WebAssembly.compile(await loadAsset(load, m[INTERP]));
const efs = createEngineFs(parseBundle(decodeText(await loadAsset(load, m[FILES]))), () => {});
const wasi = new WASI([], ['LANG=C.UTF-8', 'HOME=' + WORKSPACE_ROOT], efs.fds, { debug: false });
const { vm } = await RubyVM.instantiateModule({ module, wasip1: wasi });
installTimeZoneHost();
vm.eval('$LOAD_PATH.unshift(' + JSON.stringify(BUNDLE_ROOT + '/bridge') + '); require "wasm/tj_wasm_js"; require "json"');
console.log(vm.eval(\`JSON.generate({
	undefined: [JS::Undefined.typeof, JS::Undefined.strictly_eql?(JS.global[:undefined])],
	null: [JS::Null.typeof, JS::Null.to_s, nil.to_js.strictly_eql?(JS::Null)],
	true: [JS::True.typeof, JS::True.to_s, JS::True == true.to_js],
	false: [JS::False.typeof, JS::False.to_s, JS::False == false.to_js],
	wrapper: JS.singleton_class.method_defined?(:tj_gem_eval) || JS.singleton_class.private_method_defined?(:tj_gem_eval),
	eval: (begin; JS.eval('return 1 + 1').to_i.to_s; rescue JS::Error => e; e.message[/EvalError/] || e.message; end),
})\`).toString());
`;

describe.skipIf(!ON)('the engine without eval', () => {
	it('boots and matches its goldens where strings cannot become code', async () => {
		expect(fs.existsSync(path.join(REPO, 'public/engine/manifest.json')), 'npm run build:engine').toBe(
			true,
		);
		// A plan in a named zone (the js gem is read through globalThis.tjTz), and one that schedules
		// every TaskJuggler feature the tutorial has.
		const r = await node([
			NO_EVAL,
			'engine/golden/run-wasm.mjs',
			'--only',
			'syn-09-tz-dst-berlin',
			'--only',
			'upstream-tutorial',
		]);
		expect(r.out).toContain('2/2 plans match their golden');
		expect(r.code).toBe(0);
	}, 180_000);

	it('gives JS the values JS.eval would, and leaves JS.eval as it was', async () => {
		const values = {
			undefined: ['undefined', true],
			null: ['object', 'null', true],
			true: ['boolean', 'true', true],
			false: ['boolean', 'false', true],
			wrapper: false,
		};
		const refused = await node([NO_EVAL, '--input-type=module', '-e', PROBE]);
		expect(refused.code, refused.out).toBe(0);
		// The gem's own JS.eval again: code generation is refused, so it raises EvalError.
		expect(JSON.parse(refused.out.trim().split('\n').at(-1)!)).toEqual({
			...values,
			eval: 'EvalError',
		});
		const allowed = await node(['--input-type=module', '-e', PROBE]);
		expect(allowed.code, allowed.out).toBe(0);
		expect(JSON.parse(allowed.out.trim().split('\n').at(-1)!)).toEqual({ ...values, eval: '2' });
	}, 180_000);
});
