// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the Costs view is showing (ADR-0030), kept while the app runs: the view's component goes and comes
 * with its tab. Loaded with the screens of costs.
 */
import type { PhoneTab } from './app.svelte';

export type CostsBy = 'tasks' | 'accounts' | 'people' | 'months';
export const COSTS_BY: readonly CostsBy[] = ['tasks', 'accounts', 'people', 'months'];

class CostsViewState {
	by = $state<CostsBy>('tasks');
	/** The baseline the budget is from; 'none'; or null to follow "Compare with". */
	budget = $state<string | null>(null);
	/** The accounts closed in the Accounts and Months tables. */
	closed = $state.raw<ReadonlySet<string>>(new Set());
	/** The phone's tab the view was opened from: where its Back goes. */
	from: PhoneTab = 'gantt';
	/** Asked for with a button that has gone since: the view takes the focus once it is there. */
	focus = $state(false);
	#plan: string | null = null;

	/** What was chosen for one plan's accounts and baselines is not another's. */
	forPlan(key: string): void {
		if (this.#plan === key) return;
		if (this.#plan !== null) {
			this.budget = null;
			this.closed = new Set();
		}
		this.#plan = key;
	}

	toggle(account: string): void {
		const next = new Set(this.closed);
		if (!next.delete(account)) next.add(account);
		this.closed = next;
	}

	/** The baseline to compare with: `choice` while the plan has it, else what "Compare with" holds. */
	budgetOn<T extends { readonly id: string }>(
		priced: readonly T[],
		compared: { readonly kind: string; readonly id: string } | null,
	): T | null {
		if (this.budget === 'none') return null;
		const chosen = priced.find((b) => b.id === this.budget);
		if (chosen) return chosen;
		return (compared?.kind === 'baseline' && priced.find((b) => b.id === compared.id)) || null;
	}
}

export const costsView = new CostsViewState();
