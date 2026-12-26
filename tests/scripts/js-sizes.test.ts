// SPDX-License-Identifier: GPL-2.0-or-later
// The JS budgets (scripts/js-sizes.mjs; phase-2.md 13.4, amended by the user 2026-11-16): first
// loads are capped, the whole app has a loose guard, and named lazy chunks have their own caps; a
// chunk a first load may fetch after its first paint is left out of its total (A10).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	checkBudgets,
	CHUNK_CAPS,
	isAfterPaintChunk,
	isLazyChunk,
	isViewChunk,
	PEOPLE_VIEWS_CAP,
	peopleViewsSize,
	serviceWorkerSize,
	TEXT_FIRST_CAP,
	TOTAL_CAP,
	unmatchedCaps,
	viewChunkSet,
	VISUAL_FIRST_CAP,
} from '../../scripts/js-sizes.mjs';

const load = (gzipBytes: number, loadsEditorChunk: boolean) => ({ gzipBytes, loadsEditorChunk });
const ok = { visualFirst: load(290_000, false), textFirst: load(400_000, true) };

describe('checkBudgets', () => {
	it('passes a build within every budget', () => {
		expect(checkBudgets({ files: [{ file: 'a.js', gzip: 450_000 }], loads: ok })).toEqual([]);
	});

	it('fails each first load over its cap, and passes at the cap', () => {
		expect(
			checkBudgets({
				files: [],
				loads: {
					visualFirst: load(VISUAL_FIRST_CAP, false),
					textFirst: load(TEXT_FIRST_CAP, true),
				},
			}),
		).toEqual([]);
		const over = checkBudgets({
			files: [],
			loads: {
				visualFirst: load(VISUAL_FIRST_CAP + 1, false),
				textFirst: load(TEXT_FIRST_CAP + 1, true),
			},
		});
		expect(over).toHaveLength(2);
		expect(over[0]).toMatch(/Visual-first/);
		expect(over[1]).toMatch(/Text-first/);
	});

	it('fails the total guard, a capped lazy chunk, and a misplaced editor split', () => {
		const files = [
			{ file: 'editor-controller.abc.js', gzip: 200_000 },
			{ file: 'b.js', gzip: TOTAL_CAP },
		];
		const problems = checkBudgets({
			files,
			loads: { visualFirst: load(1, true), textFirst: load(1, false) },
		});
		expect(problems.join('\n')).toMatch(/guard/);
		expect(problems.join('\n')).toMatch(/editor chunk/);
		expect(problems.join('\n')).toMatch(/Visual-first load fetched the CodeMirror chunk/);
		expect(problems.join('\n')).toMatch(/Text-first load did not fetch/);
	});

	it('caps the People shell and each People view chunk', () => {
		const cap = (name: string) => CHUNK_CAPS.find((c) => c.name === name)?.cap ?? 0;
		const one = (file: string, gzip: number) => [{ file, gzip }];
		// The shell is small: the views are imported when they open, so they have caps of their own.
		expect(cap('people')).toBeLessThan(10_000);
		expect(checkBudgets({ files: one('PeopleView.abc.js', cap('people')) })).toEqual([]);
		expect(checkBudgets({ files: one('PeopleView.abc.js', cap('people') + 1) }).join('\n')).toMatch(
			/people chunk/,
		);
		for (const [name, file] of [
			['workload', 'Workload.abc.js'],
			['heat', 'WorkloadBar.abc.js'],
			['lanes', 'Lanes.abc.js'],
			['calendar', 'Calendar.abc.js'],
			['resources', 'ResourcesView.abc.js'],
			['person', 'ResourcePanel.abc.js'],
		] as const) {
			expect(checkBudgets({ files: one(file, cap(name)) })).toEqual([]);
			expect(checkBudgets({ files: one(file, cap(name) + 1) }).join('\n')).toMatch(
				new RegExp(`${name} chunk`),
			);
		}
	});

	it('caps the health panel, the checks and the Work view, and none is a People chunk', () => {
		const cap = (name: string) => CHUNK_CAPS.find((c) => c.name === name);
		const one = (file: string, gzip: number) => [{ file, gzip }];
		for (const [name, file] of [
			['health', 'HealthPanel.abc.js'],
			['health', 'WhyHere.abc.js'],
			['work', 'WorkView.abc.js'],
			['issues', 'IssuesView.abc.js'],
			['health-checks', 'compute.abc.js'],
			['status-marks', 'status-marks.abc.js'],
			['status', 'StatusPart.abc.js'],
			['status-notes', 'status-notes.abc.js'],
			['freeze-part', 'FreezePart.abc.js'],
			['freeze-sheet', 'FreezeSheet.abc.js'],
			['way-out', 'WayOutNotice.abc.js'],
		] as const) {
			const c = cap(name);
			expect(c?.view).toBeUndefined();
			expect(checkBudgets({ files: one(file, c?.cap ?? 0) })).toEqual([]);
			expect(checkBudgets({ files: one(file, (c?.cap ?? 0) + 1) }).join('\n')).toMatch(
				new RegExp(`${name} chunk`),
			);
			expect(isViewChunk(file)).toBe(false);
		}
	});

	it('finds the chunk caps that match no built file', () => {
		const names = (files: string[]) => unmatchedCaps(files.map((file) => ({ file, gzip: 1 })));
		// The optional caps (heat-shared: split off only in the build with the test pages) may match
		// nothing; every other cap must match a file.
		const required = CHUNK_CAPS.filter((c) => !('optional' in c && c.optional)).length;
		expect(names(['editor-controller.a.js'])).toHaveLength(required - 1);
		expect(names(['editor-controller.a.js']).join(' ')).not.toMatch(/heat-shared/);
		expect(
			names([
				'editor-controller.a.js',
				'PeopleView.a.js',
				'Workload.a.js',
				'WorkloadBar.a.js',
				'WhichTask.a.js',
				'Lanes.a.js',
				'Calendar.a.js',
				'ResourcesView.a.js',
				'ResourcePanel.a.js',
				'WorkView.a.js',
				'IssuesView.a.js',
				'RecordWork.a.js',
				'HealthPanel.a.js',
				'depth.a.js',
				'CostsSetting.a.js',
				'TaskCost.a.js',
				'PersonCosts.a.js',
				'CostsView.a.js',
				'money.a.js',
				'costs-actions.a.js',
				'ReportsView.a.js',
				'add-report.a.js',
				'costs-read.a.js',
				'costs.a.js',
				'compute.a.js',
				'run-export.a.js',
				'plan-keeper.a.js',
				'schedule-cache.a.js',
				'PlanNotice.a.js',
				'SettingsHost.a.js',
				'SettingsSheet.a.js',
				'MoveFileSheet.a.js',
				'TaskDetails.a.js',
				'PlanTab.a.js',
				'sign-in-text.a.js',
				'SyncPanel.a.js',
				'PlanLists.a.js',
				'plan-versions.a.js',
				'VersionBar.a.js',
				'CommitSheet.a.js',
				'TextDiff.a.js',
				'ConflictView.a.js',
				'ReviewList.a.js',
				'save-key.a.js',
				'strings-sync.a.js',
				'plan-files.a.js',
				'export-files.a.js',
				'github-hook.a.js',
				'GitHubSheet.a.js',
				'plan-files-github.a.js',
				'PlanChooser.a.js',
				'ImportSheet.a.js',
				'import-worker-a.js',
				'FilesQuestions.a.js',
				'attach.a.js',
				'cloud.a.js',
				'browser-only.svelte.a.js',
				'merge.a.js',
				'NewFileDialog.a.js',
				'pwa-register.a.js',
				'status-marks.a.js',
				'StatusPart.a.js',
				'status-notes.a.js',
				'FreezePart.a.js',
				'FreezeSheet.a.js',
				'freeze-host.a.js',
				'freeze.a.js',
				'WayOutNotice.a.js',
				'PlanDate.a.js',
				'record-frozen.a.js',
			]),
		).toEqual([]);
	});

	it('fails a Gantt-first load that fetches a People chunk', () => {
		for (const f of [
			'PeopleView.a.js',
			'Workload.a.js',
			'WorkloadBar.a.js',
			'Lanes.a.js',
			'ResourcesView.a.js',
			'WorkingHoursEditor.a.js',
		])
			expect(isViewChunk(f)).toBe(true);
		expect(isViewChunk('App.a.js')).toBe(false);
		expect(isViewChunk('editor-controller.a.js')).toBe(false);
		const fetched = (v: boolean, t: boolean) => ({
			visualFirst: { ...load(290_000, false), loadsPeopleChunk: v },
			textFirst: { ...load(400_000, true), loadsPeopleChunk: t },
		});
		expect(checkBudgets({ files: [], loads: fetched(false, false) })).toEqual([]);
		for (const [v, t] of [
			[true, false],
			[false, true],
		] as const) {
			expect(checkBudgets({ files: [], loads: fetched(v, t) }).join('\n')).toMatch(
				/Gantt-first load fetched the People chunk/,
			);
		}
	});

	it('fails a first load that fetches the export chunk, and caps the chunk', () => {
		expect(isLazyChunk('run-export.a.js')).toBe(true);
		expect(isLazyChunk('run.a.js')).toBe(false);
		expect(isLazyChunk('App.a.js')).toBe(false);
		const fetched = (v: string[], t: string[]) => ({
			visualFirst: { ...load(290_000, false), loadsLazy: v },
			textFirst: { ...load(400_000, true), loadsLazy: t },
		});
		expect(checkBudgets({ files: [], loads: fetched([], []) })).toEqual([]);
		for (const [v, t] of [
			[['run-export.a.js'], []],
			[[], ['run-export.a.js']],
		] as const) {
			expect(checkBudgets({ files: [], loads: fetched([...v], [...t]) }).join('\n')).toMatch(
				/must stay lazy: run-export\.a\.js/,
			);
		}
		const cap = CHUNK_CAPS.find((c) => c.name === 'export');
		expect(cap?.lazy).toBe(true);
		const over = checkBudgets({ files: [{ file: 'run-export.a.js', gzip: (cap?.cap ?? 0) + 1 }] });
		expect(over.join('\n')).toMatch(/export chunk is/);
	});

	it('lets a first load fetch the schedule cache only after its first paint (A10, user 2026-12-17)', () => {
		expect(isAfterPaintChunk('schedule-cache.a.js')).toBe(true);
		expect(isLazyChunk('schedule-cache.a.js')).toBe(false);
		expect(isAfterPaintChunk('plan-keeper.a.js')).toBe(false);
		const chunk = (startMs: number | null) => [{ file: 'schedule-cache.a.js', startMs }];
		const loads = (
			v: { fcpMs: number | null; afterPaint: { file: string; startMs: number | null }[] },
			t = v,
		) => ({
			visualFirst: { ...load(290_000, false), ...v },
			textFirst: { ...load(400_000, true), ...t },
		});
		expect(checkBudgets({ files: [], loads: loads({ fcpMs: 500, afterPaint: [] }) })).toEqual([]);
		expect(
			checkBudgets({ files: [], loads: loads({ fcpMs: 500, afterPaint: chunk(500) }) }),
		).toEqual([]);
		expect(
			checkBudgets({
				files: [],
				loads: loads(
					{ fcpMs: 500, afterPaint: chunk(620) },
					{ fcpMs: 600, afterPaint: chunk(599) },
				),
			}),
		).toEqual([
			'a Text-first load fetched schedule-cache.a.js before its first paint (started at 599 ms, first contentful paint at 600 ms)',
		]);
		// No first paint recorded, or no start time: not shown to be after it.
		expect(
			checkBudgets({ files: [], loads: loads({ fcpMs: null, afterPaint: chunk(620) }) }),
		).toHaveLength(2);
		expect(
			checkBudgets({ files: [], loads: loads({ fcpMs: 500, afterPaint: chunk(null) }) }),
		).toHaveLength(2);
		const cap = CHUNK_CAPS.find((c) => c.name === 'schedule-cache');
		expect(cap).toMatchObject({ cap: 2_000, afterPaint: true });
		expect(cap).not.toHaveProperty('lazy');
		const over = checkBudgets({ files: [{ file: 'schedule-cache.a.js', gzip: 2_001 }] });
		expect(over).toEqual(['the schedule-cache chunk is 2001 bytes gzip; its cap is 2000']);
	});

	it('fails a Visual-first load that requests the keyword docs asset, not a Text-first one', () => {
		const docs = (v: boolean, t: boolean) => ({
			visualFirst: { ...load(290_000, false), loadsDocs: v },
			textFirst: { ...load(400_000, true), loadsDocs: t },
		});
		expect(checkBudgets({ files: [], loads: docs(false, true) })).toEqual([]);
		expect(checkBudgets({ files: [], loads: docs(false, false) })).toEqual([]);
		expect(checkBudgets({ files: [], loads: docs(true, true) })).toEqual([
			'a Visual-first load requested the keyword docs asset (only an editor loads it)',
		]);
	});

	it('checks only the dist budgets without a browser measurement', () => {
		expect(checkBudgets({ files: [{ file: 'a.js', gzip: 1 }] })).toEqual([]);
	});
});

