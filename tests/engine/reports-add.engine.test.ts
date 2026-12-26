// SPDX-License-Identifier: GPL-2.0-or-later
// "Add to plan" (src/lib/tjp/edit/add-report.ts) with the real engine: the plan still runs, its schedule is the
// same, and the report in it is the one the app showed. Opt-in with ENGINE_REPORTS=1, as its neighbor.
import { beforeAll, describe, expect, it } from 'vitest';
import { reportHash } from '../../engine/golden/reports-plan.mjs';
import { bootNodeEngine } from '../../engine/golden/run-wasm.mjs';
import type { NodeEngine } from '../../src/engine/runtime';
import { READY_KINDS, READY_NAMES, readyId, readyText, type ReadyOptions } from '../../src/lib/reports/ready';
import { applyIntent } from '../../src/lib/tjp/edit/apply';
import '../../src/lib/tjp/edit/add-report';
import { setup, textsAfter } from '../../src/lib/tjp/edit/testing';

const PLAN = `project p "P" 2026-01-05 +2m {
  timezone "Europe/Berlin"
  now 2026-01-20
  scenario plan "Plan" { scenario late "Late" }
}
rate 400
account cost "Cost"
account income "Income"
balance cost income
resource ann "Ann"
task a "Design" { effort 5d allocate ann chargeset cost journalentry 2026-01-07 "Going well" { alert yellow } }
task b "Out" { depends !a chargeset income charge 9000 onend }
taskreport "Status" { formats html columns name }
`;
const options: ReadyOptions = { scenario: 'late', first: 'plan', days: 59, tasks: 2, costs: true };

describe.runIf(process.env['ENGINE_REPORTS'] === '1')('a report added to the plan', () => {
	let engine: NodeEngine;
	beforeAll(async () => {
		engine = await bootNodeEngine({ log: () => {} });
	}, 60_000);

	it.each([...READY_KINDS])('%s is the one the app showed', (report) => {
		const page = (id: string): string => {
			const { files } = engine.report({ report: id, formats: ['html'] });
			// The app's own has its name for a title, which only the page's <title> shows.
			return reportHash((files[0]?.text ?? '').replace(/<title>[^]*?<\/title>/, ''), '/workspace');
		};
		const files = { 'plan.tjp': PLAN };
		const before = engine.openReports({ files, entry: 'plan.tjp', extra: readyText(options) });
		expect(before.ok).toBe(true);
		const shown = page(readyId(report));
		const { snap, index } = setup(files);
		const taken = before.reports.filter((r) => !r.extra).map((r) => r.name);
		const added = textsAfter(snap, applyIntent(snap, index, { type: 'addReport', report, options, taken }));
		const after = engine.openReports({ files: added, entry: 'plan.tjp' });
		expect(after.messages.filter((m) => m.level === 'error')).toEqual([]);
		expect(after.reports).toHaveLength(2);
		const mine = after.reports[1];
		expect(mine?.name).toBe(report === 'status' ? 'Status 2' : READY_NAMES[report]);
		expect(page(mine?.id ?? '')).toBe(shown);
		const tasks = (f: Record<string, string>) =>
			engine.schedule({ files: f, entry: 'plan.tjp', revision: 1 }).tasks.map((t) => t.scenarios);
		expect(tasks(added as Record<string, string>)).toEqual(tasks(files));
	}, 30_000);
});
