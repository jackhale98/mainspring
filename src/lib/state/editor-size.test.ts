// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import {
	applyEditorSize,
	EDITOR_SCALE_VAR,
	EDITOR_SIZE_KEY,
	editorSizes,
	readEditorSize,
	writeEditorSize,
} from './editor-size';

function memory(start: Record<string, string> = {}) {
	const m = new Map(Object.entries(start));
	return {
		getItem: (k: string) => m.get(k) ?? null,
		setItem: (k: string, v: string) => void m.set(k, v),
	};
}

describe('the editor text size', () => {
	it('is standard until one is chosen, and with blocked or odd storage', () => {
		expect(readEditorSize(null)).toBe('standard');
		expect(readEditorSize(memory())).toBe('standard');
		for (const odd of ['huge', '', 'toString']) {
			expect(readEditorSize(memory({ [EDITOR_SIZE_KEY]: odd }))).toBe('standard');
		}
	});

	it('remembers the choice', () => {
		const s = memory();
		writeEditorSize(s, 'larger');
		expect(readEditorSize(s)).toBe('larger');
	});

	it('offers Small only with a fine pointer', () => {
		expect(editorSizes(false)).toEqual(['small', 'standard', 'large', 'larger', 'largest']);
		expect(editorSizes(true)).not.toContain('small');
	});

	it('sets the scale the editor theme reads', () => {
		const set: string[][] = [];
		applyEditorSize('largest', { style: { setProperty: (k, v) => void set.push([k, v ?? '']) } });
		expect(set).toEqual([[EDITOR_SCALE_VAR, '1.5']]);
	});
});
