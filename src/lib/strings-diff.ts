// SPDX-License-Identifier: GPL-2.0-or-later
/** The copy of the text changes (components/sync/TextDiff.svelte), which loads lazily with it. */
export const diffStrings = {
	newFile: 'New file',
	removedFile: 'Removed',
	added: (n: number) => (n === 1 ? '1 line added' : `${n} lines added`),
	removed: (n: number) => (n === 1 ? '1 line removed' : `${n} lines removed`),
	row: { same: '', add: 'Added: ', del: 'Removed: ' },
	noEnd: 'No line end at the end of the file',
	more: (n: number) => `Show ${n} more lines`,
};
