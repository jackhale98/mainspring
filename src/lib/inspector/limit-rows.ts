// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The limits of a task or a person in their details (phase-5.md release 6): per day, week and month,
 * and in total for a task, read with `limitsOf`; a task's groups have theirs too, which count beside
 * its own. A minimum is shown and left to the text (TaskJuggler never enforces one), as is a limit
 * with a period or other conditions. Lazy (the details' depth chunk): importing this module
 * registers `setLimit`.
 */
import type { Edit } from './edit';
import { fieldStrings as T } from '../strings-details';
import { limitsOf, type WrittenLimit } from '../tjp/edit/limits';
import type { PropertyKind, SourceRange, SymbolIndex } from '../tjp/index';
import type { WorkspaceSnapshot } from '../workspace/workspace';

export const AMOUNTS = ['dailymax', 'weeklymax', 'monthlymax', 'maximum'] as const;
export type Amount = (typeof AMOUNTS)[number];
const MINIMUMS = {
	dailymin: 'dailymax',
	weeklymin: 'weeklymax',
	monthlymin: 'monthlymax',
} as const;

interface Read {
	readonly ws: WorkspaceSnapshot;
	readonly index: SymbolIndex;
}

export interface LimitItem {
	readonly limit: Amount;
	/** `6h` as written; empty for none. */
	readonly value: string;
	/** Only limits with conditions say something here: the field is off. */
	readonly locked: boolean;
}

/** A limit a view shows and does not change. */
export interface Fixed {
	readonly text: string;
	readonly at: SourceRange;
}

export interface LimitFacts {
	readonly of: PropertyKind;
	readonly id: string;
	readonly name: string;
	readonly items: readonly LimitItem[];
	/** The group the person takes them from, "the project", or null for their own. */
	readonly from: string | null;
	/** A group of people: each member has a count of their own. */
	readonly group: boolean;
	/** Minimums, and limits with conditions. */
	readonly fixed: readonly Fixed[];
	/** What a task's groups allow all their work together. */
	readonly above: readonly string[];
	/** Where a macro writes them: nothing can be read. */
	readonly textOnly: SourceRange | null;
	/** The row's value; empty when the plan says nothing. */
	readonly summary: string;
}

const symbols = (index: SymbolIndex, of: PropertyKind) =>
	of === 'task' ? index.tasks : index.resources;

/** "6h per day, 30h per week". */
const sentence = (list: readonly WrittenLimit[]): string =>
	AMOUNTS.flatMap((a) =>
		list.filter((l) => l.limit === a && !l.options).map((l) => T.limits.amount[a](l.value)),
	).join(', ');

/** The groups above, nearest first. */
function parentsOf(index: SymbolIndex, of: PropertyKind, id: string): string[] {
	const out: string[] = [];
	for (let p = symbols(index, of).get(id)?.parent ?? null; p !== null;) {
		out.push(p);
		p = symbols(index, of).get(p)?.parent ?? null;
	}
	return out;
}

/** Where a taken-over `limits` statement is written: a group above, or the project. */
function source(read: Read, id: string, at: SourceRange): string {
	for (const p of parentsOf(read.index, 'resource', id)) {
		const theirs = limitsOf(read, 'resource', p);
		const same = theirs?.limits.some((l) => l.at.file === at.file && l.at.from === at.from);
		if (same && !theirs?.inherited) return read.index.resources.get(p)?.name ?? p;
	}
	return T.limits.project;
}

export function limitFacts(read: Read, of: PropertyKind, id: string): LimitFacts | null {
	const sym = symbols(read.index, of).get(id);
	if (!sym) return null;
	const r = limitsOf(read, of, id);
	const list = r?.limits ?? [];
	const [first] = list;
	const items = AMOUNTS.filter(
		// A person's total is rare: a field for it only where the text has one.
		(a) => of === 'task' || a !== 'maximum' || list.some((l) => l.limit === a),
	).map((limit) => {
		const named = list.filter((l) => l.limit === limit);
		const set = named.filter((l) => !l.options).pop();
		return { limit, value: set?.value ?? '', locked: !set && named.length > 0 };
	});
	const fixed = list.flatMap((l): Fixed[] => {
		const max = MINIMUMS[l.limit as keyof typeof MINIMUMS] ?? (l.limit === 'minimum' && 'maximum');
		if (max) return [{ text: T.limits.minimum[max](l.value), at: l.at }];
		if (!l.options) return [];
		const amount = T.limits.amount[l.limit as Amount](l.value);
		return [{ text: T.limits.conditional(amount), at: l.at }];
	});
	const above =
		of === 'task'
			? parentsOf(read.index, of, id)
					.reverse()
					.flatMap((p) => {
						const text = sentence(limitsOf(read, 'task', p)?.limits ?? []);
						return text === '' ? [] : [T.limits.above(read.index.tasks.get(p)?.name ?? p, text)];
					})
			: [];
	const from = r?.inherited && first ? source(read, id, first.at) : null;
	const own = sentence(list) || fixed.map((f) => f.text).join(', ');
	return {
		of,
		id,
		name: sym.name ?? id,
		items,
		from,
		group: of === 'resource' && (read.index.resources.get(id)?.children.length ?? 0) > 0,
		fixed,
		above,
		textOnly: r === null ? sym.decl.header : null,
		summary:
			r === null
				? T.limits.written
				: own !== '' && from !== null
					? T.limits.fromSummary(own, from)
					: own || above.join(', '),
	};
}

/** The edit for a typed amount: "6" is hours, empty takes the limit away. Null when nothing changes. */
export function limitEdit(f: LimitFacts, limit: Amount, typed: string): Edit | null {
	const t = typed.trim();
	const value = t === '' ? null : /^\d+(\.\d+)?$/.test(t) ? `${t}h` : t;
	const was = f.items.find((i) => i.limit === limit)?.value ?? '';
	if ((value ?? '') === was) return null;
	const per = T.limits.per[limit];
	return {
		intent: { type: 'setLimit', of: f.of, id: f.id, limit, value },
		label: {
			text: value === null ? T.limits.cleared(f.name, per) : T.limits.set(f.name, per, value),
			approx: false,
		},
	};
}
