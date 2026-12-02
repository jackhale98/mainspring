// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { FOLDER_AUTOSAVE_KEY, readFolderAutoSave, writeFolderAutoSave } from './folder-autosave';
import type { PrefStorage } from './storage';

function memory(): PrefStorage & { map: Map<string, string> } {
	const map = new Map<string, string>();
	return {
		map,
		getItem: (k) => map.get(k) ?? null,
		setItem: (k, v) => void map.set(k, v),
	};
}

describe('the folder auto-save preference (18.6)', () => {
	it('is off until it is turned on', () => {
		const p = memory();
		expect(readFolderAutoSave(p)).toBe(false);
		writeFolderAutoSave(p, true);
		expect(readFolderAutoSave(p)).toBe(true);
		expect(p.map.get(FOLDER_AUTOSAVE_KEY)).toBe('1');
		writeFolderAutoSave(p, false);
		expect(readFolderAutoSave(p)).toBe(false);
	});

	it('is off, and does not throw, where preferences cannot be reached', () => {
		expect(readFolderAutoSave(null)).toBe(false);
		expect(() => writeFolderAutoSave(null, true)).not.toThrow();
		const blocked: PrefStorage = {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('blocked');
			},
		};
		expect(readFolderAutoSave(blocked)).toBe(false);
		expect(() => writeFolderAutoSave(blocked, true)).not.toThrow();
	});

	it('reads anything but "1" as off', () => {
		const p = memory();
		p.map.set(FOLDER_AUTOSAVE_KEY, 'true');
		expect(readFolderAutoSave(p)).toBe(false);
	});
});