describe('viewChunkSet', () => {
	// A shell that imports a view dynamically, a shared module the view and the first load both
	// use, a module only the views use (no cap names it), and a lazy chunk that is not a view.
	const sources = {
		'App.a.js': 'import{x}from"./shared.a.js";import"./strings.a.js";',
		'shared.a.js': 'export const x=1;',
		'strings.a.js': 'export const s=1;',
		'PeopleView.a.js': 'import{x}from"./shared.a.js";const l=()=>import("./Calendar.a.js");',
		'Calendar.a.js': 'import{c}from"./leave-card.a.js";import{s}from"./strings-calendar.a.js";',
		'leave-card.a.js': 'import{x}from"./shared.a.js";export const c=1;',
		'strings-calendar.a.js': 'export const cs=1;',
		'ResourcePanel.a.js': 'import{c}from"./leave-card.a.js";import("./WorkingHoursEditor.a.js")',
		'WorkingHoursEditor.a.js': 'export const w=1;',
		'editor-controller.a.js': 'export const e=1;',
	};
	const html = '<script type="module" src="/_astro/App.a.js"></script>';

	it('is what the shell and the person details reach, minus what the first load imports', () => {
		expect([...viewChunkSet(sources, html)].sort()).toEqual([
			'Calendar.a.js',
			'PeopleView.a.js',
			'ResourcePanel.a.js',
			'WorkingHoursEditor.a.js',
			'leave-card.a.js',
			'strings-calendar.a.js',
		]);
	});

	it('does not follow what a first-load chunk imports lazily, though the views share that chunk (L5)', () => {
		// A chunk the first load fetches and a People view also imports is named after one of its
		// modules (here the status control's); what it imports lazily (the Commit sheet) is the first
		// load's own, not a People view's.
		const shared = {
			...sources,
			'App.a.js': `${sources['App.a.js']}import"./SyncStatus.a.js";`,
			'SyncStatus.a.js': 'const p=()=>import("./CommitSheet.a.js");export const s=1;',
			'CommitSheet.a.js': 'import{r}from"./ReviewList.a.js";',
			'ReviewList.a.js': 'export const r=1;',
			'PeopleView.a.js': `${sources['PeopleView.a.js']}import{s}from"./SyncStatus.a.js";`,
		};
		const set = viewChunkSet(shared, html);
		for (const f of ['SyncStatus.a.js', 'CommitSheet.a.js', 'ReviewList.a.js'])
			expect(set.has(f), f).toBe(false);
		// And the views' own lazy chunks are still found.
		expect(set.has('Calendar.a.js')).toBe(true);
		// A chunk only a view imports is followed as before, lazy imports included.
		const own = {
			...shared,
			'Calendar.a.js': `${shared['Calendar.a.js']}import("./Extra.a.js");`,
			'Extra.a.js': 'export const e=1;',
		};
		expect(viewChunkSet(own, html).has('Extra.a.js')).toBe(true);
	});

	it('leaves out what plan health shares: the checks the first load fetches, and Why here?', () => {
		// The heatmap's cell details fetch WhyHere, which imports the checks' context; the first load
		// fetches the same context (the Health button's count) with a dynamic import of its own.
		const withHealth = {
			...sources,
			'App.a.js': `${sources['App.a.js']}const h=()=>import("./compute.a.js");`,
			'compute.a.js': 'import{d}from"./demand.a.js";export const c=1;',
			'demand.a.js': 'export const d=1;',
			'WhyHere.a.js': 'import{c}from"./compute.a.js";import{t}from"./text.a.js";',
			'text.a.js': 'export const t=1;',
			'Calendar.a.js': `${sources['Calendar.a.js']}import("./WhyHere.a.js");`,
		};
		const set = viewChunkSet(withHealth, html);
		for (const f of ['compute.a.js', 'demand.a.js', 'WhyHere.a.js', 'text.a.js'])
			expect(set.has(f)).toBe(false);
		// What only the views use is still theirs.
		expect(set.has('Calendar.a.js')).toBe(true);
	});

	it('leaves a module the first load imports out, even when a view imports it too', () => {
		const set = viewChunkSet(sources, html);
		expect(set.has('shared.a.js')).toBe(false);
		expect(set.has('strings.a.js')).toBe(false);
		expect(set.has('editor-controller.a.js')).toBe(false);
	});
});

