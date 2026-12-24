// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The words of a status note that are not sent yet. They are kept by plan and task while the page is
 * open, not in the form: a form goes away when another task is selected, its section or sheet closes, or
 * its card moves to another column.
 */
import type { WrittenNote } from '../../lib/tjp/edit/status-read';

export class Words {
	/** Null until something is typed. */
	typed = $state<string | null>(null);
	/** The level that was picked; null until one is. */
	picked = $state<string | null>(null);

	get empty(): boolean {
		return this.typed === null && this.picked === null;
	}
	clear(): void {
		this.typed = this.picked = null;
	}
}

/** The words of a note that is being changed. */
export class Change extends Words {
	/** The note as it was when "Change" was pressed. */
	readonly note: WrittenNote;

	constructor(note: WrittenNote) {
		super();
		this.note = note;
	}
}

export class Draft {
	readonly task: string;
	/** Of a new note. */
	readonly add = new Words();
	change = $state<Change | null>(null);
	/** The note that was being changed is not there as it was: its words are now those of a new note. */
	moved = $state(false);

	constructor(task: string) {
		this.task = task;
	}

	/** Ends the change; what was typed goes to the new note, after words that are there. */
	keep(): void {
		const { change, add } = this;
		this.change = null;
		if (!change || change.empty) return;
		add.typed =
			[add.typed, change.typed].filter((t) => t !== null && t.trim() !== '').join('\n') || null;
		add.picked = change.picked ?? add.picked;
		this.moved = change.typed !== null;
	}
}

const drafts = new WeakMap<object, Map<string, Draft>>();

/** The draft of a task; `plan` is its workspace, which stays the same when the plan gets another name. */
export function draftOf(plan: object, task: string): Draft {
	let tasks = drafts.get(plan);
	if (!tasks) drafts.set(plan, (tasks = new Map()));
	let draft = tasks.get(task);
	if (!draft) tasks.set(task, (draft = new Draft(task)));
	return draft;
}
