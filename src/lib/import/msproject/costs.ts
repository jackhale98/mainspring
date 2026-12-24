// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The costs of the file (ADR-0030; phase-5.md, release 11 #7): with a standard rate or a fixed cost in it
 * the plan opens with costs on, in the text that turning them on writes. Rates are of people. A fixed cost
 * is a `charge` on the account the task's work goes to; a task nobody works on has the account for other
 * costs. TaskJuggler has no charge that is spread over a task, so one that is counts at the task's end.
 */
import { plainDecimal } from '../../tjp/values/number';
import { isGroup, type Item, type Person } from './model';
import type { Notes } from './notes';
import { clean } from './text';
import type { MspProject } from './types';
import { WORDS } from './words';

/** More is a mistake of the file. */
const MOST = 1e9;

export const money = (amount: number, digits = 2): string =>
	plainDecimal(Number(amount.toFixed(digits)));

const some = (amount: number | null): boolean =>
	amount !== null && amount <= MOST && Number(amount.toFixed(2)) > 0;

export const hasRate = (p: Person): boolean => some(p.from.rate);

export const accountsText: readonly string[] = [
	'account cost "Cost" {',
	'  account labor "Labor"',
	'  account other "Other"',
	'}',
	'account revenue "Revenue"',
	'balance cost revenue',
];

export type CostsOf = (item: Item) => readonly string[];

/** The statements of each task, or null when the file has no costs a plan can have. */
export function costsOf(
	p: MspProject,
	items: readonly Item[],
	people: readonly Person[],
	notes: Notes,
): CostsOf | null {
	for (const t of p.tasks)
		if (t.whole && (t.fixedCost || t.extras.includes('cost')))
			notes.add('cost', clean(t.name) || WORDS.plan);
	for (const { from, name } of people)
		if (from.rate !== null && (from.rate < 0 || from.rate > MOST) && !from.extras.includes('rates'))
			notes.add('rates', name);
	const charges = new Map<Item, string>();
	for (const item of items) {
		const cost = item.task?.fixedCost;
		if (!cost) continue;
		// Less than half a cent is nothing.
		if (cost.amount < 0.005) continue;
		if (!some(cost.amount)) {
			notes.add('cost', item.name);
			continue;
		}
		if (cost.when === 'spread' && item.size.kind !== 'milestone')
			notes.add('cost-spread', item.name);
		charges.set(
			item,
			`charge ${money(cost.amount)} ${cost.when === 'start' ? 'onstart' : 'onend'}`,
		);
	}
	if (charges.size === 0 && !people.some(hasRate)) return null;
	return (item) => {
		const charge = charges.get(item);
		const other = charge !== undefined && !isGroup(item) && item.crew.length === 0;
		const account = `chargeset ${other ? 'other' : 'labor'}`;
		return [
			...(item.parent === null ? [account] : other ? ['purge chargeset', account] : []),
			...(charge === undefined ? [] : [charge]),
		];
	};
}
