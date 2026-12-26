// SPDX-License-Identifier: GPL-2.0-or-later
// TaskJuggler's reports as the browser engine makes them (engine/bridge/reports.rb, ADR-0031) against those
// of native TaskJuggler for the same plans, byte for byte apart from object numbers and the time of
// writing. This covers the two kept lookups (reports_perf.rb), the engine's patches to Array, Time and
// the time zones, and the ready-made definitions (src/lib/reports/ready.ts).
//
// Native's side is recorded with engine/golden/record-reports.mjs (README there), as hashes; when one
// differs, `--keep` of that script gives the page to compare with. Opt-in with ENGINE_REPORTS=1 (CI's
// engine job), because it needs the built engine and about a minute.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { extraOf, planHash, REPORT_PLANS, reportHash } from '../../engine/golden/reports-plan.mjs';
import { bootNodeEngine, compareWithGolden } from '../../engine/golden/run-wasm.mjs';
import type { ReportsRequest } from '../../src/engine/reports-protocol';
import type { NodeEngine } from '../../src/engine/runtime';
import { READY_KINDS, readyKindOf } from '../../src/lib/reports/ready';
import { loadCorpus, planRequest, REPO } from '../golden/corpus';

const ON = process.env['ENGINE_REPORTS'] === '1';
const native = JSON.parse(
	fs.readFileSync(path.join(REPO, 'tests/fixtures/reports/native.json'), 'utf8'),
) as Record<string, { plan: string; reports: Record<string, string> }>;

function planOf(id: string) {
	const c = loadCorpus().find((x) => x.plan.id === id);
	if (!c) throw new Error(`no plan ${id}`);
	return { ...planRequest(c.plan, c.golden, 1), golden: c.golden };
}

function requestOf(item: (typeof REPORT_PLANS)[number]): ReportsRequest {
	const { files, entry, options } = planOf(item.id);
	const extra = extraOf(item);
	return { files, entry, options: options ?? {}, ...(extra === null ? {} : { extra }) };
}

describe('the recording', () => {
	it.each(REPORT_PLANS)('$id is of the plan as it is now', (item) => {
		const now = planHash(planOf(item.id).files as Record<string, string>, extraOf(item));
		expect(native[item.id]?.plan, 'run engine/golden/record-reports.mjs again').toBe(now);
	});
});

