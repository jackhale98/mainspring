// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { Location } from '../storage/types';
import { savesItself, traitsOf } from './traits';

const folder: Location = { kind: 'folder', handle: 'h', name: 'Plans' };
const cloud: Location = { kind: 'dropbox', account: 'dbx:1', folder: 'id:1', name: 'Plans' };

describe('the traits of a place (ADR-0028)', () => {
	it('saves by itself in the cloud unless turned off, in a folder only when turned on', () => {
		expect(savesItself(cloud)).toBe(true);
		expect(savesItself({ ...cloud, autoSave: false })).toBe(false);
		expect(savesItself(folder)).toBe(false);
		expect(savesItself({ ...folder, autoSave: true })).toBe(true);
		expect(savesItself({ kind: 'browser' })).toBe(false);
	});

	it('is one behaviour for OneDrive and Dropbox, and commits only at GitHub', () => {
		expect(traitsOf('onedrive')).toEqual(traitsOf('dropbox'));
		const kinds = ['browser', 'folder', 'github', 'onedrive', 'dropbox'] as const;
		expect(kinds.filter((k) => traitsOf(k).commits)).toEqual(['github']);
	});
});
