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
import { CHANGED, LEFT_OUT } from '../../lib/strings-import';
import type { NoteKind } from '../../lib/import/msproject/types';

/** The dates beside Project's: not known yet, or the engine has no schedule for the plan. */
export type Dates = 'checking' | 'unscheduled' | readonly DateChange[];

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
	openFiles(files: readonly File[], o: { readonly name?: string }): Promise<boolean>;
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
		this.phase = { kind: 'ready', plan };
		const files = Object.fromEntries(plan.files);
		const result = await this.#host.scheduleOther(files, plan.entry, run.signal);
		if (run.signal.aborted) return;
		this.dates = result?.ok && result.project ? dateChanges(result, plan.dates) : 'unscheduled';
	}

	/** Opens the plan as a copy in this browser; false when the person kept the one that is open. */
	async open(): Promise<boolean> {
		if (this.phase.kind !== 'ready' || this.opening) return false;
		const { plan } = this.phase;
		this.opening = true;
		// The plan's own run comes first from here on.
		this.#run?.abort();
		const files = [...plan.files].map(([path, text]) => new File([text], path));
		const opened = await this.#host.openFiles(files, { name: plan.name });
		this.opening = false;
		return opened;
	}

	stop(): void {
		this.#run?.abort();
		this.#run = null;
	}
}
