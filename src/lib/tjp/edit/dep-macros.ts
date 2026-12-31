// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The tasks a dependency written with a macro names: `depends ${DEPT}` with `macro DEPT [ a, b ]`, or
 * `depends ${GROUP}.done`. The index gives such an item no target, as no edit can change it, but the
 * loop check and the rules for a task's dates have to count it: TaskJuggler does (nightly 2026-12-31:
 * a link made start-to-start closed a loop through one).
 *
 * The macro is the last one of its name read before the call. What cannot be read, such as `$(NAME)`
 * of the environment, ends the list; the check then knows less, as it did for all of them before.
 */
import { compareParseOrder } from '../../workspace/include-order';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type { DependencySite, SymbolIndex, TaskId } from '../index';
import { parseTaskRef, resolveTaskRef } from '../values';
import { expand } from './macro-text';

/** One item of the list, with its options, and the comma behind it. */
const ITEM = /^\s*((?:!\s*)*[A-Za-z_][\w.]*)\s*(\{[^{}]*\})?\s*(,?)/;

export function macroDeps(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	d: DependencySite,
	owner: TaskId,
): { target: TaskId; onEnd: boolean }[] {
	const { file, from, to } = d.item;
	const text = ws.files.get(file)?.text.sliceString(from, to) ?? '';
	if (!text.includes('$')) return [];
	const before = (at: { file: string; from: number }): boolean =>
		compareParseOrder(ws.includes, at, d.item, 'first') < 0;
	let rest = expand(index, text, (defs) => defs.filter((m) => before(m.statement)).at(-1));
	const out: { target: TaskId; onEnd: boolean }[] = [];
	for (let m = ITEM.exec(rest); m; m = ITEM.exec(rest)) {
		const ref = parseTaskRef(m[1] ?? '');
		const id = ref.ok ? resolveTaskRef(ref.value, owner) : null;
		const end = m[2]?.match(/\bon(?:start|end)\b/g)?.at(-1);
		if (id?.ok && index.tasks.has(id.value))
			out.push({ target: id.value, onEnd: end ? end === 'onend' : d.form === 'depends' });
		if (!m[3]) break;
		rest = rest.slice(m[0].length);
	}
	return out;
}
