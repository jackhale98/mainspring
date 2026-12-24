// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a `charge` is depends on the account in force where it stands: a cost, income, or an error when there is
 * none. So one side's change to the account of a block (`chargeset`, or its `purge`) clashes with the other
 * side's change to an amount in it (check.ts), unless both sides end up with the same account.
 *
 * Two amounts, or two accounts, clash by themselves (`itemsOf`): TaskJuggler would add up two fixed costs of
 * one task where each side meant the only one, and refuses two accounts of one kind (ADR-0030).
 */
import type { SyntaxNode } from '@lezer/common';
import type { Tri } from './emit';

/** The statements of a block on one side, by value slot (check.ts). */
interface Said {
	readonly text: string;
	readonly bySlot: ReadonlyMap<string, readonly SyntaxNode[]>;
}

const of = ({ text, bySlot }: Said, key: string): string[] =>
	[...bySlot].flatMap(([slot, nodes]) =>
		slot.replace(/^.*:/, '') === key ? nodes.map((n) => text.slice(n.from, n.to).trim()) : [],
	);
const account = (side: Said): string =>
	[...of(side, 'purge').filter((t) => /\schargeset$/.test(t)), ...of(side, 'chargeset')].join('\n');
const amounts = (side: Said): string => of(side, 'charge').join('\n');

/** Whether an amount one side changed would count for an account that the other side chose. */
export function chargeMeetsAccount([base, ours, theirs]: Tri<Said>): boolean {
	const [was, a, b] = [account(base), account(ours), account(theirs)];
	if (a === b) return false;
	const old = amounts(base);
	return (was !== a && old !== amounts(theirs)) || (was !== b && old !== amounts(ours));
}
