// SPDX-License-Identifier: GPL-2.0-or-later
// Any file: whole ones, and those cut or changed anywhere, never throw, and what is read becomes a plan the
// grammar reads without an error, with each task of the file in it or in the notes.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../../workspace/workspace';
import { localDiagnostics } from '../../tjp/diagnostics';
import { buildIndex } from '../../tjp/index';
import { convertProject } from './convert';
import { MAX_NAMES } from './notes';
import { isTaken, readProject } from './read';
import { FIXTURES, fixtureBytes } from './testing/fixtures';
import { anyProject } from './testing/random';
import type { Imported, NoteKind } from './types';

function problems(i: Imported): readonly unknown[] {
	const ws = createWorkspace({ entry: i.entry, files: Object.fromEntries(i.files) }).snapshot();
	return localDiagnostics(ws, buildIndex(ws, undefined, { cache: null }));
}
/** Kinds with nothing to name. */
const UNNAMED = new Set<NoteKind>([
	'project-notes',
	'scheduled-from-finish',
	'too-many-exceptions',
]);

/** Reads and converts; throws only for a mistake of the import. */
function run(bytes: Uint8Array): Imported | null {
	const r = readProject(bytes);
	if (!r.ok) return null;
	const i = convertProject(r.project, 'Europe/Berlin');
	const tasks = r.project.tasks.filter(isTaken).length;
	for (const { kind, count, names } of i.notes) {
		const named = UNNAMED.has(kind) ? 0 : Math.min(count, MAX_NAMES);
		expect([kind, names.length, names.includes('')]).toEqual([kind, named, false]);
	}
	const text = i.files.get(i.entry) ?? '';
	expect((text.match(/^ *task /gm) ?? []).length).toBeGreaterThanOrEqual(tasks);
	return i;
}

/** The links of a plan, without those of the milestones the import adds (starts.ts). */
function linksIn(plan: string): number {
	let n = 0;
	let name = '';
	for (const line of plan.split('\n')) {
		name = /^ *task \S+ "(.*)"/.exec(line)?.[1] ?? name;
		const list = /^ *(?:depends|precedes) (.*)$/.exec(line)?.[1];
		if (list === undefined || name.endsWith(': start')) continue;
		n += list
			.split(', ')
			.filter((ref) => !/(^|[!.])(start|\w+_earliest_start)(_\d+)?( |$)/.test(ref)).length;
	}
	return n;
}

describe('any file', () => {
	it.each(FIXTURES)('%s has a name for each it counts, or none', (name) => {
		expect(run(fixtureBytes(name))).not.toBeNull();
	});

	it('of Project becomes a plan without a mistake in it', () => {
		fc.assert(
			fc.property(anyProject, (text) => {
				const i = run(new TextEncoder().encode(text));
				if (i) expect(problems(i), i.files.get(i.entry)).toEqual([]);
			}),
			{ numRuns: 150 },
		);
	});

	it('has each link, person and assignment in the plan or in the notes, once', () => {
		fc.assert(
			fc.property(anyProject, (text) => {
				// Those of a task that is switched off go with it, and one person is once on a task.
				const r = readProject(
					new TextEncoder().encode(text.replaceAll('<Active>0<', '<Active>1<')),
				);
				if (!r.ok) throw new Error(r.reason);
				const pairs = new Map(
					r.project.assignments.map((a) => [`${a.taskUid} ${a.resourceUid}`, a]),
				);
				const p = { ...r.project, assignments: [...pairs.values()] };
				const i = convertProject(p, null);
				const plan = i.files.get(i.entry) ?? '';
				const noted = (...kinds: readonly NoteKind[]): number =>
					i.notes.reduce((n, x) => n + (kinds.includes(x.kind) ? x.count : 0), 0);

				expect(
					linksIn(plan) +
						noted('link-lost', 'link-group', 'link-twice', 'link-loop', 'group-start') +
						noted('start-to-finish', 'finish-to-finish'),
					plan,
				).toBe(p.tasks.reduce((n, t) => n + t.links.length, 0));
				const people = (plan.match(/^resource /gm) ?? []).length;
				expect(people + noted('material', 'cost-resource')).toBe(p.resources.length);
				const allocated = [...plan.matchAll(/^ *allocate (.*)$/gm)];
				expect(
					allocated.reduce((n, [, list = '']) => n + list.split(', ').length, 0) +
						noted('material-use', 'group-people', 'milestone-people', 'no-units'),
					plan,
				).toBe(p.assignments.length);
			}),
			{ numRuns: 300 },
		);
	});

	it('cut anywhere is cut off', () => {
		fc.assert(
			fc.property(anyProject, fc.double({ min: 0, max: 1, noNaN: true }), (text, part) => {
				const all = new TextEncoder().encode(text);
				const n = Math.floor(part * (all.length - '</Project>'.length));
				const r = readProject(all.slice(0, n));
				expect(r.ok ? 'ok' : r.reason).toMatch(n < 60 ? /./ : /^cut-off$/);
			}),
			{ numRuns: 200 },
		);
	});

	const change = fc.record({
		at: fc.double({ min: 0, max: 1, noNaN: true }),
		length: fc.integer({ min: 0, max: 40 }),
		put: fc.oneof(
			fc.constantFrom(
				'<',
				'>',
				'</',
				'&',
				'&#0;',
				'&#xD800;',
				']]>',
				'<!--',
				'"',
				'\0',
				'${x}',
				'$(X)',
				'\\',
			),
			fc.constantFrom('99999999999999999999', '-1', '0', '1e308', 'NaN', '9999-12-31T23:59:00'),
			fc.string({ maxLength: 10, unit: 'binary' }),
		),
		repeat: fc.constantFrom(1, 1, 1, 50),
	});
	it('changed anywhere is read or refused, never a mistake', () => {
		const files = fc.oneof(
			anyProject,
			fc.constantFrom(...FIXTURES).map((n) => new TextDecoder().decode(fixtureBytes(n))),
		);
		fc.assert(
			fc.property(files, fc.array(change, { minLength: 1, maxLength: 6 }), (file, changes) => {
				let text = file;
				for (const c of changes) {
					// Mostly the text of an element, so that most files can still be read.
					const from = text.indexOf('>', Math.floor(c.at * text.length)) + 1;
					const end = text.indexOf('<', from);
					const to = c.length < 30 ? (end < 0 ? from : end) : from + c.length;
					text = text.slice(0, from) + c.put.repeat(c.repeat) + text.slice(to);
				}
				const i = run(new TextEncoder().encode(text));
				if (i) expect(problems(i), i.files.get(i.entry)).toEqual([]);
			}),
			{ numRuns: 400 },
		);
	});

	it('of random bytes is refused', () => {
		fc.assert(
			fc.property(fc.uint8Array({ maxLength: 300 }), (bytes) => {
				expect(readProject(bytes).ok).toBe(false);
			}),
		);
	});
});
