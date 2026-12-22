// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What `addTask` writes beside its name and attributes (phase-5.md 5.2 "The link in the text"): the
 * custom attributes (`custom`), first in the body, and one `allocate` (`people`). `withAttrs`
 * (task-add-attrs.ts) then puts the attributes between them by the 7.2 order. They are part of the
 * bare block because an `effort` without an `allocate`, or an `allocate` without a size, would be
 * refused on its own.
 *
 * - Values are checked and written as `setCustomAttr` does, and the attributes that are not declared
 *   yet are declared in the same edit (custom-declare.ts). A `decl` of another type than its value,
 *   or one attribute given twice, is `invalid-value`.
 * - People are written as the allocation intents do (allocation.ts `resourceText`): `unknown-target`
 *   when there is no such person, also when they are declared after the task (task-verify.ts), and
 *   `unsupported-form` under a `resourceprefix` that cannot name them. Whoever the task inherits from
 *   its parent's `allocate` is not written again.
 */
import type { SourceRange } from '../index';
import { resourceText } from './allocation';
import { customDeclared, declareCustom } from './custom-declare';
import { checkCustomDate, checkCustomValue, customStatement } from './custom-text';
import { taskState, topScenario } from './dep-graph';
import { afterEdit } from './task-verify';
import {
	isRefused,
	refused,
	type CustomDecl,
	type EditContext,
	type EditOp,
	type IntentOf,
	type Refused,
} from './types';

export interface AddedLines {
	/** The statements of the new body, in order. */
	readonly lines: readonly string[];
	/** The ops that declare the custom attributes. */
	readonly header: readonly EditOp[];
}

/** The people `task`, added by `bare`, inherits from its parent's allocations. */
function inherited(ctx: EditContext, bare: readonly EditOp[], task: string): Set<string | null> {
	const { snap, index } = afterEdit(ctx, bare, (id) => id);
	const up = taskState(snap, index, task, topScenario(index)).inherited;
	// `purge allocate` in a group takes them away again, which the state does not know.
	for (
		let t = index.tasks.get(task);
		t;
		t = t.parent === null ? undefined : index.tasks.get(t.parent)
	) {
		if (t.attrs.some((a) => a.keyword === 'purge')) return new Set();
	}
	return new Set(up?.allocs ?? []);
}

/** The lines for a task `full` that `bare` adds at `at` (module comment). */
export function addedLines(
	ctx: EditContext,
	intent: IntentOf<'addTask'>,
	full: string,
	bare: readonly EditOp[],
	at: readonly SourceRange[],
): AddedLines | Refused {
	const lines: string[] = [];
	const missing: CustomDecl[] = [];
	const seen = new Set<string>();
	const pos = at[at.length - 1];
	if (!pos) return refused('unknown-target');
	for (const { decl, value } of intent.custom ?? []) {
		if (decl.type !== value.type || seen.has(decl.id)) return refused('invalid-value', at);
		seen.add(decl.id);
		const declared = customDeclared(ctx, 'task', decl.id, decl.type);
		if (isRefused(declared)) return declared;
		if (!declared) missing.push(decl);
		const v = checkCustomValue(value, at);
		if (isRefused(v)) return v;
		const text = checkCustomDate(ctx, decl.id, v, pos, at) ?? customStatement(decl.id, v, at);
		if (isRefused(text)) return text;
		lines.push(text);
	}
	const header = declareCustom(ctx, 'task', missing);
	if (isRefused(header)) return header;
	const people = [...new Set(intent.people ?? [])];
	if (people.length > 0) {
		const up = intent.parent === null ? new Set() : inherited(ctx, bare, full);
		const names: string[] = [];
		for (const r of people) {
			const text = resourceText(ctx, r, pos.file);
			if (isRefused(text)) return text;
			if (!up.has(r)) names.push(text);
		}
		if (names.length > 0) lines.push(`allocate ${names.join(', ')}`);
	}
	return { lines, header };
}
