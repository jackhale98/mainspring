// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * "Record work" on days that are frozen (ADR-0029, phase-5.md release 10 #7), for the form
 * (components/tracking/RecordWork.svelte), which loads this only for a plan with recorded work of a freeze:
 * what was frozen for the person on the days gives way to what they did (frozen-days.ts). It is one edit.
 */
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
import { midnightOf, type GanttCalendar } from '../gantt/ticks';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import { begunAfter, recordSteps, replaced, workOf } from './frozen-days';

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
	/** The other tasks that lose frozen work, said before the press. */
	readonly replaces: string | null;
	/** Why it cannot be done: the plan would stop, as work after such a task has begun. */
	readonly refused: string | null;
}

export interface Ask {
	readonly task: TaskId;
	readonly resource: string;
	/** As `addBooking` takes it (null: the top one). */
	readonly scenario: string | null;
}

const workFor = (ws: WorkspaceSnapshot, index: SymbolIndex, ask: Ask) =>
	workOf(index, ws.entry, ask.resource, ask.scenario ?? topScenario(index));

export function overFrozen(ws: WorkspaceSnapshot, index: SymbolIndex, ask: Ask, days: Days): Over {
	const name = (t: TaskId): string => index.tasks.get(t)?.name ?? t;
	const lose = replaced(workFor(ws, index, ask), days).filter((t) => t !== ask.task);
	for (const t of lose) {
		const begun = begunAfter(ws, index, t);
		if (begun.length > 0)
			return { replaces: null, refused: trackingStrings.record.leaves(name(t), begun.map(name)) };
	}
	const replaces = lose.length > 0 ? trackingStrings.record.replaces(lose.map(name)) : null;
	return { replaces, refused: null };
}

/** The edit that records `booking` on `days`, or why there is none. */
export function frozenRecord(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	booking: IntentOf<'addBooking'>,
	days: Days,
	env: ZoneEnv,
): { readonly intent: EditIntent } | { readonly refused: string } {
	const ask = { ...booking, scenario: booking.scenario ?? null };
	const { refused } = overFrozen(ws, index, ask, days);
	if (refused !== null) return { refused };
	const steps = recordSteps(workFor(ws, index, ask), booking, days, env);
	if (steps === null) return { refused: refusalStrings['unsupported-form'] };
	return { intent: steps.length === 1 ? booking : { type: 'batch', intents: steps } };
}
