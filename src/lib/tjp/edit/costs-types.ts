// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a view needs to show and to edit costs (ADR-0030, phase-5.md release 11). Everything here is a pure
 * function of the text and its index. The amounts themselves are the engine's (`ScheduleResult.costs`): no
 * module of the edit API adds anything up.
 *
 * - costs.ts: importing it adds the handlers of the seven intents, their names, the texts of their
 *   refusals (strings-costs.ts), and what `addTask`, `moveTask` and `moveToFile` do for costs
 *   (`COSTS`, costs-hook.ts). **The app has it before the first edit of a plan that needs it**: one whose text
 *   has a cost statement (`hasCostText(index)`, costs-hook.ts, without weight) or whose result has `costs` (a
 *   plan can have `balance` and not one task with an account yet), and not only when a costs view opens. A plan
 *   with costs turned off still has its accounts, and a move in it needs them. The first touch or key fetches
 *   it (`loadCosts`, app.svelte.ts), so that opening such a plan stays as light as any other, and the
 *   dispatcher waits for it. Without costs.ts a move to another group and a new top-level task are refused in
 *   such a plan (`costs-loading`: try again).
 * - costs-read.ts: the functions of `CostsApi` below. They work without the handlers.
 *
 * **The way through the views:**
 *
 * 1. `costsState` says whether costs are on. While they are off nothing about costs is shown, but in
 *    Settings: "Costs" asks for a rate and a currency and dispatches `setUpCosts`. `state.lock`: only the text
 *    can turn them on or off. `state.found`: accounts of an earlier time, which turning on uses again (so the
 *    rate is `state.rate` already). With `state.choose` the plan has accounts and the text does not say which
 *    two count: ask, and give them as `accounts` (top-level ones of `state.accounts`), or `'new'`.
 * 2. `leftOut` lists the top-level tasks turning on leaves alone, before or after: they have an account
 *    somewhere inside, or a macro writes them.
 * 3. A person: `personRate`. Setting it is `setResourceAttr` with `rate`, back to the inherited one
 *    `removeResourceAttr`. The plan's own rate is `setDefaultRate`; with `state.rate.late`, people above it in
 *    the text do not get it. The currency later is `setProjectAttr` (`'"EUR"'`).
 * 4. A task: `taskCosts`. Show "Payment" for `milestone`, "Fixed cost" for the others and for a milestone with
 *    a fixed cost; `lock` and `accountLock` say why a row is text only. `accountChoices` is the Account list.
 *    A milestone with a payment is charged to a revenue account; offer only those for it.
 *    **A new account is also the account of every task inside that sets none**, for its work and its charge.
 *    Say so when the task has subtasks, and name the amounts in `follow`. Between cost and revenue it is
 *    more than another row: a fixed cost inside becomes income, or income a cost. So for a task with
 *    subtasks offer only the side it is on, or ask first.
 * 5. `withoutAccount` of the result: `giveAccounts` is the one press that adds them, as one `batch`.
 *
 * Amounts are TaskJuggler's numbers, as text: digits with at most one point, `1200` or `90.25`, no sign and no
 * thousands separator. Anything else is `invalid-value`, so a view turns what a person types into one.
 *
 * Amounts, accounts and rates are the plan's own scenario's, and so the same in all of them. One written for
 * another scenario is `scenario`: it is shown by the engine's amounts and edited as text.
 */
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type { SourceRange, SymbolIndex } from '../index';
import type { EditIntent, IntentOf, ResourceId, TaskId } from './types';

/** Why only the text can change it (`cost-form`, or `text-only` and `macro-in-body` for a macro). */
export type CostLock =
	/** A macro writes it, or may. */
	| 'macro'
	/** Its file is read more than once. */
	| 'shared'
	/** A `chargeset` divided between accounts. */
	| 'split'
	/** Several charges on one task, several accounts at once, or several `rate` or `balance` lines. */
	| 'several'
	/** One written for a scenario. */
	| 'scenario'
	/** An include gives the accounts a prefix (`accountprefix`). */
	| 'prefix'
	/** A charge per hour or per week. */
	| 'unit';

/** An account of the plan, also one that costs do not count (`side` null). */
export interface AccountRow {
	readonly id: string;
	readonly name: string;
	/** The account it is in; null for a top-level one. */
	readonly parent: string | null;
	/** By the top-level account it is in: one of `balance`, or null. */
	readonly side: 'cost' | 'revenue' | null;
	/** Has accounts below it: TaskJuggler charges tasks to the lowest ones only. */
	readonly group: boolean;
	/** `aggregate resources`: it adds up people, and no task can be charged to it. */
	readonly people: boolean;
	readonly at: SourceRange;
}

