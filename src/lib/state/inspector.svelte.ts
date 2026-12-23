// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The inspector's UI state (phase-2.md 9.1 to 9.3): what is open and where, kept apart from the
 * plan. Nothing here is stored (ADR-0008 #3 persists only mode, zoom, collapse and dividers) and
 * nothing changes the plan: the inspector edits through `app.edits`.
 *
 * - `view` is what the Gantt shows (its model, the result and the driving analysis as one pair),
 *   published by Gantt.svelte so that the inspector reads exactly what is drawn.
 * - `sheet` is whether the details are open: on a desktop a side panel that shows while something is
 *   selected (ADR-0025 #3), on a tablet or a phone a bottom sheet, with `detent` its height (half, or
 *   dragged to full). `show()` is a tap on a task;
 *   `focus()` is Enter on a row, which also moves the keyboard focus in (`focusNonce`).
 * - `link` is the selected link (its two tasks). It is the link half of the app's `Selection`
 *   (selection.svelte.ts): a selected task and a selected link exclude each other, so selecting a
 *   task clears it.
 * - `pick` is a request to open a task's dependency picker (polish item 11, depends-picker.ts has
 *   the contract): `AppState.openDependencyPicker` sets it, the open details' "Waits for" or
 *   "Followed by" section takes it (and clears it) when it is the task's own.
 * - `why` is the same for a task's "Why here?" (T18): the Schedule block scrolls to it and focuses it.
 * - `projectOpen` is Settings beside the view (a tablet: its sheet; `settingsPanel`), and a phone's
 *   project sheet; `source` is the show-source sheet.
 * - `sheetHeight` is the open sheet's height in px, which the chart keeps clear of (WCAG 2.4.11).
 */
import type { Snippet } from 'svelte';
import type { ScheduleResult } from '../../engine/protocol';
import type { GanttModel } from '../gantt/model';
import type { DrivingAnalysis } from '../schedule/critical';
import type { PropertyKind, TaskId } from '../tjp/index';
import type { Detent } from '../inspector/detent';
import type { Section } from '../inspector/sections';
import type { PickRole } from '../inspector/depends-picker';
import { SelectionState, type LinkSelection } from './selection.svelte';

export type { LinkSelection };

export interface GanttView {
	readonly model: GanttModel;
	/** The result the model draws, and its analysis. */
	readonly result: ScheduleResult | null;
	readonly analysis: DrivingAnalysis | null;
	/** Whether the result describes the text now (links.ts `current`). */
	readonly current: boolean;
}

/** The details of a workload cell (or a period of the lanes), drawn by the view that has it. */
export interface CellPane {
	readonly body: Snippet;
	/** `refocus`: the focus was in the panel around the details, and goes back to the cell. */
	close(refocus: boolean): void;
}

export class InspectorState {
	view = $state.raw<GanttView | null>(null);
	sheet = $state(false);
	/** A desktop: every view's details are in the one side panel. */
	panel = $state(false);
	/** What the side panel shows of the workload: a cell is not a task or a person (CellPane). */
	cell = $state.raw<CellPane | null>(null);
	/** Counts the presses that open a cell: its details take the panel from Health and Settings. */
	cellPressed = $state(0);
	detent = $state<Detent>('half');
	projectOpen = $state(false);
	/** A desktop or a tablet: `projectOpen` is Settings, for the plan and for this browser (ADR-0025 #5). */
	settingsPanel = $state(false);
	/** A row Settings is asked to show opened; it takes the request. */
	settingsRow = $state<Section | null>(null);
	/** The task whose source the show-source sheet shows. */
	source = $state<TaskId | null>(null);
	/** The task or person whose "Move to file…" dialog is open. */
	moving = $state.raw<{ readonly kind: PropertyKind; readonly id: string } | null>(null);
	focusNonce = $state(0);
	#before: Detent | null = null;
	/** Asks the size field to take the focus ("Set effort"). */
	sizeFocus = $state(0);
	sheetHeight = $state(0);
	/** The details sit beside the people table (the Resources view, the Team segment): they say "person". */
	peopleView = $state(false);
	/** The details were asked for (Enter), not just a click: a desktop in Split opens its sheet. */
	explicit = $state(false);
	/** The next focus move into the details also selects the text of the field it lands on. */
	selectOnFocus = $state(false);

