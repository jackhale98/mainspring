// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Which accounts a task's Account field offers (ADR-0030; costs-types.ts, "The way through the views" 4). A
 * payment stays a payment and a task with others in it stays on its side, since its account is theirs too:
 * a choice that would turn an amount from cost into income, or leave it without an account, is not in the
 * list, also when it is "as the group has it".
 */
import { accountChoices } from '../tjp/edit/costs-read';
import type { AccountRow, CostsState, TaskCosts } from '../tjp/edit/costs-types';

type Side = 'cost' | 'revenue';

export interface AccountOptions {
	/** The account the task itself sets; '' for the one it gets from above, or none. */
	readonly own: string;
	/** Whether "as the group has it" (or none) is offered. */
	readonly inherit: boolean;
	readonly groups: readonly { readonly side: Side; readonly list: readonly AccountRow[] }[];
	/** Its own account when it is not one of the two that count, so that the field can show it. */
	readonly other: string | null;
}

export function accountOptions(costing: CostsState, t: TaskCosts, parent: boolean): AccountOptions {
	const sideOf = (ids: readonly string[] | undefined): Side | null =>
		costing.accounts.find((a) => a.id === ids?.[0])?.side ?? null;
	const ids = t.account?.ids ?? [];
	const own = t.account && t.account.from === null && ids.length === 1 ? ids[0]! : '';
	const side = sideOf(ids);
	const payment = t.charge !== null && t.chargeIs === 'payment';
	const sides: readonly Side[] = payment
		? ['revenue']
		: parent
			? [side ?? 'cost']
			: ['cost', 'revenue'];
	const above = sideOf(t.inherited?.ids);
	const amounts = t.charge !== null || t.follow.length > 0;
	const inherit = own === '' || (above === null ? !amounts : sides.includes(above));
	const groups = sides.map((s) => ({ side: s, list: accountChoices(costing, s) }));
	const listed = own === '' || groups.some((g) => g.list.some((a) => a.id === own));
	return { own, inherit, groups, other: listed ? null : own };
}
