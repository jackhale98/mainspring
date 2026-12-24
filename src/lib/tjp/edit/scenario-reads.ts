// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What TaskJuggler has read for a task's dates, size, progress and priority in every scenario, before a
 * change and after it, and whether the change does more than asked (phase-5.md 4.3, 5.4). Each rule was
 * checked against the engine (scenarios.engine.test.ts):
 *
 * - A value is copied to every scenario below its own when it is read; one that a scenario had of its
 *   own is lost (`PropertyTreeNode#[]=`, only a warning: `attr_overwrite`).
 * - A size sets `milestone`, `duration`, `length` and `effort` in turn, one to its value and the others
 *   to none. A second one in the same scenario is `multiple_durations`. When a scenario below has one
 *   already it stops at the first of the four, so the scenario's own size is lost
 *   (`setDurationAttribute`): a prefixed size read before a plain one takes the plan's.
 * - `start` and `depends` make the task ASAP, `end` and `precedes` ALAP, `scheduling` either, for the
 *   scenario and those below it. `period` sets both dates and no direction.
 * - A task starts with its group's priority, direction, dependencies and `scheduled` in each scenario.
 *
 * `checkChange` refuses `reading-order` when the new statement would not count, or a value another
 * scenario has of its own would be lost; and `conflicting-attribute` when a scenario the change reaches
 * gets a combination TaskJuggler does not take: the timing checks (task-attrs-timing.ts), and
 *
 * - a start and an end over a size, or one of them and a dependency at the other side. When a date is
 *   inherited there is no error (`task_overspecified` counts the scenario's own), but the size is
 *   silently ignored;
 * - a size counted from the side that has no date, where nothing is booked;
 * - a milestone with two dates (`milestone_start_end`), an effort nobody is allocated to
 *   (`effort_no_allocations`), a task left without a size (`task_underspecified`), and a start after
 *   recorded work (`start_after_end`, bookings-checks.ts).
 */
import { compareParseOrder } from '../../workspace/include-order';
import type { AttrSite, BookingSite, SourceRange, SymbolIndex, TaskSymbol } from '../index';
import { resolveDate, sameValue, type TypedValue } from '../values';
import { scenarioChain } from './bookings-direction';
import { dependentsOf, isUnderspecified } from './dep-anchors';
import { taskState, topScenario } from './dep-graph';
import { SIZING, ancestorSteps, isContainer } from './task-attrs-checks';
import { timingChecks, type State, type TimingChange } from './task-attrs-timing';
import { readBefore } from './task-attrs-value';
import { refused, type EditContext, type Refused } from './types';

/** A change to one attribute in one scenario (its id, also for the top one). */
export interface ScenarioChange extends TimingChange {
	readonly scenario: string;
}

/** The order `setDurationAttribute` goes through them. */
const SIZES = ['milestone', 'duration', 'length', 'effort'] as const;
export const SLOTS = [...SIZES, 'start', 'end', 'complete', 'priority'] as const;
type Slot = (typeof SLOTS)[number];

const isSlot = (k: string): k is Slot => (SLOTS as readonly string[]).includes(k);
const isSize = (k: string): boolean => (SIZES as readonly string[]).includes(k);

/** The statements `readTask` follows, sizes and dates and what sets a direction. */
export const READ: ReadonlySet<string> = new Set([
	...SLOTS,
	'period',
	'depends',
	'precedes',
	'scheduling',
	'scheduled',
]);

/** A statement as TaskJuggler reads it. */
interface Read {
	readonly keyword: string;
	readonly scenario: string;
	readonly value: TypedValue | true | null;
	readonly at: SourceRange;
	/** The statement the change writes. */
	readonly added: boolean;
	/** Read in a group the task is in. */
	readonly above?: boolean;
}

/** A value and the statement it is from; `provided` when that statement is the scenario's own. */
interface Cell {
	by: Read | null;
	provided: boolean;
}

/** What a task has in one scenario. */
export interface Values {
	readonly cells: Record<Slot, Cell>;
	forward: boolean;
	depends: boolean;
	precedes: boolean;
	/** `scheduled`: of the task, of the scenario itself, and with the groups' counted. */
	scheduled: { own: boolean; provided: boolean; any: boolean };
	/** A second value, or a second size, in the scenario itself. */
	twice: boolean;
}

function blank(): Values {
	const cells = Object.fromEntries(SLOTS.map((k) => [k, { by: null, provided: false }]));
	return {
		cells: cells as Record<Slot, Cell>,
		forward: true,
		depends: false,
		precedes: false,
		scheduled: { own: false, provided: false, any: false },
		twice: false,
	};
}

/** The size of a scenario, whichever of the four statements gives it. */
const sizeOf = (v: Values): Read | null =>
	SIZES.map((k) => v.cells[k].by).find((by) => by !== null) ?? null;

const scenarioOf = (index: SymbolIndex, a: AttrSite): string => a.scenario ?? topScenario(index);

/** The task's statements in reading order, with the change made. */
function readsOf(ctx: EditContext, sym: TaskSymbol, change: ScenarioChange | null): Read[] {
	const gone = new Set(change?.replaces ?? []);
	const out = sym.attrs
		.filter((a) => READ.has(a.keyword) && !gone.has(a))
		.map((a): Read => ({
			keyword: a.keyword,
			scenario: scenarioOf(ctx.index, a),
			value: a.parsed,
			at: a.statement,
			added: false,
		}));
	if (!change || change.value === null || !change.at) return out;
	const { attr: keyword, value, at, scenario } = change;
	// An inserted statement goes before one that starts where it is inserted.
	const i = out.findIndex((r) => compareParseOrder(ctx.ws.includes, at, r.at, 'first') <= 0);
	out.splice(i < 0 ? out.length : i, 0, { keyword, scenario, value, at, added: true });
	return out;
}

/** What `sym` has in every scenario (module comment), of what is read before `upTo`. */
export function readTask(
	ctx: EditContext,
	sym: TaskSymbol,
	change: ScenarioChange | null = null,
	upTo: SourceRange | null = null,
): Map<string, Values> {
	const { index } = ctx;
	const ids = index.scenarios.map((s) => s.id);
	const out = new Map(ids.map((id) => [id, blank()]));
	const group = sym.parent === null ? undefined : index.tasks.get(sym.parent);
	if (group)
		for (const [id, up] of readTask(ctx, group, null, sym.decl.header)) {
			const v = out.get(id) as Values;
			const { by } = up.cells.priority;
			v.cells.priority.by = by && { ...by, above: true };
			v.forward = up.forward;
			v.depends = up.depends;
			v.precedes = up.precedes;
			v.scheduled.any = up.scheduled.any;
		}
	const below = (id: string): Array<[string, Values]> =>
		[...out].filter(([x]) => scenarioChain(index, x).includes(id));
	/** Sets a value there and below; false when one of them had its own. */
	const set = (id: string, slot: Slot, by: Read | null): boolean => {
		let free = true;
		for (const [x, v] of below(id)) {
			const cell = v.cells[slot];
			if (cell.provided) {
				free = false;
				if (x === id) v.twice = true;
			}
			cell.by = by;
			if (x === id) cell.provided = true;
		}
		return free;
	};
	const each = (id: string, f: (v: Values, x: string) => void): void =>
		below(id).forEach(([x, v]) => f(v, x));
	const direct = (id: string, forward: boolean): void => each(id, (v) => (v.forward = forward));
	for (const r of readsOf(ctx, sym, change)) {
		if (upTo && !readBefore(ctx, r.at, upTo)) break;
		const { keyword, scenario: id } = r;
		if (isSize(keyword)) {
			for (const k of SIZES) {
				const own = out.get(id);
				if (k !== keyword && own?.cells[k].provided) own.twice = true;
				if (!set(id, k, k === keyword ? r : null)) break;
			}
		} else if (keyword === 'period') {
			if (set(id, 'start', r)) set(id, 'end', r);
		} else if (isSlot(keyword)) {
			if (set(id, keyword, r) && (keyword === 'start' || keyword === 'end'))
				direct(id, keyword === 'start');
		} else if (keyword === 'depends' || keyword === 'precedes') {
			each(id, (v) => (v[keyword] = true));
			direct(id, keyword === 'depends');
		} else if (keyword === 'scheduled') {
			each(id, (v, x) => (v.scheduled = { own: true, provided: x === id, any: true }));
		} else if (r.value !== null && r.value !== true && r.value.kind === 'scheduling') {
			direct(id, r.value.value === 'asap');
		}
	}
	return out;
}

/** The bookings of the task that count in a scenario, also those it may take from the tracking one. */
function bookingsIn({ index }: EditContext, sym: TaskSymbol, scenario: string): BookingSite[] {
	const inherits = index.project?.attrs.some((a) => a.keyword === 'trackingscenario') ?? false;
	const from = inherits ? scenarioChain(index, scenario) : [scenario];
	return index.bookings.filter(
		(b) => b.task === sym.id && from.includes(b.scenario ?? topScenario(index)),
	);
}

/** The instant of a date where it is read; null when it cannot be told. */
function instant({ index }: EditContext, r: Read | null): number | null {
	if (!r?.value || r.value === true || r.value.kind !== 'date') return null;
	const c = index.contextAt(r.at.file, r.at.from);
	const d = c.unknown.has('zone') ? null : resolveDate(r.value.value, c);
	return d?.ok ? d.value : null;
}

type Conflict = (v: Values) => boolean;

/** The combinations TaskJuggler does not take in `scenario` (module comment). */
function conflictsIn(ctx: EditContext, sym: TaskSymbol, scenario: string, plain: boolean) {
	const group = isContainer(ctx, sym);
	const { state } = taskState(ctx.ws, ctx.index, sym.id, scenario);
	const dependents = dependentsOf(ctx.ws, ctx.index, sym.id);
	const bookings = bookingsIn(ctx, sym, scenario);
	const has = (v: Values, k: Slot): boolean => v.cells[k].by !== null;
	const sized = (v: Values): boolean => [...SIZING].some((k) => has(v, k as Slot));
	const timing = (v: Values): State => ({
		forward: v.forward,
		ownScheduled: v.scheduled.own,
		scheduled: v.scheduled.any,
		start: has(v, 'start'),
		end: has(v, 'end'),
		sizing: sized(v),
		milestone: has(v, 'milestone'),
		depends: v.depends,
		precedes: v.precedes,
	});
	const known = (r: Read | null): TypedValue | null =>
		r?.value && r.value !== true && r.keyword !== 'period' ? r.value : null;
	const checks = timingChecks(ctx, sym, scenario, bookings.length > 0);
	const out: Conflict[] = checks.map((bad) => (v) => bad(timing(v)));
	out.push(
		(v) => v.twice,
		// TaskJuggler's own count of the dates, which a plain `scheduled` does not lift.
		(v) =>
			!group &&
			checks[0]({
				...timing(v),
				start: v.cells.start.provided,
				end: v.cells.end.provided,
				ownScheduled: v.scheduled.provided,
			}),
		(v) =>
			sized(v) &&
			!v.scheduled.own &&
			((has(v, 'start') && !has(v, 'end') && !v.forward) ||
				(has(v, 'end') && !has(v, 'start') && v.forward)),
		(v) => {
			const [a, b] = [known(v.cells.start.by), known(v.cells.end.by)];
			return has(v, 'milestone') && a !== null && b !== null && !sameValue(a, b);
		},
		(v) => {
			const t = timing(v);
			const { start, end, sizing, milestone, forward } = t;
			return (
				!group && isUnderspecified({ ...state, start, end, sizing, milestone, forward }, dependents)
			);
		},
		(v) => {
			const start = instant(ctx, v.cells.start.by);
			return start !== null && bookings.some((b) => b.intervals?.some((iv) => iv.end <= start));
		},
		// A plain effort may come before the people, as it always could.
		(v) =>
			!plain &&
			has(v, 'effort') &&
			state.allocs.length === 0 &&
			![{ task: sym }, ...ancestorSteps(ctx, sym)].some((s) => s.task.bodyMacroCalls.length > 0),
	);
	return out;
}

/** Whether a scenario reads anything of its own (or of one between) for the task or its groups. */
const differs = (ctx: EditContext, sym: TaskSymbol, scenario: string): boolean => {
	const own = scenarioChain(ctx.index, scenario).slice(0, -1);
	return [{ task: sym }, ...ancestorSteps(ctx, sym)].some((s) =>
		s.task.attrs.some((a) => a.scenario !== null && own.includes(a.scenario)),
	);
};

/** What is wrong with a change in `change.scenario` (module comment), or null. */
export function checkChange(
	ctx: EditContext,
	sym: TaskSymbol,
	change: ScenarioChange,
): Refused | null {
	const { index } = ctx;
	const { scenario, attr } = change;
	const plain = scenario === topScenario(index);
	// The top scenario has its own checks (task-attrs.ts); one that reads as it does needs no other.
	const reached = index.scenarios
		.map((s) => s.id)
		.filter((x) => scenarioChain(index, x).includes(scenario))
		.filter((x) => !plain || (x !== scenario && differs(ctx, sym, x)));
	if (reached.length === 0) return null;
	const before = readTask(ctx, sym);
	const after = readTask(ctx, sym, change);
	const sizes = isSize(attr);
	const counts = (v: Values | undefined): Read | null =>
		!v ? null : sizes ? sizeOf(v) : isSlot(attr) ? v.cells[attr].by : null;
	const lost: SourceRange[] = [];
	for (const [x, was] of before) {
		const a = counts(was);
		if (!a || a.above || a.at === counts(after.get(x))?.at) continue;
		const between = scenarioChain(index, x);
		// Its own, or of a scenario between: not what the change replaces or goes over.
		if (!between.includes(scenario) || between.indexOf(a.scenario) < between.indexOf(scenario))
			lost.push(a.at);
	}
	if (lost.length > 0) return refused('reading-order', lost);
	const wrote = change.value !== null && (isSlot(attr) || sizes);
	const now = counts(after.get(scenario));
	if (wrote && !now?.added && !(plain && change.replaces.length > 0))
		return refused('reading-order', [now?.at ?? sym.decl.header]);
	for (const x of reached) {
		const [was, is] = [before.get(x), after.get(x)];
		if (!was || !is) continue;
		if (!conflictsIn(ctx, sym, x, plain).some((bad) => !bad(was) && bad(is))) continue;
		const { start, end } = is.cells;
		const at = [sizeOf(is), start.by, end.by].flatMap((r) => (r && !r.added ? [r.at] : []));
		return refused('conflicting-attribute', at.length > 0 ? at : [sym.decl.header]);
	}
	return null;
}
