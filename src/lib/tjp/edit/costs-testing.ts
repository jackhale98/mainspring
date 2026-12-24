// SPDX-License-Identifier: GPL-2.0-or-later
/** Test helpers for the cost intents: random ones on a plan. Test-only. */
import fc from 'fast-check';
import { costsOf } from './costs-facts';
import { planCosts } from './costs-model';
import { taskCosts } from './costs-read';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type { SymbolIndex } from '../index';
import type { EditIntent } from './types';

export interface Plan {
	readonly snap: WorkspaceSnapshot;
	readonly index: SymbolIndex;
}

export const amount = fc.constantFrom('0', '1200', '90.25', '7.5', '1000000');

export const costStep = fc.record({
	kind: fc.constantFrom('fixed', 'pay', 'account', 'move', 'move', 'add', 'rate', 'new'),
	task: fc.nat(),
	other: fc.nat(),
	index: fc.nat(6),
	amount: fc.option(amount, { freq: 4 }),
	when: fc.constantFrom('onstart' as const, 'onend' as const, 'perday' as const),
});
export type CostStep = typeof costStep extends fc.Arbitrary<infer T> ? T : never;

const at = <T>(list: readonly T[], n: number): T | null => list[n % (list.length || 1)] ?? null;

/** The intent a step means on this plan, or null when it has no target. */
export function intentOf({ snap, index }: Plan, s: CostStep): EditIntent | null {
	const ids = [...index.tasks.keys()];
	const p = planCosts(snap, index);
	const task = at(
		s.kind === 'pay'
			? ids.filter((id) => index.tasks.get(id)?.attrs.some((a) => a.keyword === 'milestone'))
			: ids,
		s.task,
	);
	const accounts = p.accounts.filter((a) => !a.group).map((a) => a.id);
	if (s.kind === 'rate') return { type: 'setDefaultRate', rate: s.amount };
	if (s.kind === 'new') {
		const parent = at(p.accounts, s.other)?.id;
		return parent === undefined ? null : { type: 'addAccount', name: `New ${s.index}`, parent };
	}
	if (task === null) return null;
	if (s.kind === 'fixed') {
		const cost = s.amount === null ? null : { amount: s.amount, when: s.when };
		return { type: 'setFixedCost', task, cost };
	}
	if (s.kind === 'pay') return { type: 'setPayment', task, amount: s.amount };
	if (s.kind === 'account')
		return { type: 'setTaskAccount', task, account: s.amount && at(accounts, s.other) };
	const free = ids.filter((id) => s.kind === 'add' || !`${id}.`.startsWith(`${task}.`));
	const parent = s.other % 4 === 0 ? null : at(free, s.other);
	const kids = parent === null ? index.taskRoots : (index.tasks.get(parent)?.children ?? []);
	const place = s.index % (kids.filter((id) => id !== task).length + 1);
	return s.kind === 'move'
		? { type: 'moveTask', task, parent, index: place }
		: { type: 'addTask', parent, index: place, name: 'New one', attrs: [['length', '1d']] };
}

/** Tasks whose costs TaskJuggler would refuse: an amount without an account, or two under one top account. */
export function wrong({ snap, index }: Plan): string[] {
	const p = planCosts(snap, index);
	const costs = costsOf(snap, index);
	return [...index.tasks.values()].flatMap((t) => {
		const f = costs.of(t);
		if (f.unknown) return [];
		const tops = f.inForce.map((s) => p.byId.get(s.site.ids[0] ?? '')?.top ?? s.site.ids[0]);
		const bare = f.inForce.length === 0 && f.own.some((s) => s.what === 'charge');
		return bare || new Set(tops).size < tops.length ? [t.id] : [];
	});
}

/** What a task's work and amount count for, by task id. */
export function accountsOf({ snap, index }: Plan): Map<string, string> {
	return new Map(
		[...index.tasks.keys()].map((id) => {
			const c = taskCosts(snap, index, id);
			return [id, `${c?.account?.ids.join() ?? '-'} ${JSON.stringify(c?.charge)}`];
		}),
	);
}
