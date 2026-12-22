// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorSelection, type EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspacePath } from '../../../engine/protocol';
import { createWorkspace, type Workspace } from '../../workspace/workspace';
import { buildIndex } from '../index/build';
import { NO_HINTS } from '../index/hints';
import type { SymbolIndex } from '../index/types';
import type { SourceRange } from '../tree';
import { definitionAt, definitionClick, goToDefinitionCommand } from './definition';
import { tjpEnv, workspaceExtensions } from './index';
import { TABLE_ONLY } from './testing';

const FILES: Record<string, string> = {
	'plan.tjp': [
		'project p "P" 2026-01-05 +2m',
		'flags urgent',
		'include "people.tji"',
		'task app "App" {',
		'  task design "Design" {',
		'    effort 5d',
		'    allocate dev',
		'  }',
		'  task build "Build" {',
		'    effort 5d',
		'    allocate dev',
		'    depends !design',
		'    flags urgent',
		'  }',
		'}',
		'supplement resource dev {',
		'  efficiency 1',
		'}',
		'task late "Late" {',
		'  depends app.nothing',
		'}',
		'',
	].join('\n'),
	'people.tji': 'resource team "Team" {\n  resource dev "Developer"\n}\n',
};

function open() {
	const onGoTo = vi.fn<(at: SourceRange | null) => void>();
	let index: SymbolIndex | null = null;
	const ws: Workspace = createWorkspace(
		{ entry: 'plan.tjp', files: FILES },
		{
			extensions: workspaceExtensions({
				docs: () => TABLE_ONLY,
				theme: false,
				workspace: (): Workspace | null => ws,
				index: () => index,
				onGoTo,
			}),
		},
	);
	index = buildIndex(ws.snapshot(), NO_HINTS);
	const state = (path: WorkspacePath = 'plan.tjp'): EditorState => {
		const s = ws.state(path);
		ensureSyntaxTree(s, s.doc.length, 5000);
		return s;
	};
	/** The declared text for the id just after `before`. */
	const from = (before: string, path: WorkspacePath = 'plan.tjp'): string | null => {
		const pos = (FILES[path] ?? '').indexOf(before) + before.length;
		const at = definitionAt(state(path), pos);
		return at && `${at.file} ${at.from} ${FILES[at.file]?.slice(at.from, at.to)}`;
	};
	return { ws, state, from, onGoTo };
}

const place = (file: string, before: string, id: string): string =>
	`${file} ${(FILES[file] ?? '').indexOf(before) + before.length} ${id}`;

describe('definitionAt', () => {
	it('finds a relative task id, a person in another file, a supplement and a flag', () => {
		const { from } = open();
		expect(from('depends !')).toBe(place('plan.tjp', 'task app "App" {\n  task ', 'design'));
		expect(from('allocate ')).toBe(place('people.tji', '  resource ', 'dev'));
		expect(from('supplement resource ')).toBe(place('people.tji', '  resource ', 'dev'));
		expect(from('    flags ')).toBe(place('plan.tjp', '\nflags ', 'urgent'));
	});

	it('is the id itself on a declaration', () => {
		const { from } = open();
		expect(from('  resource ', 'people.tji')).toBe(place('people.tji', '  resource ', 'dev'));
	});

	it('is nothing on an unknown id, a keyword, a value or in a body', () => {
		const { from } = open();
		for (const before of [
			'depends app.no',
			'  eff',
			'effort 5',
			'"App" {',
			'task app "A',
			'\ntas',
		]) {
			expect(from(before), before).toBeNull();
		}
	});

	it('is nothing while the index is behind the text', () => {
		const { ws, state } = open();
		ws.commit('plan.tjp', state().update({ changes: { from: 0, insert: '# x\n' } }), 'typing');
		const pos = (FILES['plan.tjp'] ?? '').indexOf('depends !') + 'depends !'.length + 4;
		expect(definitionAt(state(), pos)).toBeNull();
	});
});

describe('the ways to it', () => {
	let view: EditorView | null = null;
	afterEach(() => view?.destroy());
	const at = (FILES['plan.tjp'] ?? '').indexOf('depends !') + 'depends !'.length;

	it('F12 hands over the definition at the cursor, or null, and always takes the key', () => {
		const { state, onGoTo } = open();
		view = new EditorView({ state: state() });
		view.dispatch({ selection: EditorSelection.cursor(at) });
		expect(goToDefinitionCommand(view)).toBe(true);
		expect(onGoTo).toHaveBeenLastCalledWith(expect.objectContaining({ file: 'plan.tjp' }));
		view.dispatch({ selection: EditorSelection.cursor(0) });
		expect(goToDefinitionCommand(view)).toBe(true);
		expect(onGoTo).toHaveBeenLastCalledWith(null);
	});

	it.each([
		[true, 'metaKey', 'ctrlKey'],
		[false, 'ctrlKey', 'metaKey'],
	] as const)('a click with the platform’s key only (Mac: %s)', (isMac, key, other) => {
		const { state, onGoTo } = open();
		const env = state().facet(tjpEnv);
		// Only this click handler and the env: the full set has the one of the machine it runs on.
		view = new EditorView({
			doc: state().doc,
			// The last handler takes what is left, so the editor's own selection (no layout in jsdom) rests.
			extensions: [
				tjpEnv.of(env),
				definitionClick(isMac),
				EditorView.domEventHandlers({ mousedown: () => true }),
			],
		});
		vi.spyOn(view, 'posAtCoords').mockReturnValue(at);
		const press = (init: MouseEventInit): boolean =>
			view!.contentDOM.dispatchEvent(
				new MouseEvent('mousedown', { bubbles: true, cancelable: true, ...init }),
			);
		press({});
		press({ [other]: true });
		press({ [key]: true, shiftKey: true });
		press({ [key]: true, button: 2 });
		expect(onGoTo).not.toHaveBeenCalled();
		press({ [key]: true });
		expect(onGoTo).toHaveBeenCalledOnce();
	});
});
