// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the plan's text says about costs, for a component (ADR-0030): read when the index has caught up with
 * the text, and kept while it has not, so that nothing blinks or closes after an edit. Call in a component's
 * set-up.
 */
import type { AppState } from '../../lib/state/app.svelte';
import type { SymbolIndex } from '../../lib/tjp/index';
import type { WorkspaceSnapshot } from '../../lib/workspace/workspace';

export function textRead<T>(
	app: () => AppState,
	/** What it is read of: a kept value of another is not shown. */
	of: () => string,
	read: (ws: WorkspaceSnapshot, index: SymbolIndex) => T,
): { readonly value: T | null } {
	let kept: { readonly of: string; readonly value: T } | null = null;
	const value = $derived.by((): T | null => {
		const index = app().index;
		const ws = app().workspace?.snapshot();
		const key = of();
		if (index && ws && index.version === ws.version) kept = { of: key, value: read(ws, index) };
		return kept?.of === key ? kept.value : null;
	});
	return {
		get value() {
			return value;
		},
	};
}
