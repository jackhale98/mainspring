// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `replacePerson` (phase-5.md, release 6): puts one person in the place of another in every allocation
 * of the plan, as one edit. One pass over one index, unlike a `batch` of `replaceAllocation`, which
 * would index the plan again for each task.
 *
 * What changes, in every scenario, in declarations and supplements:
 * - An `allocate` item for `from` gets the id of `to`; its options stay. Where `to` is on the task
 *   already (own or inherited, in the scenario of the statement: allocation-lists.ts) the item goes, as in
 *   `replaceAllocation`, and as there an item with options cannot (`unsupported-form`), nor can one take
 *   the place of its own alternative.
 * - An alternative that is `from` becomes `to`. It goes where the item or the task has `to` already:
 *   the same person twice is no error to TaskJuggler, but it then often picks them as the alternative
 *   and leaves the one before it idle.
 *
 * - A limit of a task for `from` alone (`resources ana`, limit-people.ts) is for `to` where they take the
 *   place: on that task, its groups and its subtasks. Where `to` was on the task already it stays, and
 *   where `to` is a group, which such a limit cannot name (rule_limitAttributesBody).
 *
 * What stays: `booking`, `responsible`, `managers`, reports, and `from` itself.
 * Recorded work by `from` still schedules on a task that no longer allocates them: `bookBookings`
 * (TaskScenario.rb:2027) never looks at `allocate`, counts the work with the efficiency of who did it,
 * and plans the rest with `to` (checked in native 3.8.4). Either of them may be a group.
 *
 * All or nothing: what puts `from` on a task and cannot be edited refuses the edit, with every such
 * place in `at`, in reading order, and the reason of the first: a macro (macro-people.ts) or other
 * text-only text, a comment that would go, `to` declared after an allocation, or a file read with a
 * `resourceprefix`, where TaskJuggler finds nobody by their id (allocation.ts). A file read twice is
 * `shared-declaration` (refuse.ts), unless something else is in the way too.
 *
 * The checks of `replaceAllocation` for effort without people and for recorded work on a task planned
 * backwards have nothing to find: an item only goes where `to` stays, so no task gains its first person or
 * loses its last. `sameAfter` makes sure of it, and that no other scenario's list comes out from under
 * a statement that goes (`conflicting-attribute`).
 *
 * Lazy: importing this module registers the intent.
 */
import { compareParseOrder } from '../../workspace/include-order';
import type { TjpFile } from '../document';
import type { AllocationSite, SourceRange } from '../index';
import { statementKeyword, statementsIn } from '../tree';
import { declaredBefore, resourceText } from './allocation';
import { allocationsByStatement, listReader, purged, type Lists } from './allocation-lists';
import { addHandlers } from './apply';
import { itemNode, topScenario } from './dep-graph';
import { dropFromBody } from './deps-gap';
import { rangeKey } from './deps-links';
import { fileText, removeListItems, removeStatements, replaceSpan } from './layout';
import { limitsNaming } from './limit-people';
import { itemSpans } from './lists';
import { hiddenPlaces, type Place } from './macro-people';
import { hasComment } from './opaque-body';
import { checkFresh, checkOp, checkShared } from './refuse';
import {
	isRefused,
	noop,
	refused,
	type EditContext,
	type EditOp,
	type IntentOf,
	type IntentPlan,
	type Refused,
	type Span,
} from './types';
import { lateEditNames } from '../../strings-edit-names';

/** An `alternative` statement of an item, with the ids it names. */
interface Alternatives {
	readonly statement: Span;
	readonly people: ReadonlyArray<{ readonly at: Span; readonly id: string }>;
}

const span = ({ from, to }: Span): Span => ({ from, to });
const overlaps = (a: SourceRange, b: SourceRange): boolean =>
	a.file === b.file && a.from < b.to && b.from < a.to;

class Swap {
	readonly ops: EditOp[] = [];
	readonly places: Place[] = [];
	readonly #ctx: EditContext;
	readonly #to: string;
	readonly #from: string;
	/** What stands for `to` in each file. */
	readonly #texts = new Map<string, string | Refused>();
	/** Files read with a `resourceprefix` (module comment). */
	readonly #prefixed: ReadonlySet<string>;
	/** The tasks where `to` takes the place of `from`. */
	readonly #taken = new Set<string>();
	/** Items to take out, by statement. */
	readonly #gone = new Map<string, AllocationSite[]>();

	constructor(ctx: EditContext, from: string, to: string) {
		this.#ctx = ctx;
		this.#from = from;
		this.#to = to;
		const prefixed = ctx.index.visits.filter((v) => v.resourcePrefix.kind !== 'none');
		this.#prefixed = new Set(prefixed.map((v) => v.file));
	}

