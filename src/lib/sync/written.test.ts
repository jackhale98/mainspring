// SPDX-License-Identifier: GPL-2.0-or-later
// The commit message names what the text changed and the schedule does not show (written.ts): from
// two real plan texts, through the index, to the clauses.
import { describe, expect, it } from 'vitest';
import { buildIndex } from '../tjp/index';
import { createWorkspace } from '../workspace/workspace';
import { personClauses, taskClauses, writtenFacts } from './written';

function facts(text: string) {
	const snap = createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': text } }).snapshot();
	return writtenFacts(buildIndex(snap), snap.files);
}
const plan = (task: string, person = '') =>
	`project p "P" 2026-01-05 +8w\nresource r "Rae" { ${person} }\ntask a "A" { duration 1d }\ntask b "Build" {\n${task}\n}\n`;
const task = (before: string, after: string): string[] =>
	taskClauses('Build', facts(plan(before)).tasks.get('b')!, facts(plan(after)).tasks.get('b')!);

describe('taskClauses', () => {
	it('names progress with its value', () => {
		expect(task('effort 5d', 'effort 5d\ncomplete 40')).toEqual(["set 'Build' to 40 % complete"]);
		expect(task('complete 40', 'complete 75')).toEqual(["set 'Build' to 75 % complete"]);
		expect(task('complete 40', '')).toEqual(["clear the progress of 'Build'"]);
	});

	it('names a size with both values, and a new kind of size once', () => {
		expect(task('effort 3d', 'effort 5d')).toEqual(["change the effort of 'Build' from 3d to 5d"]);
		expect(task('', 'effort 5d')).toEqual(["set the effort of 'Build' to 5d"]);
		expect(task('effort 3d', 'length 4d')).toEqual(["set the length of 'Build' to 4d"]);
		expect(task('effort 3d', '')).toEqual(["change the effort of 'Build'"]);
	});

	it('names the other settings in one clause, links among them, but not an allocation', () => {
		expect(task('', 'journalentry 2026-01-06 "Waiting"')).toEqual(["change the status of 'Build'"]);
		expect(task('', 'priority 700\nnote "Soon"\ndepends !a')).toEqual([
			"change the links, note and priority of 'Build'",
		]);
		expect(task('effort 1d', 'effort 1d\nallocate r')).toEqual([]);
	});

	it('says nothing for spaces, comments and order alone', () => {
		expect(task('effort 5d\ncomplete 40', '  complete   40 # half\n  effort 5d')).toEqual([]);
	});
});

describe('personClauses', () => {
	it('names time off, and other settings', () => {
		const people = (a: string, b: string) =>
			personClauses(
				'Rae',
				facts(plan('', a)).people.get('r')!,
				facts(plan('', b)).people.get('r')!,
			);
		expect(people('', 'leaves annual 2026-02-02')).toEqual(['change the time off of Rae']);
		expect(people('', 'efficiency 0.5')).toEqual(['change the settings of Rae']);
		expect(people('efficiency 0.5', 'efficiency 0.5')).toEqual([]);
	});
});
