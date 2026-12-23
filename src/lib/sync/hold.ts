// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a cloud plan does not send by itself because of errors (ADR-0028 #6; traits.ts): a text with
 * engine errors that the base, which is the text at the service, does not have. So half-typed text
 * does not break a colleague's plan, and a plan that has errors there already still saves itself.
 *
 * Errors are counted by their id, as "needs review" counts them (check.ts). The base is scheduled only
 * when the text has errors, once for each base; after a save its check is known already.
 */
import type { ScheduleResult } from '../../engine/protocol';
import type { TjpDiagnostic } from '../tjp/diagnostics-types';
import type { RunRecord, ScheduleCheck } from '../workspace/run-types';
import { countsOf, isErrorKey, messagesOf, type Counts } from './check';
import type { SyncCore } from './core';
import type { Texts } from './queue';

export class ErrorHold {
	readonly #c: SyncCore;
	/** The base text that `#has` is of. */
	#of: Texts | null = null;
	#has: { readonly ok: boolean; readonly counts: Counts } = { ok: true, counts: new Map() };

	constructor(core: SyncCore) {
		this.#c = core;
	}

	/** The errors that hold `check`'s text back; null when none does. It may be empty: no result at all. */
	async of(check: ScheduleCheck): Promise<readonly TjpDiagnostic[] | null> {
		const c = this.#c;
		if (check.ok) return null;
		if (!check.record) return check.errors;
		const { files } = c.base;
		if (this.#of !== files) {
			const r = await c.d.runner.scheduleOther(
				Object.fromEntries(files),
				check.snapshot.entry,
				c.abort.signal,
			);
			c.live();
			// The base could not be scheduled: every error counts as new, the safe side.
			if (!r) return check.errors;
			this.#know(files, r);
		}
		return this.#over(check.record);
	}

	/** As `of`, from a result and what is known already; undefined when the base was not scheduled. */
	peek(r: RunRecord): readonly TjpDiagnostic[] | null | undefined {
		const errors = r.diagnostics.some((d) => d.source === 'engine' && d.severity === 'error');
		if (r.result.ok && !errors) return null;
		return this.#of === this.#c.base.files ? this.#over(r) : undefined;
	}

	/** The base is `check`'s text now: it was saved. */
	saved(check: ScheduleCheck): void {
		if (check.record) this.#know(this.#c.base.files, check.record.result);
	}

	#know(files: Texts, r: ScheduleResult): void {
		this.#of = files;
		this.#has = { ok: r.ok, counts: countsOf(r) };
	}

	#over(r: RunRecord): readonly TjpDiagnostic[] | null {
		const keys = [...countsOf(r.result)]
			.filter(([k, n]) => isErrorKey(k) && n > (this.#has.counts.get(k) ?? 0))
			.map(([k]) => k);
		if (keys.length > 0) return messagesOf(r.diagnostics, keys);
		// No new error, yet only the base schedules.
		return this.#has.ok && !r.result.ok ? messagesOf(r.diagnostics, []) : null;
	}
}
