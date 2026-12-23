// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What release 6 adds to the details (phase-5.md 5.4, T18): a link's type and a person's options on
 * a task. One lazy chunk, fetched when details first show (inspector/depth.svelte.ts), with the
 * edits it sends. The readers here give null while the index is behind the text.
 */
import { chipText, personChips, type PersonChip } from '../../lib/inspector/person-options';
import type { TaskDetails } from '../../lib/inspector/task';
import type { AppState } from '../../lib/state/app.svelte';

export { default as LinkType } from './LinkType.svelte';
export { default as PersonOptions } from './PersonOptions.svelte';
export { chipText };

/** The text and its index, when they agree. */
function current(app: AppState) {
	const ws = app.workspace?.snapshot();
	const index = app.index;
	return ws && index?.isFor(ws) ? { ws, index } : null;
}

/** A task's people as its chips show them (person-options.ts). */
export function peopleChips(app: AppState, d: TaskDetails): readonly PersonChip[] | null {
	const read = current(app);
	return read && personChips(read, d.id, d.people);
}
