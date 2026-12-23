// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What each person is asked in a round (ADR-0024 #2): the tasks the engine booked them on that are late,
 * running, or start within ten working days, by the rules of My work (work/mine.ts). A person with none of
 * these is not asked. Read from the newest good schedule and the text; nothing here changes either.
 */
import type { ScheduleResult } from '../../engine/protocol';
import { factsOf } from '../gantt/intents-facts';
import { dayOf, type GanttCalendar } from '../gantt/ticks';
import type { WorkingTime } from '../schedule/working-time';
import type { ResourceId, SymbolIndex, TaskId } from '../tjp/index';
import { nowOf, workItems } from '../work/items';
import { mine } from '../work/mine';
import type { WorkItem } from '../work/types';
import { refOf } from './bytes';
import { encodeAsk, linkOf, MAX_LINK, MAX_TASKS } from './codec';
import { MAX_EFFORT, type Ask, type AskTask, type Day } from './types';

export interface AskSource {
	readonly result: ScheduleResult;
	readonly scenario: string;
	readonly index: SymbolIndex;
	readonly wt: WorkingTime;
	readonly cal: GanttCalendar;
}

/** One task a person can be asked about, with its id for the manager's side. */
export interface Asked extends AskTask {
	readonly id: TaskId;
	readonly late: boolean;
}

export interface Person {
	readonly id: ResourceId;
	readonly name: string;
	/** Late first, then what runs, then what starts soon. */
	readonly tasks: readonly Asked[];
}

/** The plan's status date as a day; what ends at midnight ended the day before. */
export const statusDay = (s: AskSource): Day =>
	s.result.project ? dayOf(s.cal, nowOf(s.result.project)) : 0;

/** The ids that `refOf` tells apart; a pair it does not is left out, as nobody could say whose answer it is. */
export function byRef(ids: Iterable<string>): ReadonlyMap<number, string> {
	const out = new Map<number, string>();
	const twice = new Set<number>();
	for (const id of ids) {
		const ref = refOf(id);
		if (out.has(ref)) twice.add(ref);
		else out.set(ref, id);
	}
	for (const ref of twice) out.delete(ref);
	return out;
}

function asked(s: AskSource, i: WorkItem): Asked | null {
	if (i.start === null || i.end === null) return null;
	const start = dayOf(s.cal, i.start);
	const size = factsOf(s.index, s.result, i.task)?.sizing;
	const amount = size?.attr === 'effort' ? size.amount : null;
	const effort =
		amount !== null && amount <= MAX_EFFORT && size?.unit ? { amount, unit: size.unit } : null;
	return {
		id: i.task,
		ref: refOf(i.task),
		name: i.name,
		group: i.path.at(-1) ?? '',
		start,
		end: Math.max(start, dayOf(s.cal, i.end > i.start ? i.end - 1 : i.end)),
		complete: i.recorded === null ? null : Math.round(i.recorded),
		expected: i.expected === null ? null : Math.min(100, Math.round(i.expected)),
		effort,
		milestone: i.milestone,
		late: i.late !== null,
	};
}

/** Everyone with something to ask, in the plan's order of people. */
export function people(s: AskSource): readonly Person[] {
	const project = s.result.project;
	if (!project) return [];
	const items = workItems(s.result, s.scenario);
	const now = nowOf(project);
	const known = byRef(s.index.tasks.keys());
	const persons = byRef(s.index.resources.keys());
	const out: Person[] = [];
	for (const r of s.result.resources) {
		const groups = mine(items, r.id, now, s.wt);
		const tasks = [groups.get('late'), groups.get('now'), groups.get('next')]
			.flatMap((g) => g ?? [])
			.map((i) => asked(s, i))
			.filter((t): t is Asked => t !== null && known.get(t.ref) === t.id);
		if (tasks.length > 0 && persons.get(refOf(r.id)) === r.id)
			out.push({ id: r.id, name: r.name, tasks });
	}
	return out;
}

export interface Made {
	readonly link: string;
	/** The tasks in it, in the order given. */
	readonly tasks: readonly Asked[];
	/** The tasks that did not fit, those that start last first. */
	readonly left: readonly Asked[];
}

/** The link for one person: with every task when it stays under `MAX_LINK`, else without those that start last. */
export async function askLink(
	page: string,
	round: Omit<Ask, 'person' | 'personName' | 'tasks'>,
	person: Person,
): Promise<Made> {
	const last = [...person.tasks].sort((a, b) => b.start - a.start);
	const make = async (drop: number): Promise<Made> => {
		const left = last.slice(0, drop);
		const tasks = person.tasks.filter((t) => !left.includes(t));
		const ask = { ...round, person: refOf(person.id), personName: person.name, tasks };
		return { link: linkOf('ask', page, await encodeAsk(ask)), tasks, left };
	};
	// The fewest to leave out: a link gets shorter with every task that goes.
	let low = Math.max(0, last.length - MAX_TASKS);
	let best = await make(low);
	if (best.link.length <= MAX_LINK) return best;
	let high = last.length;
	best = await make(high);
	while (high - low > 1) {
		const mid = (low + high) >> 1;
		const m = await make(mid);
		if (m.link.length <= MAX_LINK) [high, best] = [mid, m];
		else low = mid;
	}
	return best;
}
