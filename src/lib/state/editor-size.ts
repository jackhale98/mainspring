// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The editor's text size (phase-4.md section 36, T29), a preference of this browser. It is a scale of the
 * editor's own size, set as `--editor-text-scale` on the root element, which the editor's theme
 * (tjp/cm/theme.ts) multiplies: so the browser's own font size still counts, and an open editor
 * follows at once. On a touch device the theme never goes under 16 px, where iOS zooms the page on
 * focus, so Small is not offered there (`editorSizes`).
 */
import { readPref, writePref, type PrefStorage } from './storage';

export const EDITOR_SIZE_KEY = 'mainspring.editor.size';
export const EDITOR_SCALE_VAR = '--editor-text-scale';

const SCALE = { small: 0.875, standard: 1, large: 1.125, larger: 1.25, largest: 1.5 } as const;
export type EditorSize = keyof typeof SCALE;

/** The sizes to choose from: Small only with a fine pointer. */
export function editorSizes(coarse: boolean): readonly EditorSize[] {
	const all = Object.keys(SCALE) as EditorSize[];
	return coarse ? all.filter((s) => SCALE[s] >= 1) : all;
}

export function readEditorSize(storage: PrefStorage | null): EditorSize {
	const v = readPref(storage, EDITOR_SIZE_KEY);
	return v !== null && Object.hasOwn(SCALE, v) ? (v as EditorSize) : 'standard';
}

/** Draws the editor at a size; the caller asks an open editor to measure itself again. */
export function applyEditorSize(
	size: EditorSize,
	root: { readonly style: Pick<CSSStyleDeclaration, 'setProperty'> } = document.documentElement,
): void {
	root.style.setProperty(EDITOR_SCALE_VAR, String(SCALE[size]));
}

export function writeEditorSize(storage: PrefStorage | null, size: EditorSize): void {
	writePref(storage, EDITOR_SIZE_KEY, size);
}