describe.runIf(ON)('reports of the browser engine', () => {
	let engine: NodeEngine;
	beforeAll(async () => {
		engine = await bootNodeEngine({ log: () => {} });
	}, 60_000);

	it.each(REPORT_PLANS)(
		'$id: every report equals native TaskJuggler',
		(item) => {
			const opened = engine.openReports(requestOf(item));
			expect(opened.messages.filter((m) => m.level === 'error')).toEqual([]);
			const made: Record<string, string> = {};
			for (const { id } of opened.reports)
				for (const f of engine.report({ report: id }).files) made[f.name] = reportHash(f.text, '/workspace');
			const recorded = native[item.id]?.reports ?? {};
			const names = [...new Set([...Object.keys(recorded), ...Object.keys(made)])].sort();
			expect(names.length).toBeGreaterThan(3);
			expect(names.filter((n) => made[n] !== recorded[n])).toEqual([]);
		},
		60_000,
	);

	it('a schedule after reports gives the golden, and closes the plan', () => {
		const { golden, ...request } = planOf('syn-29-status-notes');
		engine.openReports(requestOf({ id: 'upstream-tutorial' }));
		expect(compareWithGolden(golden, engine.schedule(request as never) as never)).toEqual([]);
		expect(() => engine.report({ report: 'frame.index' })).toThrow('no plan is open');
	});

	it("lists the ready-made reports apart: the plan's own navigation bar has no link to them", () => {
		const item = REPORT_PLANS.find((p) => p.id === 'upstream-tutorial');
		if (!item) throw new Error('no tutorial');
		const { reports } = engine.openReports(requestOf(item));
		const extra = reports.filter((r) => r.extra);
		expect(extra.map((r) => readyKindOf(r.id))).toEqual([...READY_KINDS]);
		expect(extra.every((r) => r.file === null && r.line === null && r.title !== null)).toBe(true);
		expect(reports[0]).toMatchObject({ id: 'frame.index', name: 'Overview', extra: false, file: 'tutorial.tjp' });
		const page = engine.report({ report: 'frame.index' }).files[0]?.text ?? '';
		expect(page).toContain('Development.html');
		expect(page).not.toContain('mainspring_');
	});

	it('says what is wrong with a plan or a definition, and makes no report of it', () => {
		const broken = { files: { 'plan.tjp': 'project p "P" 2026-01-05 +1m {}\ntask a "A" {' }, entry: 'plan.tjp' };
		const opened = engine.openReports(broken);
		expect(opened).toMatchObject({ ok: false, reports: [] });
		expect(opened.messages[0]).toMatchObject({ level: 'error', file: 'plan.tjp' });
		expect(() => engine.report({ report: 'a' })).toThrow('no plan is open');
	});

	const small = (more: string): ReportsRequest => ({
		files: {
			'plan.tjp': `project p "P" 2026-01-05 +1m {}\nresource r "R"\ntask a "A" { effort 3d allocate r }\n${more}`,
		},
		entry: 'plan.tjp',
	});

	it('gives a report in a format its definition does not name, and refuses unknown ones', () => {
		engine.openReports(small('taskreport t "Tasks" { formats csv }'));
		const { files } = engine.report({ report: 't', formats: ['html'] });
		expect(files).toMatchObject([{ name: 'Tasks.html', format: 'html' }]);
		expect(files[0]?.text).toContain('<table');
		expect(() => engine.report({ report: 't', formats: ['pdf' as never] })).toThrow('unknown format pdf');
		expect(() => engine.report({ report: 'gone' })).toThrow('no report gone');
	});

	it('writes inside its own folder, whatever a report is called', () => {
		const opened = engine.openReports(
			small(`taskreport a1 "/tj/lib/taskjuggler/Over" { formats csv }
taskreport b1 "../../Up" { formats csv }
export e1 "/tj/Evil" { definitions tasks }
export e2 "sub/In" { definitions * }`),
		);
		expect(opened.reports.map((r) => r.id)).toEqual(['a1', 'b1', 'e1', 'e2']);
		const names = opened.reports.flatMap((r) => engine.report({ report: r.id }).files.map((f) => f.name));
		expect(names).toEqual(['Over.csv', 'Up.csv', 'Evil.tji', 'In.tjp']);
		const next = small('');
		const files = { 'plan.tjp': `${next.files['plan.tjp']}include "/tj/Evil.tji"` };
		expect(engine.openReports({ ...next, files }).ok).toBe(false);
	});

	it('reports an error in one report and goes on with the next', () => {
		const opened = engine.openReports(
			small('taskreport a1 "Bad" { formats csv hidetask plan.nothing = 1 }\ntaskreport b1 "Good" { formats csv }'),
		);
		if (!opened.ok) return expect(opened.messages.length).toBeGreaterThan(0);
		const bad = engine.report({ report: 'a1' });
		expect(bad.messages.length).toBeGreaterThan(0);
		expect(engine.report({ report: 'b1' }).files).toHaveLength(1);
	});

	it('gives a message for a definition that ends in a Ruby error, and for one without a name', () => {
		const opened = engine.openReports(
			small('taskreport a1 "Bad" { formats html hidetask plan.name > 3 }\ntaskreport n1 "" { formats csv }'),
		);
		expect(opened.reports.map((r) => r.id)).toEqual(['a1']);
		expect(opened.messages).toMatchObject([{ id: 'report_without_name', file: 'plan.tjp', line: 5 }]);
		const { files, messages } = engine.report({ report: 'a1' });
		expect(files).toEqual([]);
		expect(messages).toMatchObject([{ id: 'report_failed', file: 'plan.tjp', line: 4 }]);
	});

	it('makes a report the same whatever was made or has failed before it', () => {
		const plan = small(`taskreport k1 "K" { formats csv columns name, complete }
export e1 "Plain" { definitions * taskattributes * }
taskreport ok "OK" { formats html columns name, start, chart }
taskreport bad "Bad" { formats html hidetask plan.nosuch > 1 }
textreport outer "Outer" { formats html center '<[report id="bad"]>' }`);
		const files = { 'plan.tjp': `${plan.files['plan.tjp']}`.replace('+1m {}', '+1m { now 2026-01-07 }') };
		const text = (id: string) => engine.report({ report: id }).files[0]?.text ?? '';
		expect(engine.openReports({ ...plan, files }).ok).toBe(true);
		const first = text('e1');
		expect(first).not.toContain('complete');
		expect(text('k1')).toMatch(/\d%/);
		expect(text('e1')).toBe(first);
		for (let i = 0; i < 3; i++) expect(engine.report({ report: 'outer' }).messages).not.toEqual([]);
		expect(text('ok')).toContain('Dynamic Report ID: 0 ');
	});
});