export interface CostsState {
	/** The plan has a `balance`: the engine gives `costs`. */
	readonly on: boolean;
	/** The two accounts of `balance`, by id; null while costs are off. */
	readonly cost: string | null;
	readonly revenue: string | null;
	/** Why costs can only be turned on or off in the text. */
	readonly lock: CostLock | null;
	/** Every account, in reading order: one before those in it. */
	readonly accounts: readonly AccountRow[];
	/** While costs are off: the two accounts turning them on uses again; null: it writes new ones. */
	readonly found: { readonly cost: string; readonly revenue: string } | null;
	/** While costs are off: the plan has accounts, and which two count must be asked. */
	readonly choose: boolean;
	/** The plan's currency; TaskJuggler's own is `EUR`. Null `written`: the header does not say. */
	readonly currency: { readonly name: string; readonly written: boolean };
	/** What a person costs per day who has no rate of their own. */
	readonly rate: PlanRate;
}

export interface PlanRate {
	/** Null: none is written, so 0. */
	readonly amount: string | null;
	/** Somebody is declared above it, and does not get it. */
	readonly late: boolean;
	readonly lock: CostLock | null;
}

export interface PersonRate {
	/** The person's own; null for none. */
	readonly own: string | null;
	/** What holds without it: from a group, or from the plan (`from` null). Null: 0. */
	readonly inherited: { readonly amount: string; readonly from: ResourceId | null } | null;
	readonly lock: CostLock | null;
}

export interface TaskAccount {
	/** One; several for a divided `chargeset`, or for two at once. */
	readonly ids: readonly string[];
	/** The group that sets it; null: the task itself. */
	readonly from: TaskId | null;
}

export interface TaskCharge {
	readonly amount: string;
	readonly when: 'onstart' | 'onend' | 'perday' | 'perhour' | 'perweek';
}

export interface TaskCosts {
	readonly milestone: boolean;
	/** Where its work and its charge count; null: nowhere, so it costs nothing. */
	readonly account: TaskAccount | null;
	/** What `setTaskAccount` with null gives. */
	readonly inherited: TaskAccount | null;
	readonly accountLock: CostLock | null;
	/** The task's own charge: a payment when it is a milestone on a revenue account, else a fixed cost. */
	readonly charge: TaskCharge | null;
	readonly chargeIs: 'cost' | 'payment';
	/**
	 * The tasks in it that have a charge and take their account from here or from above, in plan order: a new
	 * account counts their amounts too.
	 */
	readonly follow: readonly TaskId[];
	readonly lock: CostLock | null;
}

export interface CostsApi {
	costsState(ws: WorkspaceSnapshot, index: SymbolIndex): CostsState;
	/** The accounts a task can be charged to, by side; those outside the two of `balance` are not in it. */
	accountChoices(state: CostsState, side: 'cost' | 'revenue'): readonly AccountRow[];
	/** The top-level tasks `setUpCosts` leaves alone, in plan order. */
	leftOut(ws: WorkspaceSnapshot, index: SymbolIndex): readonly TaskId[];
	/** Null for a person the plan has not. */
	personRate(ws: WorkspaceSnapshot, index: SymbolIndex, person: ResourceId): PersonRate | null;
	/** Null for a task the plan has not. */
	taskCosts(ws: WorkspaceSnapshot, index: SymbolIndex, task: TaskId): TaskCosts | null;
	/**
	 * Gives `tasks` (the engine's `withoutAccount`) the first cost account: on the top-level task where
	 * nothing in it has one, else on the task itself. Null when costs are off or nothing can be done; a
	 * task whose text only the text can change is left out.
	 */
	giveAccounts(
		ws: WorkspaceSnapshot,
		index: SymbolIndex,
		tasks: readonly TaskId[],
	): IntentOf<'batch'> | null;
}

/** The intents of this module's handlers. */
export type CostIntent = Extract<
	EditIntent,
	{
		type:
			| 'setUpCosts'
			| 'turnOffCosts'
			| 'setDefaultRate'
			| 'setFixedCost'
			| 'setPayment'
			| 'setTaskAccount'
			| 'addAccount';
	}
>;
