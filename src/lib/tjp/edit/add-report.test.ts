// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { ReadyOptions } from '../../reports/ready';
import { applyIntent } from './apply';
import './add-report';
import { setup, textsAfter } from './testing';
import type { IntentOf } from './types';

const OPTIONS: ReadyOptions = { scenario: null, first: 'plan', days: 60, tasks: 3, costs: false };
const intent = (more: Partial<IntentOf<'addReport'>> = {}): IntentOf<'addReport'> => ({
	type: 'addReport',
	report: 'milestones',
	options: OPTIONS,
	taken: [],
	...more,
});
const PLAN = `project p "P" 2026-01-05 +2m {
    timezone "UTC"
}
task a "Milestones" { milestone }
`;
function add(files: Record<string, string>, more?: Partial<IntentOf<'addReport'>>) {
	const { snap, index } = setup(files);
	return textsAfter(snap, applyIntent(snap, index, intent(more)));
}

describe('adding a ready-made report', () => {
	it('writes it at the end of the main file, in the plan’s own indentation', () => {
		const texts = add({
			'plan.tjp': `${PLAN}include "more.tji"\n# end\n`,
			'more.tji': 'task b "B" {}\n',
		});
		expect(texts['more.tji']).toBe('task b "B" {}\n');
		const text = texts['plan.tjp'] ?? '';
		expect(text.startsWith(`${PLAN}include "more.tji"\n`)).toBe(true);
		expect(text).toContain('# end\n');
		// A task of the name does not count: only a report's does.
		expect(text).toContain(`taskreport "Milestones" {
    headline "Milestones"
    formats html, csv
    columns name, start { title "Date" }, complete
    hidetask ~ismilestone(plan)
    sorttasks plan.start.up
}
`);
	});
	it('takes a name no report has: in any file, nested, or listed by the engine', () => {
		const name = (text: string) => /taskreport "(Milestones.*)" \{\n/.exec(text)?.[1];
		const own = `textreport frame "Frame" {\n  taskreport "Milestones" {\n    formats html\n  }\n}\n`;
		const two = { 'plan.tjp': `${PLAN}include "r.tji"\n`, 'r.tji': own };
		expect(name(add(two)['plan.tjp'] ?? '')).toBe('Milestones 2');
		expect(
			name(add({ 'plan.tjp': PLAN }, { taken: ['Milestones', 'Milestones 2'] })['plan.tjp'] ?? ''),
		).toBe('Milestones 3');
	});
});
