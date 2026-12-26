// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Selection and two-way sync between the text and the visual views (phase-2.md 6.10).
 *
 * `Selection` is the one thing the plan has selected: a task, a link between two tasks, or (Phase 3)
 * a person, a heatmap cell or a run of days. A task, a link and a person have an `origin`, which stops feedback loops: a selection that came from the text (the cursor moved
 * into a task) never moves the editor again, and one that came from a visual (a click on a bar, a
 * row, the outline, the inspector) puts the source on show in the editor (the app does that from
 * `AppState.sourceMark`). A link comes only from a visual.
 *
 * The text side is two pure functions over the runner's state and the workspace:
 * - `taskAtCursor`: the task whose declaration or supplement holds a position of the text now.
 *   The index may be older than the text (typing, an edit whose result has not come back), so each
 *   declaration's block is mapped forward through `changesSince(indexVersion)` into the text now
 *   and matched against the position (a deleted declaration never matches).
 * - `sourceOf` (and `linkSource`): a task's declaration block (or a link's `depends` statement) in
 *   the text now, mapped forward through `changesSince(indexVersion)` (inspector/range.ts is the
 *   same rule). A task the index cannot name falls back to its engine source line.
 *
 * `SelectionState` holds the selection as a rune. `AppState` owns one, and `InspectorState` reads
 * and writes the link half of it. The Gantt selects only through `AppState.selectTask(key)` and
 * `InspectorState.showLink(pred, succ)`, and reads `AppState.selectedTask`, which follow this state.
 * A selection that came from the text also leaves a `follow` request: the row to scroll into view
 * (without taking focus), which the Gantt reads once.
 *
 * Renames (phase-2.md 6.8): while a `moveTask` (or a `renameTask` that sets the id, polish item
 * 15) is pending the dispatcher publishes old id to new id in `pending.renames`; `followRenames`
 * moves the selection to the new id, a descendant of the moved task included. It keeps `serial`
 * (which task is selected) and records `renamedFrom`, so the details neither remount nor lose
 * the task while the index still has the old id.
 *
 * Phase 3 (phase-3.md 6.7, T13) adds the People kinds (`PeopleSelection`: a person, a heatmap
 * cell, a run of calendar days) to `Selection`, and the view types `View` and `PeopleSegment`.
 * - A `resource` has an `origin` as a task does; a `cell` and `days` come only from a visual
 *   (`originOf`). A person and a cell show the person's declaration in the editor (`resourcePlace`);
 *   days have no place in the text.
 * - Task renames never move them: `moveTask` and `renameTask` change task ids, and no intent
 *   changes a resource's id (`renameResource` sets the name). Task and resource ids are separate
 *   namespaces, so a task called like the person leaves the person selected.
 * - A selected person stays selected when the index no longer has it (an undo of Add person): the
 *   source mark goes, and comes back with the person (a redo). The views say "no longer in the
 *   plan", as the details do for a task.
 * - A cursor inside a `resource` block selects that person, from the text (`resourceAtCursor`,
 *   resource-cursor.ts, T17).
 * View, zoom, unit (hours or percent), thresholds and the collapsed groups are UI preferences per
 * plan (ADR-0008 #3; workload/prefs.ts).
 */
import type { Minutes, WorkspacePath } from '../../engine/protocol';
import type { LeavePaint } from '../calendar/paint';
import { currentRange } from '../inspector/range';
import type { ResourceId, SourceRange, TaskId } from '../tjp/index';
import type { BucketKind } from '../workload/types';
import type { RunnerState } from '../workspace/run-types';
import type { Workspace } from '../workspace/workspace';

/** Phase 3 kinds (6.7). */
export type PeopleSelection =
	| { kind: 'resource'; id: ResourceId; origin: 'text' | 'visual' }
	/** A heatmap cell: `bucket` is the column index in the axis of kind `axis`. */
	| { kind: 'cell'; resource: ResourceId; bucket: number; axis: BucketKind }
	/** Calendar days, whole local days `[from, to)`. */
	| { kind: 'days'; scope: LeavePaint['scope']; from: Minutes; to: Minutes };

export type Selection =
	| { kind: 'task'; id: TaskId; origin: 'text' | 'visual' }
	| { kind: 'link'; pred: TaskId; succ: TaskId; origin: 'visual' }
	| PeopleSelection
	| null;

const sameScope = (a: LeavePaint['scope'], b: LeavePaint['scope']): boolean =>
	JSON.stringify(a) === JSON.stringify(b);

/**
 * Whether two selections are the same cell, or the same days: selecting what is already selected
 * changes nothing (no `serial`, no mark, no notice). Tasks, links and people are not compared here:
 * selecting one again from a visual always counts (it shows its source again).
 */
export function identicalPeople(a: Selection, b: Selection): boolean {
	if (a?.kind === 'cell' && b?.kind === 'cell') {
		return a.resource === b.resource && a.bucket === b.bucket && a.axis === b.axis;
	}
	if (a?.kind === 'days' && b?.kind === 'days') {
		return a.from === b.from && a.to === b.to && sameScope(a.scope, b.scope);
	}
	return false;
}

/** Where a selection came from: a cell and a run of days are only ever chosen in a view. */
export function originOf(s: NonNullable<Selection>): 'text' | 'visual' {
	return s.kind === 'task' || s.kind === 'resource' ? s.origin : 'visual';
}

/** The visual views of the desktop and tablet bar (18.10; Work: phase-5.md 5.1; Costs only while they are on). */
export type View = 'gantt' | 'work' | 'workload' | 'resources' | 'calendar' | 'reports' | 'costs';
/** The segments of the phone People tab: Load, Lanes, Calendar, Team (18.10). */
export type PeopleSegment = 'load' | 'lanes' | 'calendar' | 'team';

/** The two tasks of a selected link. */
export interface LinkSelection {
	readonly pred: TaskId;
	readonly succ: TaskId;
}

/** What the mapping reads from the runner's state. */
export type RunView = Pick<RunnerState, 'index' | 'indexVersion' | 'latest' | 'lastGood'>;
/** What the mapping reads from the workspace. */
export type TextView = Pick<Workspace, 'changesSince' | 'snapshot'>;

/** A place in the text now: the block to show, and where the cursor goes (a part of it). */
export interface Place {
	readonly block: SourceRange;
	readonly at: SourceRange;
}

/**
 * The task whose declaration (or supplement) holds `pos` of `file` in the text now, using an index
 * that may lag the text. Null when the position is in no task, or cannot be mapped (the changes
 * since the index are no longer kept).
 *
 * Each declaration's block is mapped forward into the text now (as `sourceOf` does) and the
 * smallest one around `pos` wins. Mapping the cursor back instead would send a position on the
 * edge of an insertion or deletion to the start of a block that begins there, and so name a task
 * that was deleted or a neighbour. A declaration whose header was deleted is gone from the text
 * and never matches.
 */
export function taskAtCursor(
	run: Pick<RunView, 'index' | 'indexVersion'>,
	ws: Pick<Workspace, 'changesSince'>,
	file: WorkspacePath,
	pos: number,
): TaskId | null {
	let changes;
	try {
		changes = ws.changesSince(run.indexVersion).get(file);
	} catch {
		return null;
	}
	let best: TaskId | null = null;
	let size = Infinity;
	for (const sym of run.index.tasks.values()) {
		for (const site of [sym.decl, ...sym.supplements]) {
			const b = site.block;
			if (b.file !== file) continue;
			const head = site.header;
			if (changes && changes.mapPos(head.from, 1) >= changes.mapPos(head.to, -1)) continue;
			const from = changes ? changes.mapPos(b.from, 1) : b.from;
			const to = changes ? changes.mapPos(b.to, -1) : b.to;
			if (from <= pos && pos <= to && to - from < size) {
				best = sym.id;
				size = to - from;
			}
		}
	}
	return best;
}

/**
 * A line of the text a result was scheduled from, in the text now: the line's own text, without
 * its indent. Exact when nothing changed in the file; with changes only while the line starts
 * before the first of them (the text before it is the same), else null, because a line number of
 * old text cannot be placed after an edit (the old text is gone).
 */
function engineLine(
	ws: TextView,
	file: WorkspacePath,
	line: number,
	version: number,
): Place | null {
	const snap = ws.snapshot();
	const doc = snap.files.get(file)?.text;
	if (!doc || line < 1 || line > doc.lines) return null;
	const l = doc.line(line);
	if (version !== snap.version) {
		let first = Infinity;
		try {
			ws.changesSince(version)
				.get(file)
				?.iterChangedRanges((fromA) => {
					first = Math.min(first, fromA);
				});
		} catch {
			return null;
		}
		if (l.from >= first) return null;
	}
	const lead = l.text.length - l.text.trimStart().length;
	const text = l.text.trim();
	if (text === '') return null;
	const range = { file, from: l.from + lead, to: l.from + lead + text.length };
	return { block: range, at: range };
}

/** The engine's own line for a task the index cannot name (expanded-only, or a stale index). */
function engineSource(run: RunView, ws: TextView, id: TaskId): Place | null {
	const rec = run.latest?.result.ok ? run.latest : run.lastGood;
	const src = rec?.result.tasks.find((t) => t.id === id)?.source;
	if (!rec || !src || src.line === null) return null;
	return engineLine(ws, src.file, src.line, rec.workspaceVersion);
}

/**
 * The declaration block of a task in the text now, and where the cursor goes: its id, else its
 * header. The block is mapped forward through the changes since the index. Null when neither the
 * index nor the engine's source line can place it.
 */
export function placeOf(run: RunView, ws: TextView, id: TaskId): Place | null {
	const sym = run.index.tasks.get(id);
	if (!sym) return engineSource(run, ws, id);
	const block = currentRange(ws, run.indexVersion, sym.decl.block);
	const at = currentRange(ws, run.indexVersion, sym.decl.id ?? sym.decl.header);
	return { block, at };
}

/** The task's declaration block in current coordinates, or its engine source line (module comment). */
export function sourceOf(run: RunView, ws: TextView, id: TaskId): SourceRange | null {
	return placeOf(run, ws, id)?.block ?? null;
}

/** The `depends` (or `precedes`) statement behind a link, in the text now. */
export function linkPlace(run: RunView, ws: TextView, link: LinkSelection): Place | null {
	const site = run.index.dependencies.find((d) => d.pred === link.pred && d.succ === link.succ);
	if (!site) return null;
	const block = currentRange(ws, run.indexVersion, site.statement);
	return { block, at: { file: block.file, from: block.from, to: block.from } };
}

/**
 * A person's declaration block in the text now, and where the cursor goes: its id, else its header.
 * Null when the index has no such resource (it was removed, or the index is older than the add).
 */
export function resourcePlace(run: RunView, ws: TextView, id: ResourceId): Place | null {
	const sym = run.index.resources.get(id);
	if (!sym) return null;
	const block = currentRange(ws, run.indexVersion, sym.decl.block);
	const at = currentRange(ws, run.indexVersion, sym.decl.id ?? sym.decl.header);
	return { block, at };
}

/** Where a descendant of a renamed task goes: the prefix is replaced. */
function renamed(id: TaskId, renames: ReadonlyMap<TaskId, TaskId>): TaskId {
	const to = renames.get(id);
	if (to !== undefined) return to;
	for (const [from, next] of renames) {
		if (id.startsWith(`${from}.`)) return next + id.slice(from.length);
	}
	return id;
}

/**
 * A selection that came from a visual, in the text now: the block to highlight and where the
 * cursor goes. `scroll` is true once per selection (the editor scrolls and, without the focus,
 * moves its cursor); a mark made again from a fresher index only moves the highlight.
 */
export interface SourceMark {
	readonly file: WorkspacePath;
	readonly from: number;
	readonly to: number;
	readonly scroll: boolean;
	readonly cursor: { readonly from: number; readonly to: number } | null;
}

/** What a selection asked of the Gantt: scroll this row into view; `nonce` makes repeats distinct. */
export interface FollowRequest {
	/** The outline key (`task:app.code`). */
	readonly key: string;
	readonly nonce: number;
}

export class SelectionState {
	current = $state.raw<Selection>(null);
	/** Set when the text moved the selection: the Gantt scrolls this row into view, once. */
	follow = $state.raw<FollowRequest | null>(null);
	readonly #onChange: (s: Selection) => void;
	#nonce = 0;

	/** `onChange` hears every change at once (the app maps the selection into the editor). */
	constructor(onChange: (s: Selection) => void = () => undefined) {
		this.#onChange = onChange;
	}

	/** The selected task's id, or null (a link or nothing is selected). */
	readonly task = $derived(this.current?.kind === 'task' ? this.current.id : null);
	/** Its outline key (`task:` and the id), the Gantt's name for a row. */
	readonly taskKey = $derived(this.task === null ? null : `task:${this.task}`);
	/** The selected link, one object per selection. */
	readonly link = $derived<LinkSelection | null>(
		this.current?.kind === 'link' ? { pred: this.current.pred, succ: this.current.succ } : null,
	);
	/** The selected person (a `resource`), or the person of the selected heatmap cell. */
	readonly person = $derived<ResourceId | null>(
		this.current?.kind === 'resource'
			? this.current.id
			: this.current?.kind === 'cell'
				? this.current.resource
				: null,
	);
	/** The row the keyboard focus returns to: the task's, or a link's successor's. */
	readonly rowKey = $derived(
		this.current?.kind === 'link' ? `task:${this.current.succ}` : this.taskKey,
	);

	/**
	 * Which task the selection is, across renames: it changes when another task is selected, not
	 * when `followRenames` moves the selection to the same task's new id (the details stay mounted).
	 */
	serial = $state(0);
	/**
	 * The id the selected task had before `followRenames` moved the selection, until something else
	 * is selected: a view whose index has not caught up yet still finds the task by it.
	 */
	renamedFrom = $state.raw<TaskId | null>(null);

	#set(next: Selection, from: TaskId | null = null): void {
		const cur = this.current;
		const same =
			(cur?.kind === 'task' && next?.kind === 'task' && cur.id === next.id) ||
			(cur?.kind === 'resource' && next?.kind === 'resource' && cur.id === next.id);
		if (from !== null) this.renamedFrom = from;
		else if (!same) {
			this.serial++;
			this.renamedFrom = null;
		}
		this.current = next;
		this.#onChange(next);
	}

	/**
	 * Selects a task. From the text it changes nothing when that task is already selected (a burst
	 * of typing in its block), keeps the Gantt informed and does not move the editor; from a visual
	 * it always counts, so a second click on the same row shows its source again.
	 */
	selectTask(id: TaskId, origin: 'text' | 'visual'): boolean {
		const cur = this.current;
		if (origin === 'text') {
			if (cur?.kind === 'task' && cur.id === id) return false;
			this.follow = { key: `task:${id}`, nonce: ++this.#nonce };
		} else {
			this.follow = null;
		}
		this.#set({ kind: 'task', id, origin });
		return true;
	}

	selectLink(pred: TaskId, succ: TaskId): void {
		this.follow = null;
		this.#set({ kind: 'link', pred, succ, origin: 'visual' });
	}

	/**
	 * Selects a person. As for a task, a selection from the text changes nothing when that person
	 * is already selected, and one from a visual always counts.
	 */
	selectResource(id: ResourceId, origin: 'text' | 'visual'): boolean {
		const cur = this.current;
		if (origin === 'text' && cur?.kind === 'resource' && cur.id === id) return false;
		this.follow = null;
		this.#set({ kind: 'resource', id, origin });
		return true;
	}

	/** Selects a heatmap cell: `bucket` is a column of the axis of kind `axis`. */
	selectCell(resource: ResourceId, bucket: number, axis: BucketKind): void {
		const next: Selection = { kind: 'cell', resource, bucket, axis };
		if (identicalPeople(this.current, next)) return;
		this.follow = null;
		this.#set(next);
	}

	/** Selects a run of calendar days, whole local days `[from, to)`. */
	selectDays(scope: LeavePaint['scope'], from: Minutes, to: Minutes): void {
		const next: Selection = { kind: 'days', scope, from, to };
		if (identicalPeople(this.current, next)) return;
		this.follow = null;
		this.#set(next);
	}

	/** Drops a selected link (the inspector's own edits do); a selected task stays. */
	clearLink(): void {
		if (this.current?.kind === 'link') this.#set(null);
	}

	clear(): void {
		this.follow = null;
		if (this.current !== null) this.#set(null);
	}

	/** Moves the selection to the new ids of a pending `moveTask` (module comment). */
	followRenames(renames: ReadonlyMap<TaskId, TaskId>): boolean {
		const cur = this.current;
		if (!cur || renames.size === 0) return false;
		// Task ids only: a person, a cell and days do not move with a task's rename (module comment).
		if (cur.kind !== 'task' && cur.kind !== 'link') return false;
		if (cur.kind === 'task') {
			const id = renamed(cur.id, renames);
			if (id === cur.id) return false;
			this.#set({ ...cur, id }, cur.id);
			return true;
		}
		const pred = renamed(cur.pred, renames);
		const succ = renamed(cur.succ, renames);
		if (pred === cur.pred && succ === cur.succ) return false;
		this.#set({ ...cur, pred, succ }, cur.succ);
		return true;
	}
}
