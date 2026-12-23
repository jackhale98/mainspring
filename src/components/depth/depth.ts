// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What release 6 adds to the details (phase-5.md 5.4, T18): a link's type, a person's options on a
 * task, limits, shifts, placeholders and the plan's custom fields. One lazy chunk, fetched when details first show (inspector/depth.svelte.ts), with the
 * edits it sends. The readers here give null while the index is behind the text.
 */
import { extraRows, extrasOf, type Extras, type Shown } from '../../lib/inspector/extra-rows';
import { chipText, personChips, type PersonChip } from '../../lib/inspector/person-options';
import type { TaskDetails } from '../../lib/inspector/task';
import type { AppState } from '../../lib/state/app.svelte';
import type { PropertyKind } from '../../lib/tjp/index';

export { default as CustomField } from './CustomField.svelte';
export { default as Limits } from './Limits.svelte';
export { default as LinkType } from './LinkType.svelte';
export { default as PersonOptions } from './PersonOptions.svelte';
export { default as Placeholder } from './Placeholder.svelte';
export { default as ReplaceWith } from './ReplaceWith.svelte';
export { default as Shifts } from './Shifts.svelte';
export { chipText, extraRows };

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

/** What release 6 adds to the details of a task or a person. */
export function extras(
	app: AppState,
	of: PropertyKind,
	id: string,
	shown: Shown = {},
): Extras | null {
	const read = current(app);
	return read && extrasOf(read, of, id, shown);
}