	#block(at: SourceRange, r: Pick<Refused, 'reason' | 'textOnly'>): void {
		this.places.push({ reason: r.reason, at, ...(r.textOnly ? { textOnly: r.textOnly } : {}) });
	}

	#alternatives(file: TjpFile, a: AllocationSite): Alternatives[] {
		const node = itemNode(this.#ctx.ws, file.path, a.item, 'AllocItem');
		const body = node?.getChild('Body');
		if (!body) return [];
		const text = fileText(file);
		const out: Alternatives[] = [];
		for (const s of statementsIn(body)) {
			if (statementKeyword(s, text) !== 'alternative') continue;
			const people: Array<{ at: Span; id: string }> = [];
			for (let c = s.firstChild?.nextSibling; c; c = c.nextSibling)
				if (c.name === 'Identifier' || c.name === 'AbsoluteId')
					people.push({ at: span(c), id: text.slice(c.from, c.to) });
			out.push({ statement: span(s), people });
		}
		return out;
	}

	/** Writes `to` at `at`, in the statement of `a`. */
	#name(
		file: TjpFile,
		a: Pick<AllocationSite, 'task' | 'statement'>,
		at: Span,
		opaque: readonly Span[] = [],
	): void {
		if (a.task !== null) this.#taken.add(a.task);
		const place = { file: file.path, ...span(at) };
		const text = this.#texts.get(file.path) ?? resourceText(this.#ctx, this.#to, file.path);
		this.#texts.set(file.path, text);
		const no = isRefused(text) ? text : declaredBefore(this.#ctx, this.#to, a.statement);
		if (no) this.#block(place, no);
		else this.ops.push({ ...replaceSpan(file, at, text as string), opaque });
	}

	/** The item `a`; `there`: `to` is on its task already. */
	item(a: AllocationSite, there: boolean): void {
		const file = this.#ctx.ws.files.get(a.item.file);
		if (!file) return;
		if (this.#prefixed.has(file.path)) {
			const words = file.text.sliceString(a.item.from, a.item.to).split(/\W+/);
			if (words.includes(this.#from)) this.#block(a.item, { reason: 'unsupported-form' });
			return;
		}
		const named = a.resource === this.#from;
		const all = a.body ? this.#alternatives(file, a) : [];
		const has = (id: string): boolean => all.some((s) => s.people.some((p) => p.id === id));
		if (!named && !has(this.#from)) return;
		if (named && (there ? a.body : has(this.#to))) {
			this.#block(a.item, { reason: 'unsupported-form' });
			return;
		}
		if (named && there) {
			const key = rangeKey(a.statement);
			this.#gone.set(key, [...(this.#gone.get(key) ?? []), a]);
			return;
		}
		if (named) this.#name(file, a, a.ref);
		this.#alternativesOf(file, a, all, named || there || has(this.#to));
	}

	/** The alternatives of `a` that are `from`; `known`: the item or the task has `to` already. */
	#alternativesOf(
		file: TjpFile,
		a: AllocationSite,
		all: readonly Alternatives[],
		known: boolean,
	): void {
		const opaque = a.body ? [span(a.body)] : [];
		const empty: Span[] = [];
		const removed: EditOp[] = [];
		let first = !known;
		for (const { statement, people } of all) {
			const gone: number[] = [];
			people.forEach(({ at, id }, i) => {
				if (id !== this.#from) return;
				if (first) this.#name(file, a, at, opaque);
				else gone.push(i);
				first = false;
			});
			if (gone.length === 0) continue;
			const ops = removeListItems(
				file,
				people.map((p) => p.at),
				gone,
			);
			if (ops) removed.push(...ops);
			else empty.push(statement);
			this.#comments(file, ops ?? [statement]);
		}
		if (empty.length > 0) {
			const node = itemNode(this.#ctx.ws, file.path, a.item, 'AllocItem');
			const stmts = statementsIn(node?.getChild('Body') ?? file.tree.topNode);
			const nodes = stmts.filter((s) => empty.some((e) => e.from === s.from));
			if (node) removed.push(...dropFromBody(file, node, nodes));
		}
		this.ops.push(...removed.map((op) => ({ ...op, opaque })));
	}

	/** The limits for `from` on a task where `to` takes the place, or on its groups and subtasks. */
	limits(): void {
		if ((this.#ctx.index.resources.get(this.#to)?.children.length ?? 0) > 0) return;
		const tasks = [...this.#taken];
		const related = (a: string, b: string): boolean => a === b || a.startsWith(`${b}.`);
		// A file read twice has each statement once for every reading.
		const seen = new Set<string>();
		for (const l of limitsNaming(this.#ctx, this.#from)) {
			const { task, statement, people } = l;
			const file = this.#ctx.ws.files.get(statement.file);
			const key = rangeKey({ ...statement, ...(people[0]?.at ?? {}) });
			if (!file || this.#prefixed.has(file.path) || seen.has(key)) continue;
			if (!tasks.some((t) => related(t, task) || related(task, t))) continue;
			seen.add(key);
			const opaque = [span(statement)];
			const at = people.flatMap((p, i) => (p.id === this.#from ? [i] : []));
			if (people.some((p) => p.id === this.#to)) {
				const spans = people.map((p) => p.at);
				const ops = removeListItems(file, spans, at) ?? [];
				this.#comments(file, ops);
				this.ops.push(...ops.map((op) => ({ ...op, opaque })));
			} else for (const i of at) this.#name(file, l, (people[i] as { at: Span }).at, opaque);
		}
	}

	/** A comment inside what goes cannot stay. */
	#comments(file: TjpFile, gone: readonly Span[]): void {
		for (const g of gone) {
			const at = { file: file.path, ...span(g) };
			if (hasComment(this.#ctx, at)) this.#block(at, { reason: 'unsupported-form' });
		}
	}

	/** Takes the items out that `to` makes needless, a statement with none left with its line. */
	removals(sameAfter: (a: AllocationSite, gone: ReadonlySet<string>) => boolean): void {
		const items = [...this.#gone.values()].flat();
		const keys = new Set(items.map((a) => rangeKey(a.item)));
		for (const a of items)
			if (!sameAfter(a, keys)) this.#block(a.item, { reason: 'conflicting-attribute' });
		const whole = new Map<TjpFile, Span[]>();
		for (const list of this.#gone.values()) {
			const statement = list[0]?.statement;
			const file = statement && this.#ctx.ws.files.get(statement.file);
			const all = file && itemSpans(file, statement);
			if (!file || !all) {
				for (const a of list) this.#block(a.item, { reason: 'unsupported-form' });
				continue;
			}
			const gone = all.flatMap((s, i) => (list.some((a) => a.item.from === s.from) ? [i] : []));
			const ops = removeListItems(file, all, gone);
			this.#comments(file, ops ?? [statement]);
			if (ops) this.ops.push(...ops);
			else whole.set(file, [...(whole.get(file) ?? []), span(statement)]);
		}
		for (const [file, statements] of whole)
			this.ops.push(
				...removeStatements(
					file,
					statements.map((stmt) => ({ stmt })),
				),
			);
	}
}

const sameSet = (a: readonly unknown[], b: readonly unknown[]): boolean =>
	a.every((x) => b.includes(x)) && b.every((x) => a.includes(x));

/** Every place in the way, once and in reading order, with the reason of the first. */
function refuseAll(ctx: EditContext, places: readonly Place[]): Refused {
	const sorted = [...places].sort((a, b) =>
		compareParseOrder(ctx.ws.includes, a.at, b.at, 'first'),
	);
	const at: SourceRange[] = [];
	for (const p of sorted) if (!at.some((r) => overlaps(r, p.at))) at.push(p.at);
	const first = sorted.find((p) => p.reason !== 'shared-declaration') ?? sorted[0];
	const why = first?.textOnly ? { textOnly: first.textOnly } : {};
	return refused(first?.reason ?? 'unsupported-form', at, why);
}

export function planReplacePerson(ctx: EditContext, intent: IntentOf<'replacePerson'>): IntentPlan {
	const { from, to } = intent;
	if (from === to) return noop('already-set');
	const { index } = ctx;
	if (!index.resources.has(from) || !index.resources.has(to)) return refused('unknown-target');
	const stale = checkFresh(ctx);
	if (stale) return stale;
	const top = topScenario(index);
	const byStatement = allocationsByStatement(ctx);
	const before = listReader(ctx, byStatement);
	const swap = new Swap(ctx, from, to);
	// A file read twice has each of its items once for every reading.
	const seen = new Set<string>();
	for (const list of byStatement.values()) {
		for (const a of list) {
			const key = rangeKey(a.item);
			if (seen.has(key)) continue;
			seen.add(key);
			// Whose item it is may be unknown (a task without an id): then only the statement tells.
			const people = a.task === null ? undefined : before(a.task).get(a.scenario ?? top);
			swap.item(a, people?.includes(to) ?? list.some((x) => x.resource === to));
		}
	}

	swap.limits();

	const swapped = (people: Lists, scenario: string): readonly unknown[] =>
		(people.get(scenario) ?? []).map((r) => (r === from ? to : r));
	let after: ReturnType<typeof listReader> | null = null;
	// A macro may empty a list where nobody sees it, so an item below it may be the only one left.
	const purging = [...index.macros.values()].flat().some((m) => m.words.has('purge'));
	swap.removals(({ task }, gone) => {
		if (task === null) return true;
		for (let t = index.tasks.get(task); t; t = index.tasks.get(t.parent ?? ''))
			if (t.attrs.some((a) => purged(ctx, a) === '') || (purging && t.bodyMacroCalls.length > 0))
				return false;
		after ??= listReader(ctx, byStatement, (a) =>
			gone.has(rangeKey(a.item)) ? undefined : a.resource,
		);
		const [was, now] = [before(task), after(task)];
		return [...was.keys()].every((s) => sameSet(swapped(was, s), swapped(now, s)));
	});

	const { ops } = swap;
	const places = [...swap.places, ...hiddenPlaces(ctx, from)];
	for (const op of ops) {
		const r = checkOp(ctx, op);
		for (const at of r?.at ?? []) places.push({ ...r, at } as Place);
	}
	if (places.length > 0) {
		for (const at of checkShared(ctx, ops)?.at ?? [])
			places.push({ reason: 'shared-declaration', at });
		return refuseAll(ctx, places);
	}
	return ops.length > 0 ? ops : noop('not-present');
}

addHandlers({ replacePerson: { plan: planReplacePerson } }, lateEditNames);
