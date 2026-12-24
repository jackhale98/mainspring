// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The way out of an error of a frozen plan, as the notice goes through it (ADR-0029 #11; freeze-types.ts).
 * `findWayOut` can take five schedules, so it runs only when the person asks, and what it found holds for
 * the text it was asked about: after a change it is asked again.
 */
import type { EngineMessage, ScheduleResult } from '../../engine/protocol';
import { freezeStrings } from '../strings-freeze';
import { findWayOut } from '../tjp/edit/freeze-plan';
import type { FrozenFiles, WayOut } from '../tjp/edit/freeze-types';
import type { EditIntent } from '../tjp/edit/types';
import type { SymbolIndex } from '../tjp/index';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import type { Written } from './freeze-flow.svelte';

export interface Stopped {
	readonly ws: WorkspaceSnapshot;
	readonly index: SymbolIndex;
	/** The first error. */
	readonly message: EngineMessage;
}

export interface WayHost {
	/** The plan as it stands, stopped; null while it is not. */
	stopped(): Stopped | null;
	schedule(files: FrozenFiles, entry: string, signal: AbortSignal): Promise<ScheduleResult | null>;
	/** Whether the open plan's text is another than this one: changed since, or another plan's. */
	changedSince(was: WorkspaceSnapshot): boolean;
	dispatch(intent: EditIntent, label: string): Promise<Written>;
}

export type WayState =
	| { readonly kind: 'idle' }
	| { readonly kind: 'looking' }
	/** `way` null: the plan stops without its freeze too. */
	| {
			readonly kind: 'found';
			readonly way: WayOut | null;
			readonly names: readonly string[];
			/** The text it was found for. */
			readonly ws: WorkspaceSnapshot;
	  }
	| { readonly kind: 'failed' };

export class WayOutFlow {
	state = $state.raw<WayState>({ kind: 'idle' });
	#run = 0;
	#abort: AbortController | null = null;
	readonly #host: WayHost;

	constructor(host: WayHost) {
		this.#host = host;
	}

	async find(): Promise<void> {
		const at = this.#host.stopped();
		if (!at) return;
		this.cancel();
		const run = ++this.#run;
		const { signal } = (this.#abort = new AbortController());
		this.state = { kind: 'looking' };
		try {
			const way = await findWayOut(at.ws, at.index, at.message, async (files) => {
				const r = await this.#host.schedule(files, at.ws.entry, signal);
				// No answer is not "it does not help": stop looking.
				if (!r || run !== this.#run) throw new Error('stopped');
				return r;
			});
			if (run !== this.#run) return;
			const names = way?.tasks.map((t) => at.index.tasks.get(t)?.name ?? t) ?? [];
			this.state = { kind: 'found', way, names, ws: at.ws };
		} catch {
			if (run === this.#run) this.state = { kind: 'failed' };
		}
	}

	/** Does what was found. After a change to the text it is looked for again instead. */
	async apply(): Promise<void> {
		const found = this.state;
		if (found.kind !== 'found' || !found.way) return;
		if (this.#host.changedSince(found.ws)) return this.find();
		const label = found.way.all ? freezeStrings.edit.unfreeze : freezeStrings.edit.clear;
		const o = await this.#host.dispatch(found.way.intent, label);
		if (o.status === 'applied') this.state = { kind: 'idle' };
	}

	/** Lets go of a search, and of what was found. */
	cancel(): void {
		this.#run++;
		this.#abort?.abort();
		this.#abort = null;
		this.state = { kind: 'idle' };
	}
}
