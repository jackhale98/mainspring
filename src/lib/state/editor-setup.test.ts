// SPDX-License-Identifier: GPL-2.0-or-later
// @vitest-environment jsdom
import { historyField } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { foldedRanges } from '@codemirror/language';
import { EditorView, keymap } from '@codemirror/view';
import { describe, expect, it, vi } from 'vitest';
import { strings } from '../strings';
import { workspaceExtensions } from '../tjp/cm';
import { tjpLanguageSupport } from '../tjp/cm/language';
import { createWorkspace } from '../workspace/workspace';
import { editorSetup, toggleFoldAt } from './editor-setup';

describe('editorSetup', () => {
	const state = EditorState.create({ doc: 'task t "T"\n', extensions: [editorSetup('plan.tjp')] });

	it('wraps lines and names the editor after its file', () => {
		const attrs = state.facet(EditorView.contentAttributes).flatMap((a) => {
			const v = typeof a === 'function' ? a(null as never) : a;
			return v ? Object.entries(v) : [];
		});
		expect(attrs).toContainEqual(['class', 'cm-lineWrapping']);
		expect(attrs).toContainEqual(['aria-label', strings.editor.label('plan.tjp')]);
	});

	it('leaves Tab unbound, so the keyboard can leave the editor', () => {
		const keys = state.facet(keymap).flat();
		expect(keys.length).toBeGreaterThan(10);
		expect(keys.filter((k) => k.key === 'Tab' || k.mac === 'Tab')).toEqual([]);
	});

	it('binds Mod-Z, Mod-Shift-Z and Mod-Y to the given history, and no CodeMirror history', () => {
		const h = { undo: vi.fn(() => true), redo: vi.fn(() => true) };
		const s = EditorState.create({ extensions: [editorSetup('plan.tjp', h)] });
		const keys = s.facet(keymap).flat();
		for (const k of ['Mod-z', 'Mod-Shift-z', 'Mod-y']) {
			expect(keys.filter((b) => b.key === k || b.mac === k)).toHaveLength(1);
		}
		expect(keys.some((b) => b.key === 'Mod-u')).toBe(false);
		keys.find((b) => b.key === 'Mod-z')?.run?.({} as never);
		keys.find((b) => b.key === 'Mod-y')?.run?.({} as never);
		expect([h.undo.mock.calls.length, h.redo.mock.calls.length]).toEqual([1, 1]);
		expect(s.field(historyField, false)).toBeUndefined();
	});

	it('builds a workspace with the editor setup and the TJP extensions together', () => {
		const ws = createWorkspace(
			{ entry: 'plan.tjp', files: { 'plan.tjp': 'project p "P" 2026-01-05 +1m\n' } },
			{
				extensions: (path, top) => [
					workspaceExtensions({ docs: () => ({ table: [], engine: null, loading: false }) })(
						path,
						top,
					),
					editorSetup(path),
				],
			},
		);
		expect(ws.state('plan.tjp').doc.toString()).toContain('project');
	});
});

describe('toggleFoldAt (a click or tap on a line number)', () => {
	const doc = [
		'task a "A" {',
		'  task b "B" {',
		'    effort 1d',
		'  }',
		'}',
		'resource r "R"',
		'',
	].join('\n');
	const view = (): EditorView =>
		new EditorView({
			state: EditorState.create({
				doc,
				extensions: [tjpLanguageSupport(), editorSetup('plan.tjp')],
			}),
		});
	const folds = (v: EditorView): Array<[number, number]> => {
		const out: Array<[number, number]> = [];
		foldedRanges(v.state).between(0, v.state.doc.length, (a, b) => void out.push([a, b]));
		return out;
	};
	const lineStart = (v: EditorView, n: number): number => v.state.doc.line(n).from;

	it('folds a block from its first line, and the same tap unfolds it', () => {
		const v = view();
		try {
			expect(toggleFoldAt(v, lineStart(v, 1))).toBe(true);
			expect(folds(v)).toHaveLength(1);
			expect(v.state.doc.lineAt(folds(v)[0]![0]).number).toBe(1);
			expect(toggleFoldAt(v, lineStart(v, 1))).toBe(true);
			expect(folds(v)).toEqual([]);
		} finally {
			v.destroy();
		}
	});

	it('ignores a line that cannot fold, and an inner fold leaves its parent alone', () => {
		const v = view();
		try {
			expect(toggleFoldAt(v, lineStart(v, 6))).toBe(false);
			expect(toggleFoldAt(v, lineStart(v, 3))).toBe(false);
			expect(toggleFoldAt(v, lineStart(v, 2))).toBe(true);
			expect(folds(v).map(([a]) => v.state.doc.lineAt(a).number)).toEqual([2]);
			// The closing line of the folded inner block is not a fold of its own.
			expect(toggleFoldAt(v, lineStart(v, 5))).toBe(false);
			expect(folds(v)).toHaveLength(1);
		} finally {
			v.destroy();
		}
	});
});
