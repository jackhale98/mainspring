// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The way the details reach the controls of release 6 (components/depth): a lazy chunk, so that
 * neither a first load nor the details' own chunk holds it. Ask inside a template or a derived:
 * null until it is there, and the reader runs again when it arrives. A failed fetch is asked again
 * by the next reader.
 */
import { report } from '../../lib/report';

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
