#!/usr/bin/env node
// SPDX-License-Identifier: GPL-2.0-or-later
//
// record-reports.mjs - record what native TaskJuggler's reports are, as hashes
// (README.md, "Reports against native reports"). Developer-only: CI never runs it.
//
//   node engine/golden/record-reports.mjs [--keep <dir>]
//
// For each plan of REPORT_PLANS it runs the real tj3 CLI of engine/tj under `bundle exec`
// (engine/golden/Gemfile) on a copy in a temporary folder: once for the plan's own reports, and once
// with the ready-made definitions as a second file, for those alone. The hash of every report goes into
// tests/fixtures/reports/native.json.
// --keep leaves the reports in <dir>/<plan>, to look at when the test finds a difference.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { extraOf, planHash, REPORT_PLANS, reportHash } from './reports-plan.mjs';
import { loadCorpus, planRequest } from './run-wasm.mjs';

const GOLDEN = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(GOLDEN, '..', '..');
const OUT = path.join(REPO, 'tests', 'fixtures', 'reports', 'native.json');
const TJ = path.join(REPO, 'engine', 'tj');
const { keep } = parseArgs({ options: { keep: { type: 'string' } } }).values;

const version = spawnSync('ruby', ['-e', 'print RUBY_VERSION'], { encoding: 'utf8' }).stdout;
if (!/^3\.4\./.test(version)) throw new Error(`Ruby ${version || 'not found'}; the goldens and these values need 3.4.x`);

/** Runs tj3 on the plan (with the ready-made definitions: for those alone) and hashes what it wrote. */
async function run(id, files, entry, now, extra) {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mainspring-reports-')));
	const out = path.join(root, '.out');
	try {
		for (const [name, text] of Object.entries({ ...files, ...(extra === null ? {} : { '.ready.tji': extra }) })) {
			fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
			fs.writeFileSync(path.join(root, name), text);
		}
		fs.mkdirSync(out);
		const args = ['exec', 'ruby', '-W0', '-EUTF-8', '-I', path.join(TJ, 'lib'),
			'-r', path.join(GOLDEN, 'cross-check-shim.rb'), '-r', path.join(GOLDEN, 'record-reports-shim.rb'),
			path.join(TJ, 'bin', 'tj3'), '--silent', '--no-color', '-o', out,
			...(extra === null ? [] : ['--reports', '^mainspring_']), path.join(root, entry),
			...(extra === null ? [] : [path.join(root, '.ready.tji')])];
		// With --reports, tj3 writes into the working directory and not into -o.
		const env = { ...process.env, TZ: 'UTC', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8',
			BUNDLE_GEMFILE: path.join(GOLDEN, 'Gemfile'), MAINSPRING_CLOCK: now ?? '' };
		const child = spawn('bundle', args, { cwd: out, env, stdio: ['ignore', 'ignore', 'pipe'] });
		let errors = '';
		child.stderr.on('data', (d) => (errors += d));
		const status = await new Promise((resolve, reject) => child.on('error', reject).on('close', resolve));
		if (status !== 0) throw new Error(`${id}: tj3 ended with ${status}:\n${errors}`);
		if (keep) fs.cpSync(out, path.resolve(keep, id), { recursive: true });
		// tj3 copies its stylesheet, icons and scripts beside every report; they are folders.
		return fs.readdirSync(out, { withFileTypes: true }).filter((f) => f.isFile())
			.map(({ name }) => [name, reportHash(fs.readFileSync(path.join(out, name), 'utf8'), root)]);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
}

/** The plan's own reports as without the ready-made ones, and those from a run of their own. */
async function record(item) {
	const [{ plan, golden }] = loadCorpus([item.id]);
	const { files, entry, options } = planRequest(plan, golden, 0);
	const extra = extraOf(item);
	const own = await run(item.id, files, entry, options.now, null);
	const ready = extra === null ? [] : await run(item.id, files, entry, options.now, extra);
	console.log(`${item.id}: ${own.length} of its own, ${ready.length} ready-made`);
	const reports = Object.fromEntries([...own, ...ready].sort(([a], [b]) => (a < b ? -1 : 1)));
	return [item.id, { plan: planHash(files, extra), reports }];
}

// Three at a time: together about a minute.
const todo = [...REPORT_PLANS].sort((a) => (a.id.startsWith('syn-20') ? -1 : 0));
const done = [];
await Promise.all([0, 1, 2].map(async () => {
	for (let item = todo.shift(); item; item = todo.shift()) done.push(await record(item));
}));
done.sort(([a], [b]) => (a < b ? -1 : 1));
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, `${JSON.stringify(Object.fromEntries(done), null, '\t')}\n`);
