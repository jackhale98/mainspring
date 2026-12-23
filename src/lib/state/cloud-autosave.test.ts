// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { CLOUD_AUTOSAVE_KEY, readCloudAutoSave, writeCloudAutoSave } from './cloud-autosave';
import type { PrefStorage } from './storage';

function memory(): PrefStorage & { map: Map<string, string> } {
	const map = new Map<string, string>();
	return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}

describe('the switch of plans in OneDrive and Dropbox (ADR-0028 #6)', () => {
	it('is on until it is turned off', () => {
		const p = memory();
		expect(readCloudAutoSave(p)).toBe(true);
		writeCloudAutoSave(p, false);
		expect(p.map.get(CLOUD_AUTOSAVE_KEY)).toBe('0');
		expect(readCloudAutoSave(p)).toBe(false);
		writeCloudAutoSave(p, true);
		expect(readCloudAutoSave(p)).toBe(true);
	});

	it('is on, and does not throw, where preferences cannot be reached', () => {
		const no = () => {
			throw new Error('blocked');
		};
		expect(readCloudAutoSave(null)).toBe(true);
		expect(readCloudAutoSave({ getItem: no, setItem: no })).toBe(true);
		expect(() => writeCloudAutoSave({ getItem: no, setItem: no }, false)).not.toThrow();
	});
});
