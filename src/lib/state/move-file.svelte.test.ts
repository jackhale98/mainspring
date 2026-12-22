// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// "Move to file…" in the app (phase-4.md 38; T37), on the real AppState over the fake engine: the files
// offered, a refusal that changes nothing and says why, a move as one undo step, and a move to a new
// file, which Undo leaves in the plan, empty and "Not included".
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Sample } from '../workspace/samples';
import { FakeEngineClient, flush } from '../workspace/testing/fake-engine-client';
import { AppState } from './app.svelte';
import { moveAnswer, moveTargets, moveToFile } from './move-file';

const FILES = {
	'plan.tjp': [
		'project p "P" 2026-01-05 +1m',
		'resource dev "Dev"',
		'include "lib/b.tji"',
		'include "lib/a.tji"',
		'task a "Alpha" { effort 1d allocate dev }',
		'task b "Beta" { effort 1d allocate dev }',
		'',
	].join('\n'),
	'lib/a.tji': 'task x "X" { duration 1d }\n',
	'lib/b.tji': 'task y "Y" { duration 1d }\n',
	'loose.tji': '# nothing includes this\n',
};
const ALPHA = { kind: 'task', id: 'a' } as const;

let app: AppState | null = null;
afterEach(() => {
	app?.dispose();
	app = null;
});

async function open(): Promise<AppState> {
	const sample: Sample = {
		id: 'one' as Sample['id'],
		label: 'one',
		load: () => Promise.resolve({ entry: 'plan.tjp', files: FILES }),
	};
	app = new AppState({
		client: new FakeEngineClient(),
		samples: [sample],
		initial: 'one',
		keyTarget: null,
	});
	await flush();
	await vi.waitFor(() => expect(app?.run?.index).toBeTruthy());
	return app;
}
const texts = (a: AppState) => a.workspace!.texts();

describe('moveTargets', () => {
	it('offers the main file, then the included files by name, without its own or an unread one', async () => {
		const a = await open();
		expect(moveTargets(a, 'plan.tjp')).toEqual(['lib/a.tji', 'lib/b.tji']);
		expect(moveTargets(a, 'lib/a.tji')).toEqual(['plan.tjp', 'lib/b.tji']);
	});
});

describe('moveAnswer', () => {
	it('is yes for an included file and for a good new name', async () => {
		const a = await open();
		expect(moveAnswer(a, ALPHA, 'lib/a.tji', false).issue).toBeNull();
		expect(moveAnswer(a, ALPHA, 'parts/new.tji', true).issue).toBeNull();
	});

	it('says why a new name cannot be, and answers for a read-only plan', async () => {
		const a = await open();
		for (const [name, code] of [
			['lib/a.tji', 'exists'],
			['notes.txt', 'bad-suffix'],
			['../x.tji', 'invalid'],
		] as const) {
			const { issue } = moveAnswer(a, ALPHA, name, true);
			expect(issue?.code).toBe(code);
			expect(issue?.message).not.toBe('');
		}
		const host = {
			workspace: a.workspace,
			readOnly: true,
			edits: a.edits,
			ensureIndex: () => a.ensureIndex(),
		};
		expect(moveAnswer(host, ALPHA, 'lib/a.tji', false).issue?.code).toBe('no-plan');
	});
});

describe('moveToFile', () => {
	it('moves a task as one undo step', async () => {
		const a = await open();
		expect((await moveToFile(a, ALPHA, 'Alpha', 'lib/a.tji', false)).issue).toBeNull();
		expect(texts(a)['plan.tjp']).not.toContain('"Alpha"');
		expect(texts(a)['lib/a.tji']).toContain('task a "Alpha"');
		a.history.undo();
		expect(texts(a)).toEqual(FILES);
	});

	it('makes the new file, includes it and moves there; Undo leaves the file, not included', async () => {
		const a = await open();
		expect((await moveToFile(a, ALPHA, 'Alpha', 'parts/new.tji', true)).issue).toBeNull();
		expect(texts(a)['parts/new.tji']).toContain('task a "Alpha"');
		expect(texts(a)['plan.tjp']).toContain('include "parts/new.tji"');
		a.history.undo();
		expect(texts(a)).toEqual({ ...FILES, 'parts/new.tji': '' });
		await vi.waitFor(() => expect(a.unlinked.has('parts/new.tji')).toBe(true));
	});

	it('changes nothing when it is refused', async () => {
		const a = await open();
		const r = await moveToFile(a, ALPHA, 'Alpha', 'lib/a.tji', true);
		expect(r.issue?.code).toBe('exists');
		expect(texts(a)).toEqual(FILES);
		expect(a.history.canUndo).toBe(false);
	});
});
