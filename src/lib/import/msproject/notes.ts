// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Collects what an import leaves out: a count for each kind, and the first names. Each name is one of those
 * counted; a kind has names for all or, where there is nothing to name, for none.
 */
import type { ImportNote, NoteKind } from './types';

export const MAX_NAMES = 20;
/** A name in a note is for reading; the rest of a very long one is not. */
const MAX_LENGTH = 200;

export class Notes {
	private readonly kinds = new Map<NoteKind, { count: number; names: string[] }>();
	private readonly said = new Map<NoteKind, Set<object>>();

	private of(kind: NoteKind): { count: number; names: string[] } {
		const k = this.kinds.get(kind) ?? { count: 0, names: [] };
		this.kinds.set(kind, k);
		return k;
	}
	add(kind: NoteKind, name: string): void {
		const k = this.of(kind);
		k.count++;
		if (k.names.length < MAX_NAMES) k.names.push(name.slice(0, MAX_LENGTH));
	}
	count(kind: 'project-notes' | 'scheduled-from-finish' | 'too-many-exceptions', n = 1): void {
		this.of(kind).count += n;
	}
	/** Once for each `of`, whatever there is of it: a task with a lag and a date is one. */
	once(kind: NoteKind, of: object, name: string): void {
		if (this.said.get(kind)?.has(of)) return;
		this.said.set(kind, (this.said.get(kind) ?? new Set()).add(of));
		this.add(kind, name);
	}
	/** In the order they came up. */
	list(): readonly ImportNote[] {
		return [...this.kinds].map(([kind, { count, names }]) => ({ kind, count, names }));
	}
}
