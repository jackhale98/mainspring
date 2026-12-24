// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The format of a plan's baselines (ADR-0026 #3): comment lines, one for each task.
 *
 *     # baseline bhl606c1 "Approved in March" 2026-03-02T14:30Z
 *     # task design.research 2026-03-02T09:00Z 2026-03-06T17:00Z "Research"
 *     # end
 *
 * Times are absolute, in epoch minutes here. Set while costs are on, a line also has the task's cost at
 * completion after its name (ADR-0030 #8): `"Research" 1200.5`. A group's has only its own charges, so that
 * the lines add up to the whole wherever a task is moved later. A line that does not read is skipped, and so is what follows the
 * known values on a line: a later version may add some. A baseline without its `end` (a merge cut it) goes to
 * the next one. Of two with one id the later is not read, or an edit of one could change the other.
 */
import type { TaskId } from '../tjp/index';
import { plainDecimal } from '../tjp/values/number';

export interface BaselineTask {
	readonly id: TaskId;
	readonly name: string;
	/** Epoch minutes; null for a task that had no dates. */
	readonly start: number | null;
	readonly end: number | null;
	/** At completion, without that of subtasks; none when the baseline was set without costs. */
	readonly cost?: number;
}
export interface Baseline {
	readonly id: string;
	readonly name: string;
	/** When it was set, in epoch minutes. */
	readonly at: number;
	/** In the plan's order. */
	readonly tasks: readonly BaselineTask[];
	/** Its lines in the text, the last line's break included. */
	readonly from: number;
	readonly to: number;
	/** Its name in the text, quotes included. */
	readonly nameAt: { readonly from: number; readonly to: number };
}

const STRING = String.raw`"(?:[^"\\]|\\.)*"`;
const TIME = String.raw`\d{4}-\d\d-\d\dT\d\d:\d\dZ`;
const HEAD = new RegExp(String.raw`^\s*#\s*baseline\s+([A-Za-z]\w*)\s+(${STRING})\s+(${TIME})`);
const TASK = new RegExp(
	String.raw`^\s*#\s*task\s+([\w.]+)\s+(${TIME}|-)\s+(${TIME}|-)(?:\s+(${STRING})(?:\s+(-?\d+(?:\.\d+)?)(?=\s|$))?)?`,
);
const END = /^\s*#\s*end\s*$/;

const read = (s: string): string | null => {
	try {
		return JSON.parse(s) as string;
	} catch {
		return null;
	}
};
/** Epoch minutes; null for `-` and for a day that is not in the calendar. */
const minutes = (s: string): number | null => {
	const ms = Date.parse(s);
	return Number.isNaN(ms) ? null : ms / 60_000;
};
const time = (m: number | null): string =>
	m === null ? '-' : `${new Date(m * 60_000).toISOString().slice(0, 16)}Z`;

export function parseBaselines(text: string): readonly Baseline[] {
	const out: Baseline[] = [];
	const seen = new Set<string>();
	let open: (Omit<Baseline, 'tasks' | 'to'> & { tasks: BaselineTask[] }) | null = null;
	const close = (to: number): void => {
		if (open && !seen.has(open.id)) {
			seen.add(open.id);
			out.push({ ...open, to });
		}
		open = null;
	};
	let at = 0;
	for (const line of text.split('\n')) {
		const next = Math.min(at + line.length + 1, text.length);
		const head = HEAD.exec(line);
		if (head) {
			close(at);
			const [all, id = '', quoted = '', when = ''] = head;
			const name = read(quoted);
			const set = minutes(when);
			const q = at + all.lastIndexOf(quoted);
			if (name !== null && set !== null)
				open = {
					id,
					name,
					at: set,
					tasks: [],
					from: at,
					nameAt: { from: q, to: q + quoted.length },
				};
		} else if (open && END.test(line)) close(next);
		else if (open) {
			const task = TASK.exec(line);
			const [, id = '', start = '-', end = '-', name, cost] = task ?? [];
			if (task)
				open.tasks.push({
					id,
					start: minutes(start),
					end: minutes(end),
					name: (name && read(name)) || id,
					...(cost === undefined ? {} : { cost: Number(cost) }),
				});
		}
		at = next;
	}
	close(text.length);
	return out;
}

export const FILE_HEAD = (entry: string): readonly string[] => [
	`# Baselines of ${entry}, kept by Mainspring. TaskJuggler does not read this file.`,
	'#',
];

/** More digits than cents: thousands of lines are added up. Never `-0`. */
const amount = (n: number): string => plainDecimal(Number(n.toFixed(6)) || 0);

/** The lines of a new baseline. */
export const printBaseline = (
	b: Pick<Baseline, 'id' | 'name' | 'at' | 'tasks'>,
): readonly string[] => [
	`# baseline ${b.id} ${JSON.stringify(b.name)} ${time(b.at)}`,
	...b.tasks.map(
		(t) =>
			`# task ${t.id} ${time(t.start)} ${time(t.end)} ${JSON.stringify(t.name)}` +
			(t.cost === undefined ? '' : ` ${amount(t.cost)}`),
	),
	'# end',
];
