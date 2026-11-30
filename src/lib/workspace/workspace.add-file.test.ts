// SPDX-License-Identifier: GPL-2.0-or-later
// Workspace.addFile (phase-4.md 21, 22): a file with its text, validated like a new path on a disk
// that may ignore case; one version bump, listeners told with origin 'file' and the path in
// `added`; not an undo step; the include graph walked again, so an include that already names the
// path reaches it.
import { describe, expect, it } from 'vitest';
import { applyEdit, applyIntent } from '../tjp/edit/apply';
import { buildIndex } from '../tjp/index';
import { createHistory } from './history';
import { notIncluded } from './includes';
import { createWorkspace, type ChangeInfo, type ChangeOrigin } from './workspace';

const PLAN = 'project p "P" 2026-01-05 +1m\ninclude "lib/a.tji"\n';
const seed = () =>
	createWorkspace({
		entry: 'plan.tjp',
		files: { 'plan.tjp': PLAN, 'lib/a.tji': 'task a "A" { effort 1d }\n' },
	});

describe('Workspace.addFile', () => {
	it('adds the file with its text, outside the include graph, and tells the listeners', () => {
		const ws = seed();
		const before = ws.snapshot();
		const seen: Array<{ origin: ChangeOrigin; info: ChangeInfo; version: number }> = [];
		ws.subscribe((s, origin, info) => seen.push({ origin, info, version: s.version }));
		expect(ws.addFile('parts/people.tji', 'resource r "R"\r\n')).toBe('added');
		const snap = ws.snapshot();
		expect(snap.version).toBe(before.version + 1);
		expect(seen).toEqual([
			{
				origin: 'file',
				info: { paths: [], transactions: [], reconfigured: [], added: ['parts/people.tji'] },
				version: snap.version,
			},
		]);
		expect(ws.texts()['parts/people.tji']).toBe('resource r "R"\r\n');
		expect(ws.state('parts/people.tji').doc.toString()).toBe('resource r "R"\r\n');
		expect(snap.files.get('parts/people.tji')?.top).toBe('global');
		expect(notIncluded(snap.includes, snap.files.keys())).toEqual(['parts/people.tji']);
		// Files already there keep their objects and versions; nothing is in the change log.
		expect(snap.files.get('lib/a.tji')).toBe(before.files.get('lib/a.tji'));
		expect(ws.changesSince(before.version).size).toBe(0);
	});

	it('refuses an invalid path, a file that is not a plan file, or one that exists in any case', () => {
		const ws = seed();
		const v = ws.snapshot().version;
		expect(ws.addFile('../x.tji', '')).toBe('invalid');
		expect(ws.addFile('notes.txt', '')).toBe('bad-suffix');
		expect(ws.addFile('lib/a.tji', '')).toBe('exists');
		expect(ws.addFile('LIB/A.tji', '')).toBe('exists');
		expect(ws.addFile('Lib/b.tji', '')).toBe('clash');
		expect(ws.addFile('plan.tjp/x.tji', '')).toBe('clash');
		expect(ws.addFile('lib.tji', '')).toBe('added');
		expect(ws.addFile('other.tjp', '')).toBe('added');
		expect(ws.snapshot().version).toBe(v + 2);
	});

	it("reaches a file an include already names, in that include's context", () => {
		const ws = createWorkspace({
			entry: 'plan.tjp',
			files: { 'plan.tjp': 'project p "P" 2026-01-05 +1m {\n  include "set.tji"\n}\n' },
		});
		expect(ws.snapshot().includes.edges[0]?.problem).toBe('not-found');
		const reconfigured: string[] = [];
		ws.subscribe((_s, _o, info) => reconfigured.push(...info.reconfigured));
		expect(ws.addFile('set.tji', 'timezone "UTC"\n')).toBe('added');
		const snap = ws.snapshot();
		expect(snap.includes.edges[0]?.target).toBe('set.tji');
		expect(snap.files.get('set.tji')?.top).toBe('project');
		expect(reconfigured).toEqual(['set.tji']);
		expect(notIncluded(snap.includes, snap.files.keys())).toEqual([]);
	});

	it('is not an undo step: undo removes the include line and the file stays, not included', () => {
		const ws = seed();
		const h = createHistory(ws);
		expect(ws.addFile('people.tji', '')).toBe('added');
		expect(h.canUndo).toBe(false);
		const snap = ws.snapshot();
		const r = applyIntent(snap, buildIndex(snap, undefined, { cache: null }), {
			type: 'addInclude',
			file: 'people.tji',
			kind: 'people',
		});
		if (r.status !== 'edit') throw new Error(JSON.stringify(r));
		expect(applyEdit(ws, r.edit)).not.toBe('stale');
		expect(ws.texts()['plan.tjp']).toBe(
			'project p "P" 2026-01-05 +1m\ninclude "people.tji"\ninclude "lib/a.tji"\n',
		);
		expect(h.canUndo).toBe(true);
		expect(h.undo()).toMatchObject({ status: 'done' });
		expect(h.canUndo).toBe(false);
		expect(ws.texts()).toEqual({
			'plan.tjp': PLAN,
			'lib/a.tji': 'task a "A" { effort 1d }\n',
			'people.tji': '',
		});
		const after = ws.snapshot();
		expect(notIncluded(after.includes, after.files.keys())).toEqual(['people.tji']);
		expect(h.redo()).toMatchObject({ status: 'done' });
		expect(ws.texts()['plan.tjp']).toContain('include "people.tji"');
	});
});
