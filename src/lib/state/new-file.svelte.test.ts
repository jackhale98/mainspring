// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// "New file…" in the app (phase-4.md 21; T27b), on the real AppState over the fake engine: the
// name and include checks give their sentences and create nothing; Create adds the file, writes the
// include line and opens the file; Undo takes only the include line out, so the file stays in the
// list and is `unlinked` ("Not included"); Redo brings the line back; a reopened plan forgets it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newFileStrings as N } from '../strings-newfile';
import type { Sample } from '../workspace/samples';
import { FakeEngineClient, flush } from '../workspace/testing/fake-engine-client';
import { AppState } from './app.svelte';
import { completeName, createNewFile, newFileIssue, type NewFileHost } from './new-file';

const PLAN = [
	'project p "P" 2026-01-05 +1m',
	'include "lib/a.tji"',
	'task a "Alpha" { effort 1d }',
	'',
].join('\n');
const FILES = { 'plan.tjp': PLAN, 'lib/a.tji': 'task x "X" { effort 1d }\n' };

const sample = (id: string, files: Record<string, string>): Sample => ({
	id: id as Sample['id'],
	label: id,
	load: () => Promise.resolve({ entry: 'plan.tjp', files }),
});

let app: AppState | null = null;
afterEach(() => {
	vi.restoreAllMocks();
	app?.dispose();
	app = null;
});

async function open(files: Record<string, string> = FILES): Promise<AppState> {
	const client = new FakeEngineClient();
	app = new AppState({
		client,
		samples: [sample('one', files), sample('two', { 'plan.tjp': PLAN })],
		initial: 'one',
		keyTarget: null,
	});
	await flush();
	// A plan with a syntax error still has an index, which is all the checks read.
	await vi.waitFor(() => expect(app?.run?.index).toBeTruthy());
	return app;
}
const entry = (a: AppState): string =>
	a.workspace?.snapshot().files.get('plan.tjp')?.text.toString() ?? '';

describe('completeName', () => {
	it('trims, and adds .tji only where the last part has no extension', () => {
		expect(completeName('  people ')).toBe('people.tji');
		expect(completeName('parts/build')).toBe('parts/build.tji');
		expect(completeName('a.tji')).toBe('a.tji');
		expect(completeName('main.tjp')).toBe('main.tjp');
		expect(completeName('parts/')).toBe('parts/');
		expect(completeName('')).toBe('');
	});
});

describe('newFileIssue', () => {
	it('gives one sentence for each reason a name is refused, and null for a good one', async () => {
		const a = await open();
		expect(newFileIssue(a, 'people.tji', 'people')).toBeNull();
		expect(newFileIssue(a, 'parts/build.tji', 'tasks')).toBeNull();
		const cases: Array<[string, string]> = [
			['../x.tji', 'invalid'],
			['a\\b.tji', 'invalid'],
			['main.tjp', 'bad-suffix'],
			['notes.txt', 'bad-suffix'],
			['x${y}.tji', 'unsafe'],
			['lib/a.tji', 'exists'],
			['LIB/A.tji', 'exists'],
			['lib', 'bad-suffix'],
			['lib/a.tji/b.tji', 'clash'],
		];
		for (const [name, code] of cases) {
			const issue = newFileIssue(a, name, 'people');
			expect(issue?.code, name).toBe(code);
			expect(issue?.message, name).not.toBe('');
		}
		expect(newFileIssue(a, 'lib/a.tji', 'people')?.message).toBe(N.nameProblems.exists);
	});

	it('says the include refusal before anything is created (a syntax error where a Tasks include goes)', async () => {
		const a = await open({ 'plan.tjp': `${PLAN}task {{ {\n`, 'lib/a.tji': FILES['lib/a.tji'] });
		const before = a.files;
		const issue = newFileIssue(a, 'tasks.tji', 'tasks');
		expect(issue?.code).toBe('include:syntax-error');
		expect(issue?.message).toBe(N.includeProblem('syntax-error'));
		const r = await createNewFile(a, 'tasks.tji', 'tasks');
		expect(r.status).toBe('refused');
		expect(a.files).toBe(before);
		expect(a.workspace?.snapshot().files.has('tasks.tji')).toBe(false);
	});

	it('is the no-plan sentence on a read-only tab', async () => {
		const a = await open();
		a.readOnly = true;
		expect(newFileIssue(a, 'x.tji', 'people')?.message).toBe(N.noPlan);
	});
});

