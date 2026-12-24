// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Opens the freeze sheet over everything, from wherever the status date is. It is put into the page by
 * itself and taken out when it has closed, so that the card or sheet that asked for it may close.
 */
import { mount, unmount } from 'svelte';
import type { AppState } from '../../lib/state/app.svelte';
import { freezeStrings } from '../../lib/strings-freeze';

let open = false;

/** `back`: where the focus goes if the button that was pressed is gone by then. */
export async function openFreeze(app: AppState, back: HTMLElement | null): Promise<void> {
	if (open) return;
	open = true;
	try {
		const { default: FreezeSheet } = await import('./FreezeSheet.svelte');
		const sheet: object = mount(FreezeSheet, {
			target: document.body,
			props: {
				app,
				onleft: () => {
					open = false;
					void unmount(sheet);
					if (back?.isConnected && document.activeElement === document.body) back.focus();
				},
			},
		});
	} catch {
		open = false;
		app.edits?.say(freezeStrings.loadFailed, true);
	}
}
