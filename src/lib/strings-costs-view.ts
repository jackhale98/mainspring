// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of the screens of costs (ADR-0030): Settings, the details of a task and a person, and the Costs
 * view. Loaded with them, never by a first load. In the terms of project management, short. What the edits
 * refuse with is strings-costs.ts.
 */
import type { CostLock } from './tjp/edit/costs-types';

const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;
/** "A, B and 3 more". */
const few = (names: readonly string[], most = 3): string =>
	names.length <= most
		? names.join(', ')
		: `${names.slice(0, most).join(', ')} and ${names.length - most} more`;

export const costsViewStrings = {
	title: 'Costs',
	/** Closed, the row of Settings. */
	off: 'Off',
	perDay: (amount: string) => `${amount} a day`,
	setting: {
		rate: 'Default rate per day',
		currency: 'Currency',
		badRate: (example: string) => `Enter an amount such as ${example}.`,
		badCurrency: 'Enter a currency such as EUR or USD.',
		on: 'Turn on costs',
		offButton: 'Turn off costs',
		offNote: 'Rates and amounts stay in the plan.',
		readers: 'Everyone who can read the plan can read the rates.',
		show: 'Open Costs',
		choose: 'The plan has accounts. Which count?',
		costAccount: 'Costs',
		revenueAccount: 'Revenue',
		pick: 'Choose…',
		newAccounts: 'Add new accounts instead',
		needPick: 'Choose both accounts.',
		late: 'People above the rate in the text do not get it.',
		locked: 'Only the text can turn costs on or off.',
		found: 'The accounts and rates of before are used again.',
		leftOut: (names: readonly string[]) =>
			`${many(names.length, 'task keeps its', 'tasks keep their')} own accounts: ${few(names)}.`,
	},
	/** Why a field is for the text only. */
	lock: {
		macro: 'A macro writes this. Change it in the text.',
		shared: 'This text is read more than once. Change it in the text.',
		split: 'Divided between accounts. Change it in the text.',
		several: 'Written more than once. Change it in the text.',
		scenario: 'Written for one scenario. Change it in the text.',
		prefix: 'An include renames the accounts. Change it in the text.',
		unit: 'An amount per hour or week. Change it in the text.',
	} satisfies Record<CostLock, string>,
	showInText: 'Show in text',
	details: {
		row: 'Cost',
		fixed: 'Fixed cost',
		/** The field under a row that already says which amount it is. */
		amount: 'Amount',
		account: 'Account',
		payment: 'Payment',
		when: 'Charged',
		onstart: 'At start',
		onend: 'At end',
		perday: 'Per calendar day',
		perhour: 'Per hour',
		perweek: 'Per week',
		amountPer: (amount: string, when: string) => `${amount} ${when.toLowerCase()}`,
		none: 'None',
		inherited: (name: string, from: string) => `${name} (from ${from})`,
		cost: 'Cost',
		revenue: 'Revenue',
		atCompletion: 'At completion',
		actual: 'Actual',
		subtasks: 'Also for every subtask without its own account.',
		follow: (names: readonly string[]) => `Fixed costs that move with it: ${few(names)}.`,
		noAccount: 'No account: this is not counted.',
		rate: 'Rate per day',
		rateFrom: (amount: string, from: string) => `${amount} from ${from}.`,
		ratePlan: (amount: string) => `${amount} by default.`,
		rateNone: 'No rate.',
		badAmount: (example: string) => `Enter an amount such as ${example}.`,
	},
	/** The history names of the edits. */
	edit: {
		on: 'Costs turned on',
		off: 'Costs turned off',
		rate: (amount: string) => `Default rate: ${amount}`,
		rateCleared: 'Default rate cleared',
		currency: (name: string) => `Currency: ${name}`,
		personRate: (name: string, amount: string) => `Rate of ${name}: ${amount}`,
		personRateCleared: (name: string) => `Rate of ${name} cleared`,
		fixed: (task: string, amount: string) => `Fixed cost of ${task}: ${amount}`,
		fixedCleared: (task: string) => `Fixed cost of ${task} removed`,
		charged: (task: string, when: string) => `Fixed cost of ${task}: ${when.toLowerCase()}`,
		payment: (task: string, amount: string) => `Payment at ${task}: ${amount}`,
		paymentCleared: (task: string) => `Payment at ${task} removed`,
		account: (task: string, account: string) => `Account of ${task}: ${account}`,
		accountCleared: (task: string) => `Account of ${task} inherited`,
		given: (n: number) => `Accounts added to ${many(n, 'task', 'tasks')}`,
	},
	view: {
		back: 'Back',
		by: 'Show by',
		tasks: 'Tasks',
		accounts: 'Accounts',
		people: 'People',
		months: 'Months',
		totals: 'Totals',
		actual: 'Actual',
		remaining: 'Remaining',
		atCompletion: 'At completion',
		revenue: 'Revenue',
		balance: 'Balance',
		budget: 'Budget',
		variance: 'Variance',
		budgetFrom: 'Budget from',
		noBudget: 'No baseline',
		task: 'Task',
		account: 'Account',
		person: 'Person',
		total: 'Total',
		added: 'Added',
		removed: 'Removed',
		waiting: 'Scheduling…',
		stuck: 'Costs show once the plan can be scheduled.',
		outdated: 'The plan has errors. These are the last amounts.',
		noPeople: 'Nobody has a cost yet. Assign people and set their rates.',
		noTasks: 'No tasks yet.',
		without: (n: number) => many(n, 'task has no account', 'tasks have no account'),
		withoutNote: (n: number) => (n === 1 ? 'Its' : 'Their') + ' work is not counted.',
		give: (n: number) => (n === 1 ? 'Add account' : 'Add accounts'),
		textOnly: 'Only the text can add them.',
		showTasks: 'Show the tasks',
		expand: (name: string) => `Open ${name}`,
		collapse: (name: string) => `Close ${name}`,
		scenario: (name: string) => `Scenario: ${name}`,
	},
	/** Not "try again" alone: Safari keeps a failed load until the page is loaded again. */
	loadFailed: 'Could not load Costs. Check the connection, then reload the page.',
} as const;
