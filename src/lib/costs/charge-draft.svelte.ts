// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * A task's fixed cost or payment while the plan catches up with what a person does (ADR-0030). The amount
 * and the time it is charged are two fields of one statement, and the index reads an edit a moment after it
 * is made: a second field changed in between has to go with what was just typed, not with what the plan said
 * before. As soon as the text has been read again only the plan counts, so that an amount taken back by an
 * Undo does not return.
 */
import type { TaskCharge } from '../tjp/edit/costs-types';

export type ChargeWhen = 'onstart' | 'onend' | 'perday';

export class ChargeDraft {
	#when = $state<ChargeWhen | null>(null);
	/** The amount sent last, null for none; undefined: nothing the plan does not know. */
	#amount: string | null | undefined = undefined;
	#pending = 0;

	/** When it is charged: chosen, else the plan's, else `fallback`. */
	when(plan: TaskCharge | null, fallback: ChargeWhen): ChargeWhen {
		if (this.#when) return this.#when;
		const at = plan?.when;
		return at === 'onstart' || at === 'onend' || at === 'perday' ? at : fallback;
	}

	/** The amount that goes with a new time; null: there is none, and nothing to write. */
	amount(plan: TaskCharge | null): string | null {
		return this.#amount === undefined ? (plan?.amount ?? null) : this.#amount;
	}

	/** A time chosen while there is no amount: it goes with the next one. */
	choose(at: ChargeWhen): void {
		this.#when = at;
	}

	/** Writes an amount; false when the plan did not take it, which leaves the plan's own. */
	async send(
		amount: string | null,
		at: ChargeWhen,
		write: () => Promise<boolean>,
	): Promise<boolean> {
		this.#amount = amount;
		this.#when = at;
		this.#pending++;
		let ok = false;
		try {
			ok = await write();
		} finally {
			this.#pending--;
		}
		if (!ok && this.#pending === 0) {
			this.#amount = undefined;
			this.#when = null;
		}
		return ok;
	}

	/** The text was read again and says `plan`. */
	settle(plan: TaskCharge | null): void {
		if (this.#pending > 0) return;
		this.#amount = undefined;
		if (plan) this.#when = null;
	}
}
