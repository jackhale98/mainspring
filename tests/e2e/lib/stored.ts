// SPDX-License-Identifier: GPL-2.0-or-later
// What the browser's store has of a plan, for the tests that reload the page.
import { expect, type Page } from '@playwright/test';

/**
 * The file texts the local store holds now, read from IndexedDB in the page (once the plan is
 * stored: before that, opening the database here would make an empty one).
 */
export function storedTexts(page: Page): Promise<string[]> {
	return page.evaluate(
		() =>
			new Promise<string[]>((resolve) => {
				const r = indexedDB.open('mainspring');
				r.onerror = () => resolve([]);
				r.onsuccess = () => {
					const db = r.result;
					const q = db.transaction('files').objectStore('files').getAll();
					q.onsuccess = () => {
						db.close();
						resolve(q.result as string[]);
					};
				};
			}),
	);
}

/** Waits until autosave has stored a file holding `text`. */
export async function kept(page: Page, text: string): Promise<void> {
	await expect.poll(async () => (await storedTexts(page)).some((t) => t.includes(text))).toBe(true);
}
