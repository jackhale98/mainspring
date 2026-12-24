// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a cloud plan does not send by itself because of errors (ADR-0028 #6; traits.ts): a text with
 * engine errors that the base, which is the text at the service, does not have. So half-typed text
 * does not break a colleague's plan, and a plan that has errors there already still saves itself.
 *
 * Errors are counted by their id, as "needs review" counts them (check.ts). The base is scheduled only
 * when the text has errors, once for each base; after a save its check is known already.
 *
 * **A merge that is not at the service yet is another matter:** it must schedule, whatever errors the
 * base has. TaskJuggler stops at the first error of a file, so the count of the base's cannot say
 * whether an error of ours came with it.
 */
import type { ScheduleResult } from '../../engine/protocol';
import type { TjpDiagnostic } from '../tjp/diagnostics-types';
import type { RunRecord, ScheduleCheck } from '../workspace/run-types';
import { countsOf, isErrorKey, messagesOf, type Counts } from './check';
import type { SyncCore } from './core';
import type { Texts } from './queue';

export interface Held {
	/** The errors; empty when there was no result, or it does not say why. */
	readonly errors: readonly TjpDiagnostic[];
	/** The engine failed, on this text or on the base: another result may let it go. */
	readonly engine: boolean;
}

const held = (errors: readonly TjpDiagnostic[], engine = false): Held => ({ errors, engine });

export class ErrorHold {
	readonly #c: SyncCore;
	/** The base text that `#has` is of. */
	#of: Texts | null = null;
	#has: { readonly ok: boolean; readonly counts: Counts } = { ok: true, counts: new Map() };

	constructor(core: SyncCore) {
		this.#c = core;
	}

	/** What holds `check`'s text back; null when nothing does. */
	async of(check: ScheduleCheck): Promise<Held | null> {
		const c = this.#c;
		if (check.ok) return null;
		if (!check.record) return held(check.errors, true);
		if (c.merging()) return held(check.errors);
		const { files } = c.base;
		if (this.#of !== files) {
			const r = await c.d.runner.scheduleOther(
				Object.fromEntries(files),
				check.snapshot.entry,
				c.abort.signal,
			);
			c.live();
			// The base could not be scheduled: every error counts as new, the safe side.
			if (!r) return held(check.errors, true);
			this.#know(files, r);
		}
		const over = this.#over(check.record);
		return over && held(over);
	}

	/** As `of`, from a result and what is known already; undefined when the base was not scheduled. */
	peek(r: RunRecord): readonly TjpDiagnostic[] | null | undefined {
		const errors = r.diagnostics.filter((d) => d.source === 'engine' && d.severity === 'error');
		if (r.result.ok && errors.length === 0) return null;
		if (this.#c.merging()) return errors;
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