	/** A request for a task's dependency picker; `serial` is the selection it was made for. */
	pick = $state.raw<{ task: TaskId; role: PickRole; serial: number } | null>(null);
	/**
	 * A request to show a task's "Why here?" (a health finding's fix): the details' Schedule block
	 * takes it, scrolls to the section and moves the focus there. `serial` is the selection it was
	 * made for, so a request the selection has left is ignored.
	 */
	why = $state.raw<{ task: TaskId; serial: number } | null>(null);

	/** The app's selection, whose link half `link` is (a plan of its own when used alone). */
	readonly selection: SelectionState;

	constructor(selection: SelectionState = new SelectionState()) {
		this.selection = selection;
	}

	get link(): LinkSelection | null {
		return this.selection.link;
	}

	/**
	 * Sheet layouts (set by App.svelte): a first tap on a task only selects it, so that its handles
	 * can be used (link dot, resize edge, progress knob) with the chart in full view, and a tap on
	 * the task that is already selected opens the details.
	 */
	secondTapOpens = $state(false);

	/** The details open; Settings gives them the panel. */
	#details(): void {
		this.sheet = true;
		if (this.settingsPanel) this.projectOpen = false;
	}

	/** A tap or click on a task: the sheet layouts open their sheet. */
	show(): void {
		this.#details();
	}

	/**
	 * A tap or click that selected a task (`alreadySelected`: it was the selection before).
	 * Returns whether the details are open now. With `secondTapOpens`, a first tap on a task while
	 * the sheet is closed only selects; an open sheet follows the selection as before.
	 */
	tap(alreadySelected: boolean): boolean {
		if (!this.secondTapOpens || alreadySelected || this.sheet) this.show();
		return this.sheet;
	}

	/** Enter on a row: open the details and move the keyboard focus into them. */
	focus(): void {
		this.#details();
		this.explicit = true;
		this.focusNonce++;
	}

	/**
	 * Opens the details and asks them for `task`'s dependency picker (`pick`), without moving the
	 * focus into them: the picker takes it when it opens. `serial` is `selection.serial` of the
	 * selected `task`, so a request that the selection has left is ignored.
	 */
	askPick(task: TaskId, role: PickRole, serial: number): void {
		this.#details();
		this.explicit = true;
		this.pick = { task, role, serial };
	}

	/** Opens the details and asks them to show `task`'s "Why here?" (see `why`). */
	askWhy(task: TaskId, serial: number): void {
		this.#details();
		this.explicit = true;
		this.why = { task, serial };
	}

	/**
	 * Add task (+): open the details and focus the name with its text selected, ready to type
	 * (phase-3.md 9.8). The name is the first field of a task's details.
	 */
	focusName(): void {
		this.selectOnFocus = true;
		this.focus();
	}

	/**
	 * Minimises the open sheet to a peek (the grabber and the header) while a link is made or a row
	 * is lifted, and `unpeek` puts back the height it had, unless the person changed it meanwhile.
	 */
	peek(): void {
		if (!this.sheet || this.detent === 'peek') return;
		this.#before = this.detent;
		this.detent = 'peek';
	}

	unpeek(): void {
		const before = this.#before;
		this.#before = null;
		if (before !== null && this.detent === 'peek') this.detent = before;
	}

	hide(): void {
		this.sheet = false;
		this.explicit = false;
		this.#before = null;
		this.detent = 'half';
		this.sheetHeight = 0;
	}

	showLink(pred: TaskId, succ: TaskId): void {
		this.selection.selectLink(pred, succ);
		this.explicit = true;
		this.show();
	}

	clearLink(): void {
		this.selection.clearLink();
	}

	/** A plan opened: nothing of the old one stays. */
	reset(): void {
		this.hide();
		this.clearLink();
		this.projectOpen = false;
		this.source = null;
		this.moving = null;
		this.pick = null;
		this.why = null;
	}
}
