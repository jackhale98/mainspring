// SPDX-License-Identifier: GPL-2.0-or-later
/** Collects what an import leaves out: a count for each kind, and the first names. */
import type { ImportNote, NoteKind } from './types';

export const MAX_NAMES = 20;
/** A name in a note is for reading; the rest of a very long one is not. */
const MAX_LENGTH = 200;

export class Notes {
	private readonly kinds = new Map<NoteKind, { count: number; names: string[] }>();

	add(kind: NoteKind, name = '', count = 1): void {
		let k = this.kinds.get(kind);
		if (!k) this.kinds.set(kind, (k = { count: 0, names: [] }));
		k.count += count;
		if (name !== '' && k.names.length < MAX_NAMES) k.names.push(name.slice(0, MAX_LENGTH));
	}
	/** In the order they came up. */
	list(): readonly ImportNote[] {
		return [...this.kinds].map(([kind, { count, names }]) => ({ kind, count, names }));
	}
}
