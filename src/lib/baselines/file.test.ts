// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { goldenResult } from '../schedule/explain-testing';
import { FILE_HEAD, parseBaselines, printBaseline } from './file';
import { isBaselinesPath, movedIds, withoutBaselines } from './path';
import { snapshotOf } from './snapshot';

const at = Date.UTC(2026, 2, 2, 14, 30) / 60_000;
const FILE = `# Baselines of plan.tjp, kept by Mainspring. TaskJuggler does not read this file.
#
# baseline b1 "Approved in \\"March\\"" 2026-03-02T14:30Z
# task design 2026-03-02T09:00Z 2026-03-20T17:00Z "Design"
# task design.research - - "Research" 2400 more
# a line of a later version
# end
# baseline b2 "Second" 2026-04-01T08:00Z
# task design 2026-03-02T09:00Z 2026-03-27T17:00Z
# end
`;

describe('the file of baselines', () => {
	it('reads names, times and tasks, and skips what it does not know', () => {
		const all = parseBaselines(FILE);
		expect(all.map((b) => [b.id, b.name, b.at, b.tasks.length])).toEqual([
			['b1', 'Approved in "March"', at, 2],
			['b2', 'Second', Date.UTC(2026, 3, 1, 8) / 60_000, 1],
		]);
		expect(all[0]?.tasks[1]).toEqual({
			id: 'design.research',
			name: 'Research',
			start: null,
			end: null,
			cost: 2400,
		});
		expect(all[1]?.tasks[0]?.name).toBe('design');
		const [b] = all;
		expect(FILE.slice(b?.nameAt.from, b?.nameAt.to)).toBe('"Approved in \\"March\\""');
		expect(FILE.slice(0, b?.from) + FILE.slice(b?.to)).toBe(
			FILE.replace(/# baseline b1[^]*?# end\n/, ''),
		);
	});

	it('reads a file with CRLF, and one cut in a merge: up to the next baseline', () => {
		const strip = (t: string) => parseBaselines(t).map(({ id, name, tasks }) => [id, name, tasks]);
		expect(strip(FILE.replace(/\n/g, '\r\n'))).toEqual(strip(FILE));
		const cut = parseBaselines(FILE.replace('# end\n', ''));
		expect(cut.map((b) => [b.id, b.tasks.length])).toEqual([
			['b1', 2],
			['b2', 1],
		]);
		expect(cut[0]?.to).toBe(cut[1]?.from);
	});

	it('takes the first of two with one id, and none from other text', () => {
		const twice = parseBaselines(FILE.replace('baseline b2', 'baseline b1'));
		expect(twice.map((b) => b.name)).toEqual(['Approved in "March"']);
		expect(parseBaselines('task a "A" { }\n# task a - -\n# baseline b1 no name\n')).toEqual([]);
	});

	it('gives back what was printed, for every task of a schedule', () => {
		const r = goldenResult('syn-05-scenarios-tree');
		const tasks = snapshotOf(r);
		expect(tasks.map((t) => t.id)).toEqual(r.tasks.map((t) => t.id));
		const lines = [...FILE_HEAD('plan.tjp'), ...printBaseline({ id: 'b1', name: 'B', at, tasks })];
		const [b] = parseBaselines(lines.join('\n'));
		expect(b?.tasks).toEqual(tasks);
	});
});

describe('the ids in it', () => {
	it('follow a moved task and those below it', () => {
		const map = (id: string): string => id.replace(/^design(?=\.|$)/, 'work.design');
		const next = movedIds(FILE, map).reduceRight(
			(t, x) => t.slice(0, x.from) + x.insert + t.slice(x.to),
			FILE,
		);
		expect(next).toBe(FILE.replace(/task design/g, 'task work.design'));
		expect(movedIds(FILE, (id) => id)).toEqual([]);
	});
});

it('is not in what the scheduler gets, unless a plan includes it', () => {
	const files = { 'plan.tjp': 'a', 'plan.baselines.tji': FILE, 'b.tji': 'b' };
	expect(isBaselinesPath('sub/plan.baselines.tji')).toBe(true);
	const sent = (entry: string, may: boolean) =>
		Object.keys(withoutBaselines(files, entry, () => may));
	expect(sent('plan.tjp', false)).toEqual(['plan.tjp', 'b.tji']);
	expect(sent('plan.tjp', true)).toEqual(Object.keys(files));
	expect(sent('other.tjp', false)).toEqual(Object.keys(files));
});
