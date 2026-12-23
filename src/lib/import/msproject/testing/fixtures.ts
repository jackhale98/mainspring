// SPDX-License-Identifier: GPL-2.0-or-later
/** The written project files in tests/fixtures/msproject, with the plan each becomes. Only tests import it. */
import fs from 'node:fs';
import path from 'node:path';
import { convertProject } from '../convert';
import { readProject } from '../read';
import { projectXml } from './random';
import type { Imported, MspProject } from '../types';

const DIR = path.resolve(import.meta.dirname, '../../../../../tests/fixtures/msproject');

export const FIXTURES: readonly string[] = fs
	.readdirSync(DIR)
	.filter((f) => f.endsWith('.xml'))
	.map((f) => f.slice(0, -4))
	.sort();
export const fixtureBytes = (name: string): Uint8Array =>
	fs.readFileSync(path.join(DIR, `${name}.xml`));
/** `<name>.tjp`, the plan it becomes. */
export const planPath = (name: string): string => path.join(DIR, `${name}.tjp`);

export function readText(text: string): MspProject {
	const r = readProject(new TextEncoder().encode(text));
	if (!r.ok) throw new Error(r.reason);
	return r.project;
}
export const importText = (text: string, zone: string | null = null): Imported =>
	convertProject(readText(text), zone);
export function importFixture(name: string, zone: string | null = null): Imported {
	const r = readProject(fixtureBytes(name));
	if (!r.ok) throw new Error(`${name}: ${r.reason}`);
	return convertProject(r.project, zone);
}
/** A small share for years that has to wait until the same person's other work of years is done. */
export const LATE_SHARE = projectXml([
	['StartDate', '2026-03-02T08:00:00'],
	[
		'Tasks',
		[
			[
				'Task',
				[
					['UID', 1],
					['Name', 'Support'],
					['Priority', 100],
					['Duration', 'PT8000H0M0S'],
				],
			],
			[
				'Task',
				[
					['UID', 2],
					['Name', 'Build'],
					['Duration', 'PT8000H0M0S'],
				],
			],
		],
	],
	[
		'Resources',
		[
			[
				'Resource',
				[
					['UID', 1],
					['Name', 'Ana Alves'],
				],
			],
		],
	],
	[
		'Assignments',
		[
			[
				'Assignment',
				[
					['TaskUID', 1],
					['ResourceUID', 1],
					['Units', 0.1],
					['Work', 'PT800H0M0S'],
				],
			],
			[
				'Assignment',
				[
					['TaskUID', 2],
					['ResourceUID', 1],
					['Units', 1],
					['Work', 'PT8000H0M0S'],
				],
			],
		],
	],
]);
export const planOf = (i: Imported): string => i.files.get(i.entry) ?? '';
/** `kind: names`, or the count for a kind without names. */
export const notesOf = (i: Imported): Record<string, readonly string[] | number> =>
	Object.fromEntries(i.notes.map((n) => [n.kind, n.names.length > 0 ? n.names : n.count]));
