// SPDX-License-Identifier: GPL-2.0-or-later
/** The written project files in tests/fixtures/msproject, with the plan each becomes. Only tests import it. */
import fs from 'node:fs';
import path from 'node:path';
import { convertProject } from '../convert';
import { readProject } from '../read';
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
export const planOf = (i: Imported): string => i.files.get(i.entry) ?? '';
/** `kind: names`, or the count for a kind without names. */
export const notesOf = (i: Imported): Record<string, readonly string[] | number> =>
	Object.fromEntries(i.notes.map((n) => [n.kind, n.names.length > 0 ? n.names : n.count]));