describe('createNewFile', () => {
	it('adds the file, writes the include for its kind and opens it', async () => {
		const a = await open();
		const r = await createNewFile(a, 'people.tji', 'people');
		expect(r).toEqual({ status: 'created', included: true });
		// People and settings: right after the header (before the include of a file with tasks).
		expect(entry(a)).toBe(
			PLAN.replace('\ninclude "lib/a.tji"', '\ninclude "people.tji"\ninclude "lib/a.tji"'),
		);
		expect(a.files).toEqual(['plan.tjp', 'people.tji', 'lib/a.tji']);
		expect(a.activeFile).toBe('people.tji');
		expect(a.unlinked.size).toBe(0);
		const t = await createNewFile(a, 'parts/more.tji', 'tasks');
		expect(t).toEqual({ status: 'created', included: true });
		expect(entry(a).trimEnd().endsWith('include "parts/more.tji"')).toBe(true);
		expect(a.activeFile).toBe('parts/more.tji');
	});

	it('Undo takes only the include line out: the file stays, marked, and Redo brings the line back', async () => {
		const a = await open();
		await createNewFile(a, 'people.tji', 'people');
		const ws = a.workspace;
		expect(a.history.undo()).toBe(true);
		expect(entry(a)).toBe(PLAN);
		expect(ws?.snapshot().files.has('people.tji')).toBe(true);
		expect(a.files).toEqual(['plan.tjp', 'lib/a.tji', 'people.tji']);
		expect([...a.unlinked]).toEqual(['people.tji']);
		// Typing in the kept file still works, and the file stays out of the plan.
		expect(a.history.redo()).toBe(true);
		expect(entry(a)).toContain('include "people.tji"');
		expect(a.files).toEqual(['plan.tjp', 'people.tji', 'lib/a.tji']);
		expect(a.unlinked.size).toBe(0);
	});

	it('marks no file when the graph may miss an include (a macro-named include)', async () => {
		const a = await open();
		await createNewFile(a, 'people.tji', 'people');
		const ws = a.workspace;
		if (!ws) throw new Error('no workspace');
		a.history.undo();
		expect(a.unlinked.size).toBe(1);
		const text = ws.state('plan.tjp').doc.length;
		ws.commit(
			'plan.tjp',
			ws.state('plan.tjp').update({
				changes: { from: text, insert: 'macro m [include "x.tji"]\n' },
			}),
			'typing',
		);
		await vi.waitFor(() => expect(a.unlinked.size).toBe(0));
		expect(a.files).toContain('people.tji');
	});

	it('a reopened plan starts again without the file or the mark', async () => {
		const a = await open();
		await createNewFile(a, 'people.tji', 'people');
		a.history.undo();
		expect(a.unlinked.size).toBe(1);
		// The plan was edited: opening another one asks first.
		vi.spyOn(window, 'confirm').mockReturnValue(true);
		await a.openSample('two');
		expect(a.files).toEqual(['plan.tjp']);
		expect(a.unlinked.size).toBe(0);
	});

	it('names its undo step "Include <file>"', async () => {
		const a = await open();
		await createNewFile(a, 'people.tji', 'people');
		expect(a.history.items().at(-1)?.label).toBe('Include people.tji');
	});
});

describe('a check that passed, then the text changed', () => {
	it('refuses Create, and no file exists', async () => {
		const a = await open();
		expect(newFileIssue(a, 'late.tji', 'tasks')).toBeNull();
		const ws = a.workspace;
		if (!ws) throw new Error('no workspace');
		// A syntax error typed at the end, after the check passed.
		ws.commit(
			'plan.tjp',
			ws.state('plan.tjp').update({
				changes: { from: ws.state('plan.tjp').doc.length, insert: 'task {{ {\n' },
			}),
			'typing',
		);
		const files = a.files;
		const r = await createNewFile(a, 'late.tji', 'tasks');
		expect(r.status).toBe('refused');
		expect(ws.snapshot().files.has('late.tji')).toBe(false);
		expect(a.files).toBe(files);
	});

	it('keeps the file, marked, when the include is refused after all', async () => {
		const a = await open();
		const host: NewFileHost = {
			workspace: a.workspace,
			readOnly: false,
			edits: { dispatch: () => Promise.resolve({ status: 'cancelled' as const }) },
			ensureIndex: () => a.ensureIndex(),
			openFile: (p) => a.openFile(p),
		};
		const r = await createNewFile(host, 'orphan.tji', 'people');
		expect(r).toEqual({ status: 'created', included: false });
		expect(a.workspace?.snapshot().files.has('orphan.tji')).toBe(true);
		expect(a.activeFile).toBe('orphan.tji');
		expect([...a.unlinked]).toEqual(['orphan.tji']);
	});
});

describe('which files the switcher lists', () => {
	it('lists the included files, then the .tji files nothing includes, and no other .tjp file', async () => {
		const client = new FakeEngineClient();
		app = new AppState({
			client,
			samples: [
				sample('one', {
					'plan.tjp': PLAN,
					'lib/a.tji': 'task x "X" { effort 1d }\n',
					'other.tjp': 'project o "O" 2026-01-05 +1m\n',
					'old.tji': 'resource r "R"\n',
				}),
			],
			initial: 'one',
			keyTarget: null,
		});
		await flush();
		await vi.waitFor(() => expect(app?.run?.index).toBeTruthy());
		expect(app.files).toEqual(['plan.tjp', 'lib/a.tji', 'old.tji']);
		expect([...app.unlinked]).toEqual(['old.tji']);
	});
});