describe('the People views together (T22)', () => {
	const files = [
		{ file: 'Lanes.a.js', gzip: 60_000 },
		{ file: 'Calendar.a.js', gzip: 30_000 },
		{ file: 'App.a.js', gzip: 300_000 },
	];
	const views = new Set(['Lanes.a.js', 'Calendar.a.js']);

	it('sums the view chunks and not the first load', () => {
		expect(peopleViewsSize(files, views)).toEqual({
			files: 2,
			gzipBytes: 90_000,
			cap: PEOPLE_VIEWS_CAP,
		});
	});

	it('fails over the cap and passes at it', () => {
		const at = { files: 2, gzipBytes: PEOPLE_VIEWS_CAP, cap: PEOPLE_VIEWS_CAP };
		expect(checkBudgets({ files: [], peopleViews: at })).toEqual([]);
		expect(
			checkBudgets({ files: [], peopleViews: { ...at, gzipBytes: PEOPLE_VIEWS_CAP + 1 } }),
		).toHaveLength(1);
	});

	it('caps the chunk the heatmap and the lanes share', () => {
		expect(CHUNK_CAPS.some((c) => c.pattern.test('WhichTask.DNL4xTRu.js'))).toBe(true);
	});
});

describe('serviceWorkerSize (phase-4.md 12.1)', () => {
	it('reports sw.js apart from the page loads, or null when the build has none', () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'js-sizes-'));
		try {
			expect(serviceWorkerSize(dir)).toBeNull();
			writeFileSync(path.join(dir, 'sw.js'), 'self.addEventListener("fetch",()=>{});'.repeat(20));
			const sw = serviceWorkerSize(dir);
			expect(sw?.file).toBe('sw.js');
			expect(sw?.raw).toBe(760);
			expect(sw!.gzip).toBeGreaterThan(0);
			expect(sw!.gzip).toBeLessThan(sw!.raw);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
