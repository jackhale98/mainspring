// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * One import from Microsoft Project (ADR-0027): read the file in its worker, then schedule the plan it
 * became beside the open one, which is not touched, and compare its dates with the file's. Nothing is
 * kept until "Open plan".
 */
import type { ScheduleResult } from '../../engine/protocol';
import { importProject, type ImportSource } from '../../lib/import/msproject/client';
import { dateChanges, type DateChange } from '../../lib/import/msproject/compare';
import type { Imported, ImportFailure, ImportNote } from '../../lib/import/msproject/types';
import type { NoteKind } from '../../lib/import/msproject/types';
import type { OpenFilesOptions } from '../../lib/state/plan-files';
import { planLimitProblem } from '../../lib/storage/types';
import { CHANGED, LEFT_OUT } from '../../lib/strings-import';

/** The dates beside Project's: not known yet, no schedule for the plan, or no engine to ask. */
export type Dates = 'checking' | 'unscheduled' | 'unknown' | readonly DateChange[];

export type ImportPhase =
	| { readonly kind: 'reading' }
	| { readonly kind: 'failed'; readonly reason: ImportFailure }
	| { readonly kind: 'ready'; readonly plan: Imported };

export interface ImportHost {
	scheduleOther(
		files: Readonly<Record<string, string>>,
		entry: string,
		signal?: AbortSignal,
	): Promise<ScheduleResult | null>;
	openFiles(files: readonly File[], o: OpenFilesOptions): Promise<boolean>;
}

/** The notes of one part, in the report's order. */
export function notesOf(plan: Imported, kinds: readonly NoteKind[]): readonly ImportNote[] {
	const by = new Map(plan.notes.map((n) => [n.kind, n]));
	return kinds.flatMap((k) => by.get(k) ?? []);
}

export class ImportState {
	phase = $state.raw<ImportPhase>({ kind: 'reading' });
	dates = $state.raw<Dates>('checking');
	opening = $state(false);
	readonly left = $derived(this.phase.kind === 'ready' ? notesOf(this.phase.plan, LEFT_OUT) : []);
	readonly changed = $derived(this.phase.kind === 'ready' ? notesOf(this.phase.plan, CHANGED) : []);
	readonly #host: ImportHost;
	#run: AbortController | null = null;
	#opens: AbortController | null = null;

	constructor(host: ImportHost) {
		this.#host = host;
	}

	/** Starts again with `file`; what an earlier one still does is dropped. */
	async read(file: ImportSource, zone: string | null, read = importProject): Promise<void> {
		this.stop();
		const run = (this.#run = new AbortController());
		this.phase = { kind: 'reading' };
		this.dates = 'checking';
		const r = await read(file, zone, run.signal);
		if (!r || run.signal.aborted) return;
		if (!r.ok) {
			this.phase = { kind: 'failed', reason: r.reason };
			return;
		}
		const { plan } = r;
		// Said now, not after the report was read: the app opens no plan past its limits.
		if (planLimitProblem([...plan.files.values()].map((text) => new Blob([text]).size))) {
			this.phase = { kind: 'failed', reason: 'plan-too-large' };
			return;
		}
		this.phase = { kind: 'ready', plan };
		await this.#compare(plan, run.signal);
	}

	async #compare(plan: Imported, signal: AbortSignal): Promise<void> {
		const files = Object.fromEntries(plan.files);
		const result = await this.#host.scheduleOther(files, plan.entry, signal);
		if (signal.aborted) return;
		this.dates = !result
			? 'unknown'
			: result.ok && result.project
				? dateChanges(result, plan.dates)
				: 'unscheduled';
	}

	/**
	 * Opens the plan as a copy in this browser; false when the person kept the one that is open, or
	 * left (`stop`) before it opened.
	 */
	async open(): Promise<boolean> {
		if (this.phase.kind !== 'ready' || this.opening) return false;
		const { plan } = this.phase;
		const opens = (this.#opens = new AbortController());
		this.opening = true;
		// The plan's own run comes first from here on.
		this.#run?.abort();
		const files = [...plan.files].map(([path, text]) => new File([text], path));
		const { signal } = opens;
		const opened = await this.#host.openFiles(files, { name: plan.name, signal });
		if (signal.aborted) return false;
		this.opening = false;
		if (!opened && this.dates === 'checking')
			void this.#compare(plan, (this.#run = new AbortController()).signal);
		return opened;
	}

	/** Drops what still runs: the reading, the comparison, and a plan that has not opened yet. */
	stop(): void {
		this.#run?.abort();
		this.#opens?.abort();
		this.#run = this.#opens = null;
		this.opening = false;
	}
}
