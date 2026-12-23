// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the project settings show, as runes: the header's settings, the plan's own week, why the header
 * cannot be written, and the move preference of this browser. A phone's project sheet and Settings
 * each make one.
 */
import type { MoveKind } from '../../lib/gantt/intents';
import { projectDetails } from '../../lib/inspector/project';
import { projectRows } from '../../lib/inspector/project-rows';
import { weekOf } from '../../lib/resources/hours';
import { readBeforeOf, sameFileBefore } from '../../lib/resources/sites';
import type { AppState } from '../../lib/state/app.svelte';

export class ProjectFrame {
	readonly #app: AppState;
	/** What moving a task writes; null asks. Read from this browser's storage by `load`. */
	move = $state<MoveKind | null>(null);

	constructor(app: AppState) {
		this.#app = app;
	}

	readonly details = $derived.by(() => {
		const { index, workspace, run } = this.#app;
		return index ? projectDetails(index, workspace, run?.indexVersion) : null;
	});
	readonly off = $derived.by(() => this.#app.index?.project?.textOnly ?? null);
	readonly week = $derived.by(() => {
		const { index, workspace } = this.#app;
		if (!index) return null;
		const before = workspace ? readBeforeOf(workspace.snapshot().includes) : sameFileBefore;
		return weekOf(index, { kind: 'project' }, before);
	});
	readonly rows = $derived.by(() =>
		this.details ? projectRows({ d: this.details, week: this.week, move: this.move }) : null,
	);

	load(): void {
		this.move = this.#app.edits?.movePreference ?? null;
	}
	setMove(kind: MoveKind | null): void {
		this.#app.edits?.setMovePreference(kind);
		this.move = kind;
	}
}
