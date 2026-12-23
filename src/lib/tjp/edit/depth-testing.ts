// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The edits of release 6 (phase-5.md 5.4) as cases, for depth.test.ts (the text written, and every
 * refusal) and depth.engine.test.ts (the plan written gives no message and plans as `plans` says, and
 * TaskJuggler says what `says` names to a refused change written by hand). The tables are in
 * depth-allocations-testing.ts, depth-limits-testing.ts,
 * depth-shifts-testing.ts and depth-links-testing.ts.
 */
import type { EditIntent, RefusalReason } from './types';

export const HEADER = 'project p "P" 2026-01-05 +10w {\n  timezone "UTC"\n  now 2026-01-05\n}\n';
export const SCENARIOS = HEADER.replace(
	'}\n',
	'  scenario plan "Plan" { scenario act "Act" }\n}\n',
);
export const PEOPLE = 'resource ana "Ana"\nresource bo "Bo"\nresource cy "Cy"\n';
export const TASK = 'task a "A" {\n  effort 3d\n  allocate ana\n}\n';

/** The first text of a pair in the plan, and what stands there after the edit. */
export type Swap = readonly [from: string, to: string];

export interface Edited {
	readonly name: string;
	readonly plan: string;
	readonly intent: EditIntent;
	readonly swaps: readonly Swap[];
	/**
	 * What the schedule shows afterwards, per task, or per `scenario:task`: its dates and who works on it
	 * how long each day, `01-05 09:00 > 01-06 13:00 | ana 01-05 8h, ana 01-06 4h`.
	 */
	readonly plans?: Readonly<Record<string, string>>;
}

export interface Refusal {
	readonly name: string;
	readonly plan: string;
	readonly intent: EditIntent;
	readonly reason: RefusalReason;
	/** The change written by hand, and the message TaskJuggler gives. */
	readonly hand?: { readonly swaps: readonly Swap[]; readonly says: string };
}

export const change = (plan: string, swaps: readonly Swap[]): string =>
	swaps.reduce((text, [from, to]) => {
		if (!text.includes(from)) throw new Error(`not in the plan: ${from}`);
		return text.replace(from, () => to);
	}, plan);

/** A change by hand, for `Refusal.hand`. */
export const by = (
	says: string,
	from: string,
	to: string,
	...more: readonly Swap[]
): Refusal['hand'] => ({ swaps: [[from, to], ...more], says });
export const edit = (
	name: string,
	plan: string,
	intent: EditIntent,
	swaps: readonly Swap[],
	plans?: Edited['plans'],
): Edited => ({ name, plan, intent, swaps, ...(plans ? { plans } : {}) });
export const no = (
	name: string,
	reason: Refusal['reason'],
	plan: string,
	intent: EditIntent,
	hand?: Refusal['hand'],
): Refusal => ({ name, reason, plan, intent, ...(hand ? { hand } : {}) });
