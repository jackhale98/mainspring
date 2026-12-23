// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Which scenario of the plan is on screen (phase-5.md 5.5), remembered per plan in this browser. The
 * runner puts the choice into every result it shows (`ScheduleRunner.show`), so the views need not ask
 * here; the switcher, the list of what moved and the edits do. A choice that is not in the plan (it was
 * undone, or another branch has it not) shows the plan's own scenario and is kept.
 *
 * Also what it is compared with, and the plan's baselines (ADR-0026).
 */
import type { Text } from '@codemirror/state';
import type { Baseline } from '../baselines/file';
import { baselinesPath } from '../baselines/path';
import type { Workspace } from '../workspace/workspace';
import type { ScheduleRunner } from '../workspace/schedule-runner';
import type { Target } from '../gantt/intents-scenario';
import { shownScenario } from '../schedule/finish';
import {
	activeScenarios,
	baselineOf,
	baselineReference,
	derivedScenario,
	scenarioReference,
	type Reference,
} from '../schedule/scenarios';
import type { AppState } from './app.svelte';
import { browserStorage, readPref, writePref, type PrefStorage } from './storage';

type Host = Pick<
	AppState,
	'run' | 'index' | 'edits' | 'planKey' | 'fresh' | 'inspector' | 'workspace'
>;
const key = (plan: string): string => `mainspring.scenario.${plan}`;
const compareKey = (plan: string): string => `mainspring.compare.${plan}`;

export class ScenarioState {
	readonly #app: Host;
	readonly #storage: PrefStorage | null;
	#runner: Pick<ScheduleRunner, 'show'> | null = null;
	/** What was asked for, kept while the plan has it not. */
	#choice = $state<string | null>(null);
	/** The list of what moved is open. */
	open = $state(false);

	constructor(app: Host, storage: PrefStorage | null = browserStorage()) {
		this.#app = app;
		this.#storage = storage;
	}

	/** A plan opened: its runner shows what was chosen for it. */
	use(plan: string, runner: Pick<ScheduleRunner, 'show'>): void {
		this.#runner = runner;
		this.open = false;
		this.#choice = (!this.#app.fresh && readPref(this.#storage, key(plan))) || null;
		runner.show(this.#choice);
		this.#compared = (!this.#app.fresh && readPref(this.#storage, compareKey(plan))) || null;
		this.#text = null;
		this.baselines = [];
	}

	readonly #result = $derived.by(() => this.#app.run?.lastGood?.result ?? null);
	/** Every scenario with a schedule; one alone is not worth a word. */
	readonly list = $derived.by(() => activeScenarios(this.#result));
	readonly shown = $derived.by(() => (this.#result ? shownScenario(this.#result) : null));
	/** The plan's baselines, in the order they were set. */
	baselines = $state.raw<readonly Baseline[]>([]);
	/** The text they were read from. */
	#text: Text | null = null;
	/** What was chosen to compare with: 'none', 'baseline:b1' or 'scenario:plan'. */
	#compared = $state<string | null>(null);
	/**
	 * What the schedule on screen is compared with (ADR-0026 #7): what was chosen, while the plan has it and
	 * it is not the one on screen itself; else the scenario above it; else the newest baseline.
	 */
	readonly reference = $derived.by((): Reference | null => {
		const r = this.#result;
		if (!r?.project || this.#compared === 'none') return null;
		const [kind, id] = this.#compared?.split(':') ?? [];
		const chosen = kind === 'baseline' ? this.baselines.find((b) => b.id === id) : undefined;
		if (chosen) return baselineReference(r, chosen);
		const other =
			kind === 'scenario' && id !== this.shown && this.list.some((s) => s.id === id)
				? (id ?? null)
				: baselineOf(r, this.shown);
		if (other !== null) return scenarioReference(r, other);
		// The last in the file, but for a merge.
		const last = this.baselines.reduce<Baseline | null>((x, b) => (x && x.at > b.at ? x : b), null);
		return last && baselineReference(r, last);
	});
	/** The scenario edits are written for; null for the top one, whose values have no prefix. */
	readonly writes = $derived.by((): string | null => {
		const { index } = this.#app;
		return index ? (this.target()(index)?.id ?? null) : derivedScenario(this.#result);
	});

	/**
	 * Where an edit made now goes. The one on screen; but a chosen scenario that is in the text and in no
	 * schedule yet (it was just added, or the plan opened with an error) has the edit too, or it would go
	 * to the baseline without a word.
	 */
	target(): Target {
		const id = this.#choice;
		const on = derivedScenario(this.#result);
		const shown = on === null ? null : { id: on, name: this.nameOf(on) };
		if (id === null || this.#result?.project?.scenarios.some((s) => s.id === id))
			return () => shown;
		return (index) => {
			const at = index.scenarios.find((s) => s.id === id);
			if (!at) return shown;
			return at.parent === null ? null : { id, name: at.name ?? id };
		};
	}
	/** The plan's own scenario; TaskJuggler calls one that is not declared `plan`. */
	get top(): string {
		return this.#app.index?.scenarios[0]?.id ?? 'plan';
	}

	nameOf(id: string | null): string {
		return this.#result?.project?.scenarios.find((s) => s.id === id)?.name ?? id ?? '';
	}

	choose(id: string): void {
		this.#choice = id;
		this.#runner?.show(id);
		writePref(this.#storage, key(this.#app.planKey), id);
	}

	/** What is chosen to compare with; null for the choice by itself (`reference`). */
	compare(choice: string): void {
		this.#compared = choice;
		writePref(this.#storage, compareKey(this.#app.planKey), choice);
	}

	/** Baselines or scenarios, in the plan's settings. */
	manage(row: 'set-baseline' | 'set-scenarios' = 'set-baseline'): void {
		this.#app.inspector.settingsRow = row;
		this.#app.inspector.projectOpen = true;
	}

	/** The plan's text changed: its baselines are read again, when their file did. The reader is a chunk. */
	follow(ws: Workspace | null): void {
		const snap = ws?.snapshot() ?? null;
		const text = snap?.files.get(baselinesPath(snap.entry))?.text ?? null;
		if (text === this.#text) return;
		this.#text = text;
		if (text === null) this.baselines = [];
		else
			void import('../baselines/file').then(
				(m) => {
					if (this.#text === text) this.baselines = m.parseBaselines(text.sliceString(0));
				},
				() => (this.#text = null),
			);
	}
}
