// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The schedule runner's timers (run-types.ts `Timers`): the defaults that `ScheduleRunnerOptions.timers`
 * completes, and the `performance` measure each of the runner's own tasks records. Apart from the
 * types so that run-types.ts stays a file of types and contracts; run-types.ts re-exports all of it.
 */
import type { Timers } from './run-types';

/**
 * Each task of the runner's own (an idle task of derive steps, or the post of an intent, format or
 * history change) is recorded as a `performance` measure with this name; its detail lists the
 * steps (`post`, `shown`, `view`, `scan`, `work`). For the gate's timings (phase-2.md 6.9, 8.4).
 */
export const RUNNER_MEASURE = 'mainspring:runner-task';

/** Records one runner task as `RUNNER_MEASURE`; a runtime without User Timing Level 3 skips it. */
export function measureTask(start: number, end: number, steps: readonly string[]): void {
	try {
		globalThis.performance.measure(RUNNER_MEASURE, { start, end, detail: { steps } });
	} catch {
		// Timings only: nothing depends on the measure.
	}
}

/** `o` completed with the defaults (see ScheduleRunnerOptions.timers). */
export function defaultTimers(o: Partial<Timers>): Timers {
	const setTimeout = o.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
	const clearTimeout =
		o.clearTimeout ??
		((h) => globalThis.clearTimeout(h as ReturnType<typeof globalThis.setTimeout>));
	const idle = typeof globalThis.requestIdleCallback === 'function';
	return {
		setTimeout,
		clearTimeout,
		requestIdle:
			o.requestIdle ??
			(idle
				? (fn, timeout) => globalThis.requestIdleCallback(() => fn(), { timeout })
				: (fn) => afterFrame(fn, setTimeout)),
		cancelIdle:
			o.cancelIdle ??
			(idle
				? (h) => globalThis.cancelIdleCallback(h as number)
				: (h) => cancelAfterFrame(h as FrameYield, clearTimeout)),
		now: o.now ?? (() => globalThis.performance.now()),
	};
}

/** The handle of `afterFrame`: the frame request, then the timeout. */
interface FrameYield {
	frame: number | null;
	timer: unknown;
	cancelled: boolean;
}

/** `fn` in a task after the next animation frame, or in the next task without frames. */
function afterFrame(fn: () => void, setTimeout: Timers['setTimeout']): FrameYield {
	const h: FrameYield = { frame: null, timer: null, cancelled: false };
	if (typeof globalThis.requestAnimationFrame === 'function') {
		h.frame = globalThis.requestAnimationFrame(() => {
			h.frame = null;
			if (!h.cancelled) h.timer = setTimeout(fn, 0);
		});
	} else {
		h.timer = setTimeout(fn, 0);
	}
	return h;
}

function cancelAfterFrame(h: FrameYield, clearTimeout: Timers['clearTimeout']): void {
	h.cancelled = true;
	if (h.frame !== null) globalThis.cancelAnimationFrame(h.frame);
	if (h.timer !== null) clearTimeout(h.timer);
}
