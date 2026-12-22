// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The board and My work (phase-5.md 5.1, ADR-0022): the types their rules and views share. A work
 * item is one task without subtasks, read from the newest good schedule result; nothing here
 * schedules, and the only thing the views write is `complete`.
 */
import type { Minutes } from '../../engine/protocol';
import type { ResourceId, TaskId } from '../tjp/index';

export type BoardColumn = 'todo' | 'doing' | 'done';
export const COLUMNS: readonly BoardColumn[] = ['todo', 'doing', 'done'];

/** Why a task is marked: it should be under way by now, or finished by now. */
export type LateMark = 'should-have-started' | 'overdue';

export interface WorkItem {
	readonly task: TaskId;
	readonly name: string;
	/** Names of the groups it is in, outermost first. */
	readonly path: readonly string[];
	readonly milestone: boolean;
	readonly start: Minutes | null;
	readonly end: Minutes | null;
	/** `complete` as recorded; null when the plan says nothing. */
	readonly recorded: number | null;
	/** How far TaskJuggler expects it to be on the status date, in percent (expected.ts says when it shows). */
	readonly expected: number | null;
	readonly column: BoardColumn;
	readonly late: LateMark | null;
	/** People the engine booked, in resource order. */
	readonly people: readonly ResourceId[];
}

export type MineGroup = 'late' | 'now' | 'next' | 'later' | 'done';
export const MINE_GROUPS: readonly MineGroup[] = ['late', 'now', 'next', 'later', 'done'];

/** The parts of the Work view: one person's tasks, everyone's by progress, and the repository's issues. */
export type WorkSegment = 'mine' | 'board' | 'issues';
export type IssueLayout = 'list' | 'board';
