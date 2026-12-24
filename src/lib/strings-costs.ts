// SPDX-License-Identifier: GPL-2.0-or-later
// Copy of costs (ADR-0030) that the edits need: it loads with their handlers (tjp/edit/costs.ts).
import { refusalStrings } from './strings';
import type { CostRefusal } from './tjp/edit/types';

/** The accounts turning costs on writes, in the plan's text. Their ids are made from these. */
export const costAccountNames = {
	cost: 'Cost',
	labor: 'Labor',
	other: 'Other',
	revenue: 'Revenue',
} as const;

export const costRefusals = {
	'cost-form':
		'This amount or account is written in a form that can only be edited as text: divided between accounts, more than one, or for one scenario.',
	'not-a-milestone': 'Only a milestone can have a payment.',
	'milestone-per-day': 'A milestone takes no time, so it cannot cost an amount per day.',
	'costs-off': 'Costs are off for this plan. Turn them on in Settings first.',
	'costs-which':
		'The plan already has accounts. Choose which one is for costs and which one is for revenue.',
	'cost-other':
		'This task already has an amount of the other kind, or an account for the other kind. Remove that first.',
	'charge-no-account':
		'An amount in this task would be left without an account, and TaskJuggler would refuse the plan. Choose another account, or remove the amount first.',
	'account-in-use':
		'Tasks are charged to that account, so it cannot have accounts in it. Add the new one beside it.',
	'cost-hidden':
		'A macro, or a setting for one scenario, has a say in the account of this task, and that could change with the group. Move it in the text.',
} satisfies Record<CostRefusal, string>;

Object.assign(refusalStrings, costRefusals);
