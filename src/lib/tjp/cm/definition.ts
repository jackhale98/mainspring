// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Jump to definition (phase-4.md section 36, T30): from a task, resource or flag id, wherever it is
 * referred to (`depends`, `allocate`, `supplement` and the like), to the id in its declaration, in any
 * file of the plan. The symbol index resolves relative ids (`!design`) as TaskJuggler does.
 *
 * - F12, or a click with Ctrl (Cmd on a Mac), as in other editors. A click anywhere else keeps the
 *   editor's own meaning. On a phone the docs sheet has a button for it (`definitionAtCursor`).
 * - Only while the index describes the text the editor shows (env.ts `currentIndex`): a stale index
 *   gives no jump rather than a wrong one.
 * - On a declaration's own id the definition is that id.
 *
 * The caller moves there (`TjpEditorOptions.onGoTo`), since it may be in another file; null tells it
 * that there was nothing to go to.
 */
import type { EditorState, Extension } from '@codemirror/state';
import { EditorView, type Command } from '@codemirror/view';
import type { SourceRange } from '../tree';
import { currentIndex, tjpEnv } from './env';

/** Where the id at `pos` is declared, or null (module comment). */
export function definitionAt(state: EditorState, pos: number): SourceRange | null {
	const index = currentIndex(state);
	const path = state.facet(tjpEnv).path;
	const hit = index?.symbolAt(path, pos);
	if (!index || !hit) return null;
	const declared = (kind: 'task' | 'resource', id: string | null): SourceRange | null => {
		const sym = id === null ? null : (kind === 'task' ? index.tasks : index.resources).get(id);
		return sym ? (sym.decl.id ?? sym.decl.header) : null;
	};
	switch (hit.kind) {
		case 'task':
		case 'resource': {
			const own = declared(hit.kind, hit.id);
			const on = own?.file === path && own.from <= pos && pos <= own.to;
			return on ? own : null;
		}
		case 'supplement':
			return declared(hit.of, hit.target);
		case 'reference': {
			const { kind, target } = hit.ref;
			if (kind !== 'flag') return declared(kind, target);
			return target === null ? null : (index.flags.get(target) ?? null);
		}
		case 'macro':
			return hit.at;
	}
}

export const definitionAtCursor = (state: EditorState): SourceRange | null =>
	definitionAt(state, state.selection.main.head);

/** F12: goes to the definition of the id at the cursor. The key is always taken: it opens the browser's tools. */
export const goToDefinitionCommand: Command = (view) => {
	view.state.facet(tjpEnv).onGoTo(definitionAtCursor(view.state));
	return true;
};

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform ?? '');

/** The Ctrl or Cmd click. */
export function definitionClick(isMac = mac): Extension {
	return EditorView.domEventHandlers({
		mousedown(e, view) {
			if (e.button !== 0 || e.shiftKey || e.altKey || !(isMac ? e.metaKey : e.ctrlKey))
				return false;
			const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
			const at = pos === null ? null : definitionAt(view.state, pos);
			if (!at) return false;
			e.preventDefault();
			view.state.facet(tjpEnv).onGoTo(at);
			return true;
		},
	});
}
