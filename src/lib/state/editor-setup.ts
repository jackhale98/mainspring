// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The editor setup that `tjp()` leaves to the app (phase-1.md 6.7, 8.2): line numbers, folding,
 * active line, bracket matching, search (loaded on first use, editor-search.ts), the standard keys, line wrapping (so that a phone never
 * scrolls sideways, WCAG 1.4.10) and an accessible name that includes the file.
 *
 * Folding: a click or tap on a line's number folds or unfolds that line (`toggleFoldAt`), as its
 * fold marker does. The marker is a small target for a finger (a real iPhone, 2026-12-17); the
 * number beside it is a larger one. A line that cannot fold ignores it.
 *
 * Undo (phase-2.md 6.7, ADR-0008): there is no CodeMirror history. Mod-Z, Mod-Shift-Z and Mod-Y
 * call the workspace history through `history` (history-keys.ts), so Mod-Z in the editor undoes
 * the last action anywhere, and so do the browser's own undo and redo inputs (`beforeinput`
 * `historyUndo` / `historyRedo`, from a context menu or a phone keyboard).
 *
 * It goes into every file's state through the workspace's `extensions` factory, because the
 * view shows whichever state the workspace holds for the open file. Tab is not bound, so the
 * keyboard can always leave the editor (WCAG 2.1.2).
 */
import { defaultKeymap } from '@codemirror/commands';
import {
	bracketMatching,
	foldable,
	foldedRanges,
	foldEffect,
	foldGutter,
	foldKeymap,
	unfoldEffect,
} from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import {
	drawSelection,
	EditorView,
	highlightActiveLine,
	highlightActiveLineGutter,
	keymap,
	lineNumbers,
} from '@codemirror/view';
import type { WorkspacePath } from '../../engine/protocol';
import { strings } from '../strings';
import { lazySearchKeymap, warmSearchOnModifier } from './editor-search';
import { historyBindings, historyInput, type HistoryCommands } from './history-keys';

const NO_HISTORY: HistoryCommands = { undo: () => false, redo: () => false };

/**
 * Folds the line that starts at `from`, or unfolds it when it is folded; false (nothing done) for a
 * line that cannot fold. The fold gutter's own rule: a fold that starts on the line is the line's.
 */
export function toggleFoldAt(view: EditorView, from: number): boolean {
	const line = view.state.doc.lineAt(from);
	let folded: { from: number; to: number } | null = null;
	foldedRanges(view.state).between(line.from, line.to, (a, b) => {
		if (a < line.from) return; // A fold from an earlier line that only ends here.
		folded = { from: a, to: b };
		return false;
	});
	if (folded) {
		view.dispatch({ effects: unfoldEffect.of(folded) });
		return true;
	}
	const range = foldable(view.state, line.from, line.to);
	if (!range) return false;
	view.dispatch({ effects: foldEffect.of(range) });
	return true;
}

export function editorSetup(path: WorkspacePath, history: HistoryCommands = NO_HISTORY): Extension {
	return [
		lineNumbers({
			domEventHandlers: {
				click: (view, line) => toggleFoldAt(view, line.from),
			},
		}),
		foldGutter(),
		highlightActiveLine(),
		highlightActiveLineGutter(),
		drawSelection(),
		bracketMatching(),
		EditorView.lineWrapping,
		EditorView.contentAttributes.of({
			'aria-label': strings.editor.label(path),
			'aria-multiline': 'true',
			// axe does not count a contenteditable as focusable content of the scroller (WCAG 2.1.1).
			tabindex: '0',
		}),
		keymap.of([...historyBindings(history), ...defaultKeymap, ...foldKeymap, ...lazySearchKeymap]),
		warmSearchOnModifier,
		EditorView.domEventHandlers({
			beforeinput(e) {
				const command = historyInput(e.inputType);
				if (!command) return false;
				e.preventDefault();
				if (command === 'undo') history.undo();
				else history.redo();
				return true;
			},
		}),
	];
}
