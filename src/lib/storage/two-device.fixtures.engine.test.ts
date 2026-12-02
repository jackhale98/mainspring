// SPDX-License-Identifier: GPL-2.0-or-later
// The two-device scenario fixtures (tests/fixtures/storage/two-device, phase-4.md 16.1): the base
// three-file plan and each side's edit, laid over the base as the spec's device A and device B
// would. Every side and the disjoint merge schedule with no error in the wasm engine (booted in
// Node by engine/golden/run-wasm.mjs). The engine part needs the built engine (npm run
// build:engine) and is skipped without it unless STORAGE_FIXTURES_ENGINE=1.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bootNodeEngine } from '../../../engine/golden/run-wasm.mjs';
import { ROOT } from '../../../tests/grammar/corpus';

const DIR = path.join(ROOT, 'tests/fixtures/storage/two-device');
const ENGINE = path.join(ROOT, 'public/engine/manifest.json');
const REQUIRED = process.env['STORAGE_FIXTURES_ENGINE'] === '1';
const BASE_FILES = ['plan.tjp', 'people/team.tji', 'work/phase1/tasks.tji'];

/** The base plan with a side's changed files laid over it (a side holds only what it changed). */
function overlay(side: string): Map<string, string> {
	const files = new Map<string, string>();
	for (const f of BASE_FILES) files.set(f, fs.readFileSync(path.join(DIR, 'base', f), 'utf8'));
	const sideDir = path.join(DIR, side);
	for (const f of BASE_FILES) {
		const p = path.join(sideDir, f);
		if (fs.existsSync(p)) files.set(f, fs.readFileSync(p, 'utf8'));
	}
	return files;
}

describe('two-device fixtures', () => {
	it('the base plan has the three files of 16.1 and the sides change only work/phase1/tasks.tji', () => {
		for (const f of BASE_FILES) expect(fs.existsSync(path.join(DIR, 'base', f))).toBe(true);
		for (const side of [
			'disjoint-a',
			'disjoint-b',
			'conflict-a',
			'conflict-b',
			'blocked-a',
			'blocked-b',
		]) {
			expect(fs.readdirSync(path.join(DIR, side, 'work/phase1'))).toEqual(['tasks.tji']);
		}
	});

	describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('in the engine', () => {
		it.each([
			'base',
			'disjoint-a',
			'disjoint-b',
			'disjoint-merged',
			'conflict-a',
			'conflict-b',
			'blocked-a',
		])(
			'%s schedules with no error',
			async (side) => {
				const files = overlay(side);
				const engine = await bootNodeEngine({ log: () => {} });
				const s = engine.schedule({
					files: Object.fromEntries(files),
					entry: 'plan.tjp',
					revision: 1,
					options: {},
				});
				const errors = s.messages
					.filter((m) => m.level === 'error' || m.level === 'fatal')
					.map((m) => `${m.id} ${m.file ?? ''}:${m.line ?? ''} ${m.text}`);
				expect(errors).toEqual([]);
				expect(s.ok).toBe(true);
			},
			120_000,
		);

		it('the blocked merge (A deletes t, B depends on t) gives an engine error', async () => {
			const files = overlay('blocked-a');
			files.set(
				'work/phase1/tasks.tji',
				fs
					.readFileSync(path.join(DIR, 'blocked-b/work/phase1/tasks.tji'), 'utf8')
					.replace(/task t "Test T" \{[^}]*\}\n/, ''),
			);
			const engine = await bootNodeEngine({ log: () => {} });
			const s = engine.schedule({
				files: Object.fromEntries(files),
				entry: 'plan.tjp',
				revision: 1,
				options: {},
			});
			expect(s.ok).toBe(false);
			expect(s.messages.some((m) => m.level === 'error' || m.level === 'fatal')).toBe(true);
		}, 120_000);
	});
});
