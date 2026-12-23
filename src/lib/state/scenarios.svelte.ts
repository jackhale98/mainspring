// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Which scenario of the plan is on screen (phase-5.md 5.5), remembered per plan in this browser. The
 * runner puts the choice into every result it shows (`ScheduleRunner.show`), so the views need not ask
 * here; the switcher, the list of what moved and the edits do. A choice that is not in the plan (it was
 * undone, or another branch has it not) shows the plan's own scenario and is kept.
 */
import type { ScheduleRunner } from '../workspace/schedule-runner';
import type { Target } from '../gantt/intents-scenario';
import { shownScenario } from '../schedule/finish';
import { scenarioEditStrings as S } from '../strings';
import { activeScenarios, baselineOf, derivedScenario } from '../schedule/scenarios';
import type { AppState } from './app.svelte';
import { browserStorage, readPref, writePref, type PrefStorage } from './storage';

type Host = Pick<AppState, 'run' | 'index' | 'edits' | 'planKey' | 'fresh' | 'inspector'>;
const key = (plan: string): string => `mainspring.scenario.${plan}`;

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
	}

	readonly #result = $derived.by(() => this.#app.run?.lastGood?.result ?? null);
	/** Every scenario with a schedule; one alone is not worth a word. */
	readonly list = $derived.by(() => activeScenarios(this.#result));
	readonly shown = $derived.by(() => (this.#result ? shownScenario(this.#result) : null));
	readonly baseline = $derived.by(() => baselineOf(this.#result, this.shown));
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
	get #top(): string {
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

	/** What moved, or how to start: the plan's settings, at their row. */
	show(): void {
		if (this.baseline !== null) this.open = true;
		else {
			this.#app.inspector.settingsRow = 'set-baseline';
			this.#app.inspector.projectOpen = true;
		}
	}

	/** Keeps the plan as it is as the baseline: what changes from now on goes into a scenario below it. */
	async setBaseline(name: string, baseline: string): Promise<boolean> {
		try {
			// Registers the edit (tjp/edit/scenarios.ts); a chunk, as few plans ask for it.
			await import('../tjp/edit/scenarios');
		} catch {
			return false;
		}
		const taken = new Set(this.#app.index?.scenarios.map((s) => s.id));
		let id = 'actual';
		for (let n = 2; taken.has(id); n++) id = `actual${n}`;
		const o = await this.#app.edits?.dispatch(
			{ type: 'addScenario', id, name, parent: this.#top, top: baseline },
			{ label: { text: S.set, approx: false } },
		);
		if (o?.status !== 'applied') return false;
		this.choose(id);
		return true;
	}
}
