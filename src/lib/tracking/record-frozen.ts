// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * "Record work" on days that are frozen (ADR-0029, phase-5.md release 10 #7), for the form
 * (components/tracking/RecordWork.svelte), which loads this only for a plan with recorded work of a freeze:
 * what was frozen for the person on the days gives way to what they did (frozen-days.ts). It is one edit.
 */
import type { ScheduleResult } from '../../engine/protocol';
import { refusalStrings } from '../strings';
import { trackingStrings } from '../strings-tracking';
import '../tjp/edit/batch';
import '../tjp/edit/freeze';
import { topScenario } from '../tjp/edit/dep-graph';
import { bookingsPath } from '../tjp/edit/freeze-file';
import type { EditIntent, IntentOf, TaskId } from '../tjp/edit/types';
import type { BookingSite, SymbolIndex } from '../tjp/index';
import type { ZoneEnv } from '../tjp/values/civil';
import { daysFromCivil } from '../tjp/values/civil';
import { dateEpoch, epochAt, parseDate } from '../tjp/values/date';
import { midnightOf, type GanttCalendar } from '../gantt/ticks';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import { recordSteps, replaced, workOf } from './frozen-days';
import { common, stopOf } from './frozen-stop';

/** Epoch seconds, midnight to midnight. */
type Days = readonly [start: number, end: number];

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The whole days the form's two dates span; null while they say none. */
export function daysOf(
	form: { readonly from: string; readonly to: string },
	cal: GanttCalendar,
): Days | null {
	const day = (text: string): number | null => {
		const m = DATE.exec(text);
		return m ? daysFromCivil(Number(m[1]), Number(m[2]), Number(m[3])) : null;
	};
	const [a, b] = [day(form.from), day(form.to)];
	if (a === null || b === null || b < a) return null;
	const epoch = (d: number): number => cal.startEpoch + midnightOf(cal, d) * 60;
	return [epoch(a), epoch(b + 1)];
}

/** Without what a freeze wrote: only work recorded by hand stands in the way of a record. */
export const byHand = (sites: readonly BookingSite[], entry: string): readonly BookingSite[] =>
	sites.filter((b) => b.statement.file !== bookingsPath(entry));

export interface Over {
	/** The tasks that lose frozen work, said before the press. */
	readonly replaces: string | null;
	/** Why it cannot be done: the plan would stop. */
	readonly refused: string | null;
}

export interface Ask {
	readonly booking: IntentOf<'addBooking'>;
	/** The days of the form (`daysOf`): what was frozen on them for the person goes. */
	readonly days: Days;
	/** The schedule on screen, and its times. */
	readonly result: ScheduleResult;
	readonly cal: GanttCalendar;
}

/** The scenario work is recorded in (null: the top one). */
const scenarioOf = (index: SymbolIndex, { booking }: Ask): string =>
	booking.scenario ?? topScenario(index);

/** A date `recordedDates` wrote. */
function instant(text: string, env: ZoneEnv): number | null {
	const d = parseDate(text);
	const at = d.ok && d.value.kind === 'date' ? dateEpoch(d.value.date, env) : null;
	return at?.ok ? at.value : null;
}

export function overFrozen(ws: WorkspaceSnapshot, index: SymbolIndex, ask: Ask): Over {
	const { booking, days, result, cal } = ask;
	const { task, resource } = booking;
	const scenario = scenarioOf(index, ask);
	const name = (t: TaskId): string => index.tasks.get(t)?.name ?? t;
	const at = (m: number): number => epochAt(m, cal.startEpoch);
	const working =
		result.resources.find((x) => x.id === resource)?.scenarios[scenario]?.workingTime ??
		result.project?.workingTime ??
		[];
	const [from, to] = [instant(booking.start, cal.env), instant(booking.end, cal.env)];
	const hours =
		from === null || to === null
			? []
			: common(
					[[from, to]],
					working.map(([s, e]) => [at(s), at(e)] as const),
				);
	const stop = stopOf(ws, index, { task, resource, scenario, days: [days], hours }, (t) => {
		const d = result.tasks.find((x) => x.id === t)?.scenarios[scenario];
		return d
			? { start: d.start === null ? null : at(d.start), end: d.end === null ? null : at(d.end) }
			: null;
	});
	if (stop) {
		const refused = trackingStrings.record.stops[stop.why](name(stop.task), stop.others.map(name));
		return { replaces: null, refused };
	}
	const work = workOf(index, ws.entry, resource, scenario);
	const length = (list: ReadonlyArray<readonly [number, number]>): number =>
		list.reduce((n, [s, e]) => n + e - s, 0);
	// The task itself is no news, unless it gets fewer hours than it had.
	const own = work.frozen.filter((f) => f.task === task).map((f) => f.at);
	const less = length(hours) < length(common(own, [days]));
	const lose = replaced(work, days).filter((t) => t !== task || less);
	const replaces = lose.length > 0 ? trackingStrings.record.replaces(lose.map(name)) : null;
	return { replaces, refused: null };
}

/** The edit that records the work, or why there is none. */
export function frozenRecord(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	ask: Ask,
): { readonly intent: EditIntent } | { readonly refused: string } {
	const { booking, days, cal } = ask;
	const { refused } = overFrozen(ws, index, ask);
	if (refused !== null) return { refused };
	const work = workOf(index, ws.entry, booking.resource, scenarioOf(index, ask));
	const steps = recordSteps(work, booking, days, cal.env);
	if (steps === null) return { refused: refusalStrings['unsupported-form'] };
	return { intent: steps.length === 1 ? booking : { type: 'batch', intents: steps } };
}
