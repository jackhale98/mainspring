// SPDX-License-Identifier: GPL-2.0-or-later
/** Test helpers for the costs of a merge: random pairs of edits, and what a plan's text says, read by the edit API. */
import fc from 'fast-check';
import { applyIntent } from '../edit/apply';
import '../edit/costs';
import { costsOf, idsOf, setText } from '../edit/costs-facts';
import { planCosts } from '../edit/costs-model';
import { costStep, intentOf, type CostStep } from '../edit/costs-testing';
import { setup, textsAfter } from '../edit/testing';
import type { EditIntent } from '../edit/types';
import { mergeAll } from './testing';
import { resolve } from './resolve';
import { isUnresolved, type WorkspaceMerge } from './types';

export const E = 'plan.tjp';
const HEAD = `project p "P" 2026-01-05 +6m {
  timezone "UTC"
}

rate 400
account cost "Cost" {
  account labor "Labor"
  account other "Other"
}
account revenue "Revenue"
balance cost revenue

resource ann "Ann"
resource bo "Bo"
`;
/** Groups with an account of each kind and without, amounts inside, and groups in groups. */
export const PLAN = `${HEAD}
task a "A" {
  chargeset labor
  task x "X" {
    effort 1d
    allocate ann
  }
  task z "Z" {
    length 1d
    charge 50 onstart
  }
  task g "G" {
    task p "P" {
      length 1d
    }
    task q "Q" {
      length 2d
      charge 5 perday
    }
  }
}
task b "B" {
  chargeset other
  task y "Y" {
    effort 1d
    allocate bo
  }
  task h "H" {
    purge chargeset
    chargeset revenue
    task s "S" {
      milestone
      charge 100 onstart
    }
  }
}
task n "N" {
  task k "K" {
    length 1d
  }
  task o "O" {
    task w "W" { length 1d }
    task m "M" { milestone }
  }
}
task r "R" {
  chargeset revenue
  task i "I" {
    length 1d
    charge 9 onend
  }
}
`;
const OFF = PLAN.replace('balance cost revenue\n', '');
const PLAIN = PLAN.replace(/rate 400\n[^]*?balance cost revenue\n/, '').replace(
	/^ *(purge |chargeset |charge ).*\n/gm,
	'',
);
export const BASES = [PLAN, PLAN, PLAN, OFF, PLAIN];

export const step = fc.oneof(
	{ weight: 8, arbitrary: costStep.map((s) => ({ cost: s })) },
	{
		weight: 2,
		arbitrary: fc.record({ other: fc.constantFrom('on', 'off', 'gone', 'long'), task: fc.nat() }),
	},
);
export type Step = { cost: CostStep } | { other: string; task: number };

/** The text after some steps; those that are refused do nothing. */
export function after(text: string, steps: readonly Step[], said: EditIntent[] = []): string {
	return steps.reduce((t, s) => {
		const plan = setup(t);
		const ids = [...plan.index.tasks.keys()];
		const task = 'task' in s ? (ids[s.task % ids.length] ?? '') : '';
		const others: Record<string, EditIntent> = {
			on: { type: 'setUpCosts', rate: null, currency: '' },
			off: { type: 'turnOffCosts' },
			gone: { type: 'deleteTask', task },
			long: { type: 'setAttr', task, attr: 'priority', value: '700' },
		};
		const intent = 'cost' in s ? intentOf(plan, s.cost) : (others[s.other] ?? null);
		if (!intent) return t;
		const r = applyIntent(plan.snap, plan.index, intent);
		if (r.status !== 'edit') return t;
		said.push(intent);
		return textsAfter(plan.snap, r)[E] ?? t;
	}, text);
}

export interface Pair {
	readonly base: string;
	readonly ours: string;
	readonly theirs: string;
	readonly merge: WorkspaceMerge;
	/** The clean result, or that of every choice: all of one side, then the mixed ones. */
	readonly results: ReadonlyArray<{ readonly take: string; readonly text: string }>;
}

/** Both sides' edits merged, with what can come of it. */
export function pairOf(base: string, ours: string, theirs: string): Pair {
	const merge = mergeAll(E, { [E]: base }, { [E]: ours }, { [E]: theirs });
	const { conflicts } = merge;
	const n = Math.min(conflicts.length, 5);
	const masks = conflicts.length === 0 ? [0] : [0, 2 ** 30 - 1];
	for (let i = 1; i < 2 ** n - 1; i++) masks.push(i);
	const results = masks.flatMap((mask) => {
		const takes = conflicts.map((c, i) => c.only ?? (mask & (1 << i) ? 'theirs' : 'ours'));
		const files = resolve(
			merge,
			conflicts.map((c, i) => ({ conflict: c.id, take: takes[i] ?? 'ours' })),
		);
		return isUnresolved(files) ? [] : [{ take: takes.join(), text: files.get(E) ?? '' }];
	});
	return { base, ours, theirs, merge, results };
}

interface TaskSays {
	readonly charge: string;
	/** The top-level accounts it counts below. */
	readonly tops: string;
	readonly wrong: string;
}

/** What every task says about costs, by id. */
export function read(text: string): Map<string, TaskSays> {
	const { snap, index } = setup(text);
	const p = planCosts(snap, index);
	const costs = costsOf(snap, index);
	return new Map(
		[...index.tasks.values()].map((t) => {
			const f = costs.of(t);
			const sets = f.inForce.map((s) => p.byId.get(s.site.ids[0] ?? '')?.top ?? '?');
			const charges = f.own.filter((s) => s.what === 'charge').map((s) => setText(snap, s));
			const bad = [
				...(charges.length > 0 && sets.length === 0 ? ['no account'] : []),
				...(new Set(sets).size < sets.length ? ['two of one kind'] : []),
				...idsOf(f.inForce).filter((id) => p.byId.get(id)?.group !== false),
			];
			const tops = [...new Set(sets)].sort().join();
			return [t.id, { charge: charges.join(), tops, wrong: bad.join() }];
		}),
	);
}

/**
 * What a result says that it must not: something TaskJuggler refuses, or an amount below another top-level
 * account than in the versions that have that amount.
 */
export function faults(p: Pair, text: string): string[] {
	const [ours, theirs, now] = [read(p.ours), read(p.theirs), read(text)];
	return [...now].flatMap(([id, t]) => {
		if (t.wrong !== '') return [`${id}: ${t.wrong}`];
		const from = [ours.get(id), theirs.get(id)].filter((x) => x && x.charge === t.charge);
		return t.charge !== '' && from.length > 0 && !from.some((x) => x?.tops === t.tops)
			? [`${id}: ${t.charge} counts for ${t.tops}, not ${from.map((x) => x?.tops).join(' or ')}`]
			: [];
	});
}
