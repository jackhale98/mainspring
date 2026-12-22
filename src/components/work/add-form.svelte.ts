// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What is typed in an open "Add to plan" form (AddToPlan.svelte). The view keeps one for each issue, so
 * that it is still there when the issue's row is made again: moved to another group, or a list that was
 * loaded again. A form belongs to one plan.
 */
import { SvelteMap } from 'svelte/reactivity';
import { nameFits, personFor, places, SIZE_UNITS, type SizeUnit } from '../../lib/issues/to-task';
import type { Issue } from '../../lib/issues/types';
import { browserStorage } from '../../lib/state/storage';
import type { SymbolIndex } from '../../lib/tjp/index';
import { readAddPlace } from '../../lib/work/prefs';

export class AddForm {
	name = $state('');
	size = $state('1');
	unit = $state<SizeUnit>('d');
	/** The group and the person chosen; a plan that has them no more reads them as none. */
	parent = $state('');
	person = $state('');
	/** The day typed; until then today. */
	from = $state<string | null>(null);
	/** The login to remember as the person's. */
	remember = $state<string | null>(null);
	/** Add was pressed: what is missing is said from then on. */
	tried = $state(false);
	/** The text version that has the new task: its link shows once that is read. */
	added = $state<number | null>(null);
	/** The title cannot be a name in the plan's text, so a name is asked for. */
	readonly askName: boolean;
	/** The focus went into the form when it opened, and does not go there again. */
	focused = false;

	constructor(index: SymbolIndex, issue: Issue, plan: string) {
		const last = readAddPlace(browserStorage(), plan);
		this.name = issue.title;
		this.askName = !nameFits(issue.title);
		this.unit = SIZE_UNITS.find((u) => u === last.unit) ?? 'd';
		this.parent = places(index).some((g) => g.id === last.place) ? (last.place ?? '') : '';
		this.person = personFor(index, issue) ?? '';
	}
}

/** The open forms, by plan and issue number. */
export class AddForms {
	readonly #open = new SvelteMap<string, AddForm>();

	get(plan: string, issue: Issue): AddForm | undefined {
		return this.#open.get(`${issue.ref.number} ${plan}`);
	}
	open(index: SymbolIndex, plan: string, issue: Issue): void {
		this.#open.set(`${issue.ref.number} ${plan}`, new AddForm(index, issue, plan));
	}
	close(plan: string, issue: Issue): void {
		this.#open.delete(`${issue.ref.number} ${plan}`);
	}
}
