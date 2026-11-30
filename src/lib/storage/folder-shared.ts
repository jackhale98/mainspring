// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The page's one folder provider (folder.ts), shared by the plan-files chunk (open, Save to…) and
 * the sync controller (save, external changes), so both see the same stored handles and digests.
 * Lazy with folder.ts. A test gives its own (`folderProvider(p)`).
 */
import { createFolderProvider, type FolderProvider } from './folder';

let provider: FolderProvider | null = null;

/** The folder provider, one for the page (a test gives its own). */
export function folderProvider(p?: FolderProvider): FolderProvider {
	if (p) provider = p;
	return (provider ??= createFolderProvider());
}
