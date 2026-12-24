// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Everything TaskJuggler 3.8.4 refuses about a booking that the text decides (phase-5.md 4.2, 5.4),
 * each checked against native tj3; `planAddBooking` (bookings.ts) runs them before it writes one.
 * The message ids are TaskJuggler's:
 *
 * - The person: `booking-group` (`booking_group`, `booking_resource_not_leaf`), `booking-person-later`
 *   when declared after the task's booking would be read (`resource_id_expected`).
 * - The task: `booking-container` (`booking_no_leaf`, `container_booking`), `booking-milestone`
 *   (`booking_milestone`, `milestone_booking`),
 *   `booking-alap` (`booking_forward_only`, `alap_booking`) unless it is `scheduled` or only its dates,
 *   `booking-effort-set` (`bookings_and_effort`), `booking-no-end` (`task_underspecified`,
 *   `not_scheduled`: a booking keeps a task without size or end from being a milestone, and nothing
 *   says when it ends; also a task TaskJuggler only takes for a milestone, being without both).
 * - The scenario: `inherits-bookings` below the tracking scenario (`no_own_task_booking`).
 * - The days: `booking-outside` (`interval_start_in_range`, `interval_end_in_range`),
 *   `booking-resolution` (`misaligned_date`, `iv_duration_not_aligned`), `invalid-value`
 *   (`start_before_end`), `booking-future` (`start_after_end` for one well after `now`; one that only
 *   ends after it is no record of work done, so it is refused as well), `booking-overlap`
 *   (`booking_conflict`), `booking-before-start` (`start_after_end`: work that fulfils the effort
 *   ends the task, before its own `start`. Whether it does needs the schedule, and otherwise the
 *   work lies outside the task's bar, so work that is over by then is always refused),
 *   `booking-outside-group` (`task_start_in_parent`, `task_end_in_parent`: a group with both its dates).
 *
 * All of them are read in the booking's own scenario, and those of the task and its dates also in the
 * scenarios that take their bookings from it: the leaves below the tracking scenario, each from its
 * parent (`findBookings`, TaskScenario.rb:2747). No other scenario gets a booking from another one.
 *
 * What a macro may write is refused where it could clash: a booking of the same person that cannot
 * be read is `text-only`, a macro call in a body whose macro says `booking` is `macro-in-body`. Dates
 * whose frame, resolution or `now` a macro writes pass here; the caller has the schedule's.
 */
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type {
	AttrSite,
	BookingSite,
	IndexContext,
	ResourceSymbol,
	SourceRange,
	SymbolIndex,
	TaskSymbol,
} from '../index';
import {
	parseInterval,
	resolveDate,
	resolveInterval,
	type DateExpr,
	type Interval,
	type TjDate,
} from '../values';
import { planned, scenarioChain } from './bookings-direction';
import { dependentsOf } from './dep-anchors';
import { isMilestone, taskState, topScenario } from './dep-graph';
import { checkBodyMacros } from './lists';
import { isContainer } from './task-attrs-checks';
import { refused, type EditContext, type Refused } from './types';

/** The project's last `trackingscenario`, which decides (TjpSyntaxRules.rb:3421). */
const trackingSite = (index: SymbolIndex): AttrSite | null =>
	index.project?.attrs.filter((a) => a.keyword === 'trackingscenario').pop() ?? null;

function trackingOf(ws: WorkspaceSnapshot, index: SymbolIndex): string | null {
	const at = trackingSite(index)?.value;
	const text = at && ws.files.get(at.file)?.text.sliceString(at.from, at.to);
	const id = text ? (/^\w+/.exec(text)?.[0] ?? null) : null;
	// Without a `scenario` statement there is the top one alone.
	const known = id === topScenario(index) || index.scenarios.some((s) => s.id === id);
	return id !== null && known ? id : null;
}

/**
 * The scenario recorded work belongs to, for an intent's `scenario`: the plan's tracking scenario;
 * null for the top one, so also without a `trackingscenario` the text can name.
 */
export function bookingScenario(ws: WorkspaceSnapshot, index: SymbolIndex): string | null {
	const id = trackingOf(ws, index);
	return id === topScenario(index) ? null : id;
}

/** The scenario id a booking counts in, or a refusal (module comment). */
export function checkScenario(ctx: EditContext, scenario: string | null): string | Refused {
	const { index, ws } = ctx;
	const top = topScenario(index);
	const id = scenario ?? top;
	if (id !== top && !index.scenarios.some((s) => s.id === id)) return refused('unknown-target');
	const site = trackingSite(index);
	if (!site || id === top) return id;
	const reason = site.textOnly?.reason;
	if (reason && reason !== 'opaque')
		return refused('text-only', [site.statement], { textOnly: reason });
	return inherits(ws, index, id) ? refused('inherits-bookings', [site.statement]) : id;
}

/** Whether a scenario takes its bookings from its parent (TjpSyntaxRules.rb:3428, only leaves). */
function inherits(ws: WorkspaceSnapshot, index: SymbolIndex, id: string): boolean {
	const tracking = trackingOf(ws, index);
	return (
		tracking !== null &&
		!index.scenarios.some((s) => s.parent === id) &&
		scenarioChain(index, id).slice(1).includes(tracking)
	);
}

/** The `trackingscenario` whose scenario the text does not say (a macro names it), or null. */
export const unreadTracking = ({ ws, index }: EditContext): SourceRange | null =>
	trackingOf(ws, index) === null ? (trackingSite(index)?.statement ?? null) : null;

/** Whether a new scenario below `parent` would take its bookings from the tracking scenario. */
export const takesWork = ({ ws, index }: EditContext, parent: string): boolean => {
	const tracking = trackingOf(ws, index);
	return tracking !== null && scenarioChain(index, parent).includes(tracking);
};

/** The scenarios a booking of `id` counts in: its own, and those that inherit it. */
export function scenariosOf({ ws, index }: EditContext, id: string): string[] {
	const below = index.scenarios.filter((s) => s.parent === id && inherits(ws, index, s.id));
	return [id, ...below.map((s) => s.id)];
}

const inside = (r: SourceRange, o: SourceRange): boolean =>
	r.file === o.file && o.from <= r.from && r.to <= o.to;

/** A person, not a group; also when only children the index cannot name make it one. */
export function checkPerson(ctx: EditContext, res: ResourceSymbol): Refused | null {
	const blocks = [res.decl.block, ...res.supplements.map((s) => s.block)];
	const group =
		res.children.length > 0 ||
		ctx.index.unresolved.some(
			(u) =>
				u.kind === 'resource' &&
				(u.parent === res.id || blocks.some((b) => inside(u.decl.block, b))),
		);
	return group ? refused('booking-group', [res.decl.header]) : null;
}

/** Whether the task may have a booking in `scenario` (module comment). */
export function checkTask(ctx: EditContext, sym: TaskSymbol, scenario: string): Refused | null {
	const at = [sym.decl.header];
	if (isContainer(ctx, sym)) return refused('booking-container', at);
	const { ws, index } = ctx;
	const { state } = taskState(ws, index, sym.id, scenario);
	if (isMilestone(state, false))
		return refused(state.milestone ? 'booking-milestone' : 'booking-no-end', at);
	if (!planned(ctx, sym, scenario, state)) return refused('booking-alap', at);
	const chain = scenarioChain(index, scenario);
	const own = (keywords: readonly string[]): AttrSite[] =>
		sym.attrs.filter(
			(a) => keywords.includes(a.keyword) && (a.scenario === null || chain.includes(a.scenario)),
		);
	const effort = own(['effortdone', 'effortleft']);
	if (effort.length > 0)
		return refused(
			'booking-effort-set',
			effort.map((a) => a.statement),
		);
	const ends = state.sizing || state.end || state.precedes.length > 0;
	if (!ends && (state.allocs.length === 0 || dependentsOf(ws, index, sym.id).end))
		return refused('booking-no-end', at);
	return null;
}

/** `n` calendar days after a date, at the same time of day. */
function daysLater(d: TjDate, n: number): TjDate {
	const t = new Date(Date.UTC(d.year, d.month - 1, d.day + n));
	return { ...d, year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

/**
 * An interval as an intent gives it: `end` a date, or `+2d`. Whole days and weeks are read as days of
 * the calendar, not as TaskJuggler's 24 hours each, which end an hour off where the clock changes.
 */
export function readDays(start: string, end: string): Interval | Refused {
	const e = end.trim();
	const r = parseInterval(`${start.trim()} ${e.startsWith('+') ? e : `- ${e}`}`);
	if (!r.ok) return refused('invalid-value');
	const { start: from, end: to } = r.value;
	if (to?.kind !== 'duration' || from.kind !== 'date') return r.value;
	const { amount, unit } = to.duration;
	const days = unit === 'd' ? amount.value : unit === 'w' ? amount.value * 7 : NaN;
	if (!Number.isInteger(days) || days <= 0) return r.value;
	return {
		start: from,
		end: { kind: 'date', date: { kind: 'date', date: daysLater(from.date, days) } },
	};
}

const DAY = 86400;
/** A bound that is a day without a time, as that day's midnight in UTC; NaN for any other. */
const dayOf = (d: DateExpr): number =>
	d.kind === 'date' && d.date.zone === null && d.date.hour === 0 && d.date.minute === 0
		? Date.UTC(d.date.year, d.date.month - 1, d.date.day) / 1000
		: NaN;

/**
 * The interval as instants where a booking at `c` is read, or a refusal (module comment). The header's
 * dates are read before `timezone` sets the zone, so in Berlin the project's first day starts an hour
 * before the project: a day the header names is cut to the project's bound. The day before the first
 * is not, though in New York its last five hours are in the project.
 */
export function resolveDays(
	iv: Interval,
	c: IndexContext,
	at: readonly SourceRange[],
): readonly [number, number] | Refused {
	// Without the zone nothing can be compared with the other bookings.
	if (c.unknown.has('zone')) return refused('unsupported-form', at);
	const r = resolveInterval(iv, c);
	if (!r.ok) {
		switch (r.error.code) {
			case 'misaligned-date':
			case 'duration-not-aligned':
				return refused('booking-resolution', at);
			case 'zone-data':
				return refused('unsupported-form', at);
			default:
				return refused('invalid-value', at);
		}
	}
	let [from, to] = r.value;
	if (c.unknown.has('frame') || c.start === null || c.end === null) return [from, to];
	if (from < c.start && dayOf(iv.start) >= Math.floor(c.start / DAY) * DAY) from = c.start;
	const last = iv.end?.kind === 'date' ? dayOf(iv.end.date) : NaN;
	if (to > c.end && last <= Math.ceil(c.end / DAY) * DAY) to = c.end;
	return from < c.start || to > c.end || from >= to ? refused('booking-outside', at) : [from, to];
}

/** The instant of a date attribute; null when it cannot be read. */
function dateOf(index: SymbolIndex, site: AttrSite): number | null {
	if (site.parsed?.kind !== 'date' || site.textOnly) return null;
	const c = index.contextAt(site.statement.file, site.statement.from);
	const r = c.unknown.has('zone') ? null : resolveDate(site.parsed.value, c);
	return r?.ok ? r.value : null;
}

/**
 * The plan's `now` in epoch seconds; null when it has none, or a macro writes it. Then TaskJuggler
 * takes the clock's, and only the schedule says which.
 */
export function statusDate(index: SymbolIndex): number | null {
	const site = index.project?.attrs.filter((a) => a.keyword === 'now').pop();
	return site ? dateOf(index, site) : null;
}

interface OwnDates {
	readonly start: number | null;
	readonly end: number | null;
	readonly at: readonly SourceRange[];
}

/** The dates a task writes in `scenario`: `start`, `end` and `period`, the last of each. */
export function datesOf(
	{ ws, index }: Pick<EditContext, 'ws' | 'index'>,
	sym: TaskSymbol,
	scenario: string,
): OwnDates {
	const chain = scenarioChain(index, scenario);
	let start: number | null = null;
	let end: number | null = null;
	const at: SourceRange[] = [];
	for (const a of sym.attrs) {
		if (a.scenario !== null && !chain.includes(a.scenario)) continue;
		if (a.keyword === 'start') start = dateOf(index, a);
		else if (a.keyword === 'end') end = dateOf(index, a);
		// The index keeps a `period` as text only ('opaque'), whatever it says.
		else if (a.keyword === 'period' && a.value && a.textOnly?.reason === 'opaque') {
			const text = ws.files.get(a.value.file)?.text.sliceString(a.value.from, a.value.to) ?? '';
			const c = index.contextAt(a.statement.file, a.statement.from);
			const iv = parseInterval(text);
			const r = iv.ok && !c.unknown.has('zone') ? resolveInterval(iv.value, c) : null;
			[start, end] = r?.ok ? r.value : [null, null];
		} else continue;
		at.push(a.statement);
	}
	return { start, end, at };
}

/** `booking-before-start` when [from, to) is over before the task's own start in `scenario`. */
export function checkStart(
	ctx: EditContext,
	sym: TaskSymbol,
	scenario: string,
	to: number,
): Refused | null {
	const { start, at } = datesOf(ctx, sym, scenario);
	return start !== null && to <= start ? refused('booking-before-start', at) : null;
}

/** `booking-outside-group` when [from, to) leaves the fixed dates of a group the task is in. */
export function checkGroups(
	ctx: EditContext,
	sym: TaskSymbol,
	scenario: string,
	[from, to]: readonly [number, number],
): Refused | null {
	for (let up = sym.parent; up !== null;) {
		const group = ctx.index.tasks.get(up);
		if (!group) return null;
		const { start, end, at } = datesOf(ctx, group, scenario);
		if (start !== null && end !== null && (from < start || to > end))
			return refused('booking-outside-group', at);
		up = group.parent;
	}
	return null;
}

/** Whether a site counts in `scenario`, unprefixed statements in the top one. */
export const inScenario = (index: SymbolIndex, site: BookingSite, scenario: string): boolean =>
	(site.scenario ?? topScenario(index)) === scenario;

/** Every booking of the person in `scenario`, on any task, that shares time with [from, to). */
export function checkOverlap(
	ctx: EditContext,
	resource: string,
	scenario: string,
	[from, to]: readonly [number, number],
): Refused | null {
	const clash: SourceRange[] = [];
	for (const b of ctx.index.bookings) {
		// A person a macro names may be this one.
		if ((b.resource ?? resource) !== resource || !inScenario(ctx.index, b, scenario)) continue;
		if (!b.intervals)
			return b.textOnly
				? refused('text-only', [b.statement], { textOnly: b.textOnly.reason })
				: refused('unsupported-form', [b.statement]);
		clash.push(...b.intervals.filter((iv) => iv.start < to && from < iv.end).map((iv) => iv.at));
	}
	return clash.length > 0 ? refused('booking-overlap', clash) : null;
}

const CALL = /^\$\{\??\s*([A-Za-z_]\w*)/;

/**
 * Macro calls that may write a booking: in the bodies of the task and the person any call that is not
 * known to write none (lists.ts), elsewhere one whose macro says `booking`.
 */
export function checkMacros(
	ctx: EditContext,
	task: TaskSymbol,
	res: ResourceSymbol,
): Refused | null {
	const { ws, index } = ctx;
	const near =
		checkBodyMacros(ws, index, task, ['booking']) ?? checkBodyMacros(ws, index, res, ['booking']);
	if (near) return near;
	const names = new Set(
		[...index.macros]
			.filter(([, defs]) => defs.some((d) => d.words.has('booking')))
			.map(([name]) => name),
	);
	if (names.size === 0) return null;
	const at: SourceRange[] = [];
	for (const sym of [...index.tasks.values(), ...index.resources.values()])
		for (const call of sym.bodyMacroCalls) {
			const text = ws.files.get(call.file)?.text.sliceString(call.from, call.to) ?? '';
			if (names.has(CALL.exec(text)?.[1] ?? '')) at.push(call);
		}
	return at.length > 0 ? refused('macro-in-body', at) : null;
}

/** `purge booking` in the task: it empties what is above it, so where a line goes would matter. */
export function checkPurge(ctx: EditContext, task: TaskSymbol): Refused | null {
	const at = task.attrs
		.filter((a) => a.keyword === 'purge' && a.value)
		.filter((a) => {
			const v = a.value as SourceRange;
			return /^booking\b/.test(ctx.ws.files.get(v.file)?.text.sliceString(v.from, v.to) ?? '');
		})
		.map((a) => a.statement);
	return at.length > 0 ? refused('unsupported-form', at) : null;
}
