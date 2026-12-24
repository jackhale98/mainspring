// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the status of one task is, for the components that show it: the notes of its text (the list shows
 * a new one at once), the levels, and what it has now. The level of a group, and of any task once the
 * scheduler has answered, is the engine's. Call in a component's set-up.
 */
import { formLevels, journalLevels, type Level } from '../../lib/status/levels';
import { currentStatus } from '../../lib/status/notes';
import type { AppState } from '../../lib/state/app.svelte';
import {
	alertLevels,
	alertNames,
	statusNotes,
	type WrittenNote,
} from '../../lib/tjp/edit/status-read';

interface Text {
	readonly task: string;
	/** The index's version: what the notes' ranges are of. */
	readonly version: number;
	readonly notes: readonly WrittenNote[];
	readonly ids: readonly string[] | null;
	readonly names: ReadonlyMap<string, string> | null;
}

export function statusRead(app: () => AppState, task: () => string) {
	// The last read stays while the index catches up with the text, so nothing blinks or closes.
	let kept: Text | null = null;
	const text = $derived.by((): Text | null => {
		const index = app().index;
		const ws = app().workspace?.snapshot();
		const id = task();
		if (index && ws && index.version === ws.version)
			kept = {
				task: id,
				version: index.version,
				notes: statusNotes(ws, index, id),
				ids: alertLevels(ws, index),
				names: alertNames(ws, index),
			};
		return kept?.task === id ? kept : null;
	});
	const run = $derived(app().run?.lastGood ?? null);
	const journal = $derived(run?.result.journal);
	const levels = $derived.by((): readonly Level[] | null =>
		text ? formLevels(journal, text.ids, text.names) : journal ? journalLevels(journal) : null,
	);
	const current = $derived(
		currentStatus({
			task: task(),
			journal,
			start: run?.result.project?.start,
			fresh: (run?.workspaceVersion ?? -1) >= (text?.version ?? 0),
			newest: text?.notes.at(-1) ?? null,
			lowest: levels?.[0]?.id ?? '',
		}),
	);
	return {
		/** Null until the text has been read. */
		get text() {
			return text;
		},
		get project() {
			return run?.result.project ?? null;
		},
		/** Lowest first; null when a macro writes them and no result has them yet. */
		get levels() {
			return levels;
		},
		/** Null without a note and without a level. */
		get current() {
			return current;
		},
		level(id: string | null): Level | undefined {
			return id === null ? levels?.[0] : levels?.find((l) => l.id === id);
		},
	};
}
