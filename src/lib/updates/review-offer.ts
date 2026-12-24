// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * One change a reply asks for (review.ts): what it writes, and whether the edit API can write it, from a
 * dry run on the plan's text. Nothing here writes.
 */
import type { Minutes } from '../../engine/protocol';
import type { TaskFacts } from '../gantt/intents-facts';
import { planAction, type ActionContext, type GanttAction } from '../gantt/intents';
import { refusalMessage } from '../gantt/intents-check';
import { inScenario } from '../gantt/intents-scenario';
import { calendarDates, envOf, writeDate } from '../gantt/intents-time';
import { applyIntent } from '../tjp/edit/apply';
import '../tjp/edit/batch';
import '../tjp/edit/bookings';
import type { BatchIntent, EditIntent } from '../tjp/edit/types';
import type { ZoneOffsets } from '../tjp/values/civil';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import type { AskSource } from './ask';
import type { Span } from './review-size';
import type { Status } from './types';

export interface ReviewSource extends AskSource {
	/** The text `index` was built from. */
	readonly snap: WorkspaceSnapshot;
	readonly zones: ZoneOffsets;
	/** The scenario the answers are written for, null for the top one (`ScenarioState.writes`). */
	readonly writes: string | null;
}

export type OfferKind = 'progress' | 'days' | 'size' | 'status';

export interface Offer {
	readonly kind: OfferKind;
	readonly intents: readonly BatchIntent[];
	/** What the plan has, where it is one value. */
	readonly from: string | null;
	readonly to: string;
	/** The attribute a size writes. */
	readonly attr?: string;
	/** Why it cannot be written; null when it can. */
	readonly refused: string | null;
	/** What is left out of it, in words. */
	readonly note?: string;
	/** The other copies the text is shared with (a file included more than once). */
	readonly affects: readonly string[];
	readonly ticked: boolean;
	/** `days`: what is recorded, for two tasks on the same day. */
	readonly spans?: readonly Span[];
	/** `size`: the offer when the days are recorded with it; null: none is needed then. */
	readonly withDays?: Offer | null;
}

export type Words = Readonly<Record<Status | 'backwards', string>>;

/** Dry-runs `intents` as one edit. Null: it would change nothing. */
function tried(
	s: ReviewSource,
	intents: readonly BatchIntent[],
): { readonly refused: string | null; readonly affects: readonly string[] } | null {
	const plain: EditIntent = { type: 'batch', intents };
	// As it will be written: the plan may have the value already where the scenario has another.
	const batch = s.writes === null ? plain : inScenario(plain, s.writes);
	const r = applyIntent(s.snap, s.index, batch);
	if (r.status === 'noop') return null;
	if (r.status === 'edit') return { refused: null, affects: [] };
	const affects = r.reason === 'shared-declaration' ? (r.affects ?? []) : [];
	if (affects.length > 0) {
		const all = applyIntent(s.snap, s.index, batch, { confirmShared: true });
		if (all.status === 'edit') return { refused: null, affects };
	}
	return { refused: refusalMessage(r.reason), affects: [] };
}

export type Draft = Pick<Offer, 'kind' | 'intents' | 'from' | 'to'> & Partial<Offer>;

/** `sure`: it may start ticked. */
export function offer(s: ReviewSource, d: Draft, sure: boolean): Offer | null {
	const t = d.refused !== undefined ? { refused: d.refused, affects: [] } : tried(s, d.intents);
	if (!t) return null;
	const ticked = sure && t.refused === null && t.affects.length === 0;
	return { ...d, ...t, ticked };
}

const isBatch = (i: EditIntent): i is BatchIntent =>
	i.type === 'setAttr' || i.type === 'removeAttr' || i.type === 'addBooking';

const contextOf = (s: ReviewSource): ActionContext => ({
	index: s.index,
	result: s.result,
	analysis: null,
	wt: s.wt,
	zones: s.zones,
	move: null,
	writes: s.writes,
});

/** A Gantt action as an offer's intents, or why it is none. */
export function planned(s: ReviewSource, a: GanttAction): BatchIntent | string {
	const p = planAction(a, contextOf(s));
	if (p.status === 'intent' && isBatch(p.intent)) return p.intent;
	return refusalMessage(p.status === 'not-possible' ? p.reason : 'invalid-value');
}

export const draft = (d: Omit<Draft, 'intents'>, i: BatchIntent | string): Draft =>
	typeof i === 'string' ? { ...d, intents: [], refused: i } : { ...d, intents: [i] };

/** The end of a task as a person says it. */
export function endAt(
	s: ReviewSource,
	f: TaskFacts,
	at: Minutes,
	words: Words,
): BatchIntent | string {
	if (f.s?.direction !== 'alap') return planned(s, { type: 'resize', task: f.id, at });
	// Planned backwards, a task's size moves its start: only an end of its own says when it is finished.
	const env = envOf(contextOf(s), f);
	const value = f.ownEnd && env ? writeDate(at, 'end', env, calendarDates(f)) : null;
	return value === null ? words.backwards : { type: 'setAttr', task: f.id, attr: 'end', value };
}
