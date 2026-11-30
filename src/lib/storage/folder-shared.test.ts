// SPDX-License-Identifier: GPL-2.0-or-later
// The page's one folder provider (folder-shared.ts): made once and shared, or the one a test gives.
import { describe, expect, it } from 'vitest';
import { createFolderProvider } from './folder';
import { folderProvider } from './folder-shared';
import { memoryHandles } from './testing/fake-fsa';

describe('folderProvider', () => {
	it('is one instance for the page, replaced by the one a test gives', () => {
		const a = folderProvider();
		expect(folderProvider()).toBe(a);
		const mine = createFolderProvider({ handles: memoryHandles(), pick: null });
		expect(folderProvider(mine)).toBe(mine);
		expect(folderProvider()).toBe(mine);
	});
});
