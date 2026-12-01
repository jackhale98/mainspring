// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The runner's verdicts for the sync controller (phase-4.md 6.5, 26; T7; run-types.ts
 * `ScheduleChecker` and `OtherScheduler`), apart from the runner itself (schedule-runner.ts) to
 * keep that file short.
 *
 * - **`Checks`**: the waiting `checked(version)` calls. The runner tells it, after every batch,
 *   what it holds (`settle`): the newest record with the snapshot it scheduled, the newest
 *   failure with its snapshot, and whether the engine gave up. A call is answered by the first of
 *   those that covers its version (the newer revision when a result and a failure both do), or
 *   null when it is aborted or the runner is disposed.
 * - **`Others`**: the queue of `scheduleOther` runs, sent one at a time on the runner's client
 *   only while the runner has nothing of its own open (run-types.ts `OtherScheduler`). A run
 *   that a workspace run replaced while it waited is sent again.
 */
import type { EngineClient, ScheduleOutcome } from '../../engine/client';
import type { EngineError, Revision, ScheduleResult, WorkspacePath } from '../../engine/protocol';
import type { RunRecord, ScheduleCheck } from './run-types';
import type { WorkspaceSnapshot } from './workspace';

/** What the runner holds now, for the waiting checks. */
export interface Held {
	readonly record: { readonly r: RunRecord; readonly snapshot: WorkspaceSnapshot } | null;
	readonly failure: {
		readonly revision: Revision;
		readonly snapshot: WorkspaceSnapshot;
		readonly error: EngineError;
	} | null;
	/** The engine gave up: every check is answered with this error and the snapshot now. */
	readonly gaveUp: { readonly snapshot: WorkspaceSnapshot; readonly error: EngineError } | null;
}

const GAVE_UP: EngineError = { kind: 'internal', message: 'The engine stopped.' };

/** The verdict of a record: ok when the result is ok and no engine error was reported. */
export function checkOf(r: RunRecord, snapshot: WorkspaceSnapshot): ScheduleCheck {
	const errors = r.diagnostics.filter((d) => d.source === 'engine' && d.severity === 'error');
	return {
		version: r.workspaceVersion,
		snapshot,
		ok: r.result.ok && errors.length === 0,
		errors,
		record: r,
		failure: null,
	};
}

function failedCheck(snapshot: WorkspaceSnapshot, error: EngineError): ScheduleCheck {
	return {
		version: snapshot.version,
		snapshot,
		ok: false,
		errors: [],
		record: null,
		failure: error,
	};
}

/** The answer `held` gives for `version`, or null while nothing covers it. */
export function answer(held: Held, version: number): ScheduleCheck | null {
	const rec = held.record && held.record.r.workspaceVersion >= version ? held.record : null;
	const fail = held.failure && held.failure.snapshot.version >= version ? held.failure : null;
	if (rec && (!fail || rec.r.revision > fail.revision)) return checkOf(rec.r, rec.snapshot);
	if (fail) return failedCheck(fail.snapshot, fail.error);
	if (held.gaveUp) return failedCheck(held.gaveUp.snapshot, held.gaveUp.error);
	return null;
}

export { GAVE_UP };

interface Waiter {
	readonly version: number;
	readonly resolve: (c: ScheduleCheck | null) => void;
	readonly off: () => void;
}

export class Checks {
	readonly #waiting = new Set<Waiter>();

	/** A call of `checked`: answered at once by `now`, else when `settle` covers it. */
	wait(
		version: number,
		now: ScheduleCheck | null,
		signal?: AbortSignal,
	): Promise<ScheduleCheck | null> {
		if (signal?.aborted) return Promise.resolve(null);
		if (now) return Promise.resolve(now);
		return new Promise((resolve) => {
			const abort = (): void => {
				this.#waiting.delete(w);
				resolve(null);
			};
			const w: Waiter = {
				version,
				resolve,
				off: () => signal?.removeEventListener('abort', abort),
			};
			signal?.addEventListener('abort', abort, { once: true });
			this.#waiting.add(w);
		});
	}

	settle(held: Held): void {
		for (const w of [...this.#waiting]) {
			const a = answer(held, w.version);
			if (!a) continue;
			this.#waiting.delete(w);
			w.off();
			w.resolve(a);
		}
	}

	/** The runner is disposed: every waiting call answers null. */
	dispose(): void {
		for (const w of this.#waiting) {
			w.off();
			w.resolve(null);
		}
		this.#waiting.clear();
	}
}

interface OtherJob {
	readonly files: Readonly<Record<WorkspacePath, string>>;
	readonly entry: WorkspacePath;
	readonly signal: AbortSignal | undefined;
	readonly resolve: (r: ScheduleResult | null) => void;
}

/** The `scheduleOther` queue (module comment). */
export class Others {
	readonly #client: EngineClient;
	readonly #next: () => Revision;
	readonly #free: () => boolean;
	readonly #jobs: OtherJob[] = [];
	#open: { revision: Revision; job: OtherJob } | null = null;
	#disposed = false;

	/** `free`: the runner has no run of its own open or waiting for its debounce. */
	constructor(client: EngineClient, next: () => Revision, free: () => boolean) {
		this.#client = client;
		this.#next = next;
		this.#free = free;
	}

	add(
		files: Readonly<Record<WorkspacePath, string>>,
		entry: WorkspacePath,
		signal: AbortSignal | undefined,
	): Promise<ScheduleResult | null> {
		if (this.#disposed || signal?.aborted) return Promise.resolve(null);
		return new Promise((resolve) => this.#jobs.push({ files, entry, signal, resolve }));
	}

	/** Sends the next run when the runner is free and none of these is open. */
	pump(): void {
		if (this.#disposed || this.#open || !this.#free()) return;
		let job = this.#jobs.shift();
		while (job?.signal?.aborted) {
			job.resolve(null);
			job = this.#jobs.shift();
		}
		if (!job) return;
		const revision = this.#next();
		const open = { revision, job };
		this.#open = open;
		const settle = (o: ScheduleOutcome | null): void => {
			if (this.#open !== open) return;
			this.#open = null;
			if (o?.status === 'superseded' && !this.#disposed) this.#jobs.unshift(job);
			else job.resolve(o?.status === 'done' && !job.signal?.aborted ? o.result : null);
			this.pump();
		};
		this.#client
			.schedule({ files: job.files, entry: job.entry, revision })
			.then(settle, () => settle(null));
	}

	/** Whether a run of this queue is in flight or waiting in the client. */
	get open(): boolean {
		return this.#open !== null;
	}

	dispose(): void {
		this.#disposed = true;
		if (this.#open) {
			this.#client.cancel(this.#open.revision);
			this.#open.job.resolve(null);
			this.#open = null;
		}
		for (const j of this.#jobs.splice(0)) j.resolve(null);
	}
}
