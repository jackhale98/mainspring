#!/usr/bin/env node
// SPDX-License-Identifier: GPL-2.0-or-later
//
// record-costs.mjs - record native TaskJuggler's report values for costs
// (README.md, "Costs against native reports"). Developer-only: CI never runs it.
//
//   node engine/golden/record-costs.mjs
//
// For each plan of COST_PLANS it writes a copy with the reports of costs-plan.mjs
// into a temporary folder, runs the real tj3 CLI of engine/tj on it under
// `bundle exec` (engine/golden/Gemfile), and puts the CSV files as they are into
// tests/fixtures/costs/<id>/, with the hash of the plan's text in plans.json.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COST_PLANS, PEOPLE_REPORTS, peopleCopy, REPORTS, textHash, withCosts, withReports } from './costs-plan.mjs';
import { loadCorpus, planRequest } from './run-wasm.mjs';

const GOLDEN = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(GOLDEN, '..', '..');
const OUT = path.join(REPO, 'tests', 'fixtures', 'costs');
const TJ = path.join(REPO, 'engine', 'tj');
const ENV = { ...process.env, TZ: 'UTC', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', BUNDLE_GEMFILE: path.join(GOLDEN, 'Gemfile') };

function native(text, reports, out) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mainspring-costs-'));
	try {
		fs.writeFileSync(path.join(dir, 'plan.tjp'), text);
		const r = spawnSync(
			'bundle',
			['exec', 'ruby', '-W0', '-EUTF-8', '-I', path.join(TJ, 'lib'), path.join(TJ, 'bin', 'tj3'), '--silent', '--no-color', 'plan.tjp'],
			{ cwd: dir, env: ENV, encoding: 'utf8' },
		);
		if (r.error) throw r.error;
		if (r.status !== 0) throw new Error(`tj3 ended with ${r.status}:\n${r.stdout}${r.stderr}`);
		for (const name of reports) fs.copyFileSync(path.join(dir, `${name}.csv`), path.join(out, `${name}.csv`));
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
}

const version = spawnSync('ruby', ['-e', 'print RUBY_VERSION'], { encoding: 'utf8' }).stdout;
if (!/^3\.4\./.test(version)) throw new Error(`Ruby ${version || 'not found'}; the goldens and these values need 3.4.x`);

const hashes = {};
for (const { id, scenarios } of COST_PLANS) {
	const [{ plan, golden }] = loadCorpus([id]);
	const { files, entry } = planRequest(plan, golden, 0);
	if (Object.keys(files).length !== 1) throw new Error(`${id} has includes`);
	const text = /^balance /m.test(files[entry]) ? files[entry] : withCosts(files[entry]);
	const out = path.join(OUT, id);
	fs.mkdirSync(out, { recursive: true });
	native(withReports(text, scenarios), REPORTS, out);
	native(peopleCopy(text, scenarios), PEOPLE_REPORTS, out);
	hashes[id] = textHash(text);
	console.log(`${id}: ${[...REPORTS, ...PEOPLE_REPORTS].join(', ')}`);
}
fs.writeFileSync(path.join(OUT, 'plans.json'), `${JSON.stringify(hashes, null, '\t')}\n`);
