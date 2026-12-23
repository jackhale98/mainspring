// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The way the details reach the controls of release 6 (components/depth): a lazy chunk, so that
 * neither a first load nor the details' own chunk holds it. Ask inside a template or a derived:
 * null until it is there, and the reader runs again when it arrives. A failed fetch is asked again
 * by the next reader.
 */
import { report } from '../../lib/report';
import type { AppState } from '../../lib/state/app.svelte';
import type { PropertyKind } from '../../lib/tjp/index';

export type Depth = typeof import('../depth/depth');

let loaded = $state.raw<Depth | null>(null);
let pending = false;

export function depth(): Depth | null {
	if (loaded === null && !pending) {
		pending = true;
		import('../depth/depth')
			.then((m) => (loaded = m))
			.catch((e: unknown) => report(e))
			.finally(() => (pending = false));
	}
	return loaded;
}

type Of = [of: PropertyKind, id: string, shown?: Parameters<Depth['extras']>[3]];

/**
 * What release 6 adds for one task or person, to call in a `$derived`: the last read stays while the
 * index catches up with an edit, so nothing blinks or closes.
 */
export function keptExtras(app: AppState): (...of: Of) => ReturnType<Depth['extras']> {
	let kept: ReturnType<Depth['extras']> = null;
	return (of, id, shown) => {
		const now = depth()?.extras(app, of, id, shown) ?? null;
		if (now) kept = now;
		else if (kept?.id !== id) kept = null;
		return kept;
	};
}
