// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Who the limits of tasks are for: `limits { dailymax 4h { resources ana } }` holds back Ana's work on
 * the task and nobody else's. `replacePerson` moves such a limit to who takes the place, or the work
 * would go from half days to whole ones without a word.
 */
import type { SourceRange } from '../index';
import { bodyOf, statementKeyword, statementsIn } from '../tree';
import { fileText } from './layout';
import { readable } from './opaque-body';
import { fileOf } from './props';
import { isRefused, type EditContext, type Span } from './types';

export interface LimitPeople {
	readonly task: string;
	/** The `limits` statement. */
	readonly statement: SourceRange;
	/** One `resources` list in it. */
	readonly people: ReadonlyArray<{ readonly at: Span; readonly id: string }>;
}

/** Every list that names `person`. One in a macro, or that does not parse, is not found. */
export function limitsNaming(ctx: EditContext, person: string): LimitPeople[] {
	const out: LimitPeople[] = [];
	for (const [task, { attrs }] of ctx.index.tasks) {
		for (const { keyword, statement } of attrs) {
			if (keyword !== 'limits') continue;
			const file = fileOf(ctx, statement);
			if (isRefused(file)) continue;
			if (!file.text.sliceString(statement.from, statement.to).includes(person)) continue;
			const node = readable(ctx, statement);
			const text = fileText(file);
			const body = isRefused(node) ? null : bodyOf(node);
			for (const limit of body ? statementsIn(body) : []) {
				const options = bodyOf(limit);
				for (const s of options ? statementsIn(options) : []) {
					if (statementKeyword(s, text) !== 'resources') continue;
					const people: Array<{ at: Span; id: string }> = [];
					for (let c = s.firstChild?.nextSibling; c; c = c.nextSibling)
						if (c.name === 'Identifier' || c.name === 'AbsoluteId')
							people.push({ at: { from: c.from, to: c.to }, id: text.slice(c.from, c.to) });
					if (people.some((p) => p.id === person)) out.push({ task, statement, people });
				}
			}
		}
	}
	return out;
}
