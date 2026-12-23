// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a reply would change (ADR-0024 #5, #6): each answer beside the plan as it is now, as offers that can
 * be ticked. Every offer is dry-run by itself on the text, so one that cannot be written says why and has
 * no tick; what is ticked goes out as one `batch`, one edit and one Undo (`intentsOf`). Nothing here writes.
 *
 * - **Progress** is `complete`, as the board writes it. **Days** become `booking`s: whole days, without
 *   those that have a record of the person already or lie after the status date.
 * - **The size** follows the work left or the expected end (review-size.ts). It moves dates, so it starts
 *   unticked. With the days taken in, the records say what is done: `Offer.withDays` is the size then.
 * - **The note** is added below the task's own, with its day and author, and starts unticked too.
 * - A reply is somebody else's text. A task that was not sent changes nothing; and whatever is not known
 *   to be the newest answer to the newest question starts unticked.
 */
import type { TaskScenarioResult } from '../../engine/protocol';
import { factsOf, type TaskFacts } from '../gantt/intents-facts';
import { planAction, type ActionContext, type GanttAction } from '../gantt/intents';
import { refusalMessage } from '../gantt/intents-check';
import { formatMinutes, midnightOf } from '../gantt/ticks';
import { readField } from '../inspector/field';
import { trackingStrings } from '../strings-tracking';
import { applyIntent } from '../tjp/edit/apply';
import '../tjp/edit/batch';
import '../tjp/edit/bookings';
import { bookingScenario, inScenario } from '../tjp/edit/bookings-checks';
import { topScenario } from '../tjp/edit/dep-graph';
import type { BatchIntent, EditIntent } from '../tjp/edit/types';
import type { ResourceId, TaskId } from '../tjp/index';
import type { ZoneOffsets } from '../tjp/values/civil';
import { printStringPreferring } from '../tjp/values/string-literal';
import { recordLines, recordScenario } from '../tracking/lines';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import { byRef, type AskSource } from './ask';
import { refOf } from './bytes';
import { dayText } from './form';
import { bookedDays, effortFor, workingOf, type Span } from './review-size';
import { standing, type AskedPerson, type Round, type Standing } from './round';
import type { Answer, Reply, Status } from './types';

export interface ReviewSource extends AskSource {
	/** The text `index` was built from. */
	readonly snap: WorkspaceSnapshot;
	readonly zones: ZoneOffsets;
}

export type OfferKind = 'progress' | 'days' | 'size' | 'note';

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

export interface TaskReview {
	readonly ref: number;
	/** Null when the plan has no such task (any more). */
	readonly task: TaskId | null;
	readonly name: string;
	readonly group: string;
	readonly answer: Answer;
	/** The progress in the plan now, in percent. */
	readonly now: number | null;
	/** It is not what was sent, nor what this person's earlier reply gave it. */
	readonly changedSince: boolean;
	/** The task was not in what was sent to the person. */
	readonly notSent: boolean;
	readonly offers: readonly Offer[];
}

export interface Review {
	readonly reply: Reply;
	/** Null when neither the plan nor the round knows them. */
	readonly person: { readonly id: ResourceId; readonly name: string } | null;
	readonly standing: Standing;
	readonly tasks: readonly TaskReview[];
}

/** Dry-runs `intents` as one edit. Null: it would change nothing. */
function tried(
	s: ReviewSource,
	intents: readonly BatchIntent[],
): { readonly refused: string | null; readonly affects: readonly string[] } | null {
	const batch: EditIntent = { type: 'batch', intents };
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

type Draft = Pick<Offer, 'kind' | 'intents' | 'from' | 'to'> & Partial<Offer>;

/** `sure`: it may start ticked. */
function offer(s: ReviewSource, d: Draft, sure: boolean): Offer | null {
	const t = d.refused ? { refused: d.refused, affects: [] } : tried(s, d.intents);
	if (!t) return null;
	const ticked = sure && t.refused === null && t.affects.length === 0;
	return { ...d, ...t, ticked };
}

const isBatch = (i: EditIntent): i is BatchIntent =>
	i.type === 'setAttr' || i.type === 'removeAttr' || i.type === 'addBooking';

/** A Gantt action as an offer's intents, or why it is none. */
function planned(s: ReviewSource, a: GanttAction): BatchIntent | string {
	const ctx: ActionContext = {
		index: s.index,
		result: s.result,
		analysis: null,
		wt: s.wt,
		zones: s.zones,
		move: null,
	};
	const p = planAction(a, ctx);
	if (p.status === 'intent' && isBatch(p.intent)) return p.intent;
	return refusalMessage(p.status === 'not-possible' ? p.reason : 'invalid-value');
}

const draft = (d: Omit<Draft, 'intents'>, i: BatchIntent | string): Draft =>
	typeof i === 'string' ? { ...d, intents: [], refused: i } : { ...d, intents: [i] };

/** Text TaskJuggler would read as markup is put in `<nowiki>`: somebody's bracket is no link. */
function plain(text: string): string {
	const line = text.replace(/\s+/g, ' ').trim();
	return /[[<]|''|==/.test(line) ? `<nowiki>${line.replaceAll('</nowiki>', '')}</nowiki>` : line;
}

export type Words = Readonly<Record<Status, string>>;

function noteOffer(
	s: ReviewSource,
	f: TaskFacts,
	a: Answer,
	who: string,
	at: number,
	words: Words,
): Offer | null {
	const said = [a.status === 'on-track' ? '' : words[a.status], a.note].filter((x) => x !== '');
	if (said.length === 0) return null;
	const line = `${dayText(Math.floor(at / 1440))} ${plain(`${who}: ${said.join('. ')}`)}`;
	const own = readField(s.index, f.sym, 'note');
	const d = { kind: 'note', from: null, to: line } as const;
	if (own.kind === 'text-only') {
		return offer(s, { ...d, intents: [], refused: refusalMessage('text-only') }, false);
	}
	const was = own.kind === 'own' ? own.text.trimEnd() : '';
	// A reply taken in before said the same.
	if (was.includes(line)) return null;
	const printed = printStringPreferring(was === '' ? line : `${was}\n\n${line}`, 'double');
	const i = printed.ok
		? ({ type: 'setAttr', task: f.id, attr: 'note', value: printed.value } as const)
		: refusalMessage('invalid-value');
	return offer(s, draft(d, i), false);
}

interface Who {
	readonly id: ResourceId | null;
	readonly name: string;
	/** When they answered, in minutes of the plan. */
	readonly at: number;
}

function daysOffer(
	s: ReviewSource,
	f: TaskFacts,
	a: Answer,
	who: Who,
	sure: boolean,
): Offer | null {
	if (a.days.length === 0) return null;
	const day = (d: number): string => formatMinutes(s.cal, midnightOf(s.cal, d), 'month-day');
	const all = a.days.map(([x, y]) => (x === y ? day(x) : `${day(x)} – ${day(y)}`)).join(', ');
	const none = { kind: 'days', from: null, to: all, intents: [] } as const;
	if (who.id === null)
		return offer(s, { ...none, refused: refusalMessage('unknown-target') }, sure);
	const person = who.id;
	const top = topScenario(s.index);
	const scenario = recordScenario(
		bookingScenario(s.snap, s.index),
		top,
		s.result.project?.trackingScenario ?? null,
	);
	const recorded = recordLines(
		s.index.bookings.filter(
			(b) => b.resource === person && inScenario(s.index, b, scenario ?? top),
		),
		s.cal.startEpoch,
		(r) => r,
	).map((l): Span => [l.start, l.end]);
	const b = bookedDays(s, a.days, recorded, workingOf(s, person));
	const why = b.left && trackingStrings.record.problem[b.left](who.name);
	if (b.dates.length === 0) return offer(s, { ...none, refused: why ?? '' }, sure);
	const intents = b.dates.map((d): BatchIntent => ({
		type: 'addBooking',
		task: f.id,
		resource: person,
		...d,
		scenario,
	}));
	const to = b.texts.join(', ');
	return offer(
		s,
		{ ...none, to, intents, spans: b.spans, ...(why ? { note: `${all}: ${why}` } : {}) },
		sure,
	);
}

const hasDates = (f: TaskFacts): f is TaskFacts & { readonly s: TaskScenarioResult } =>
	f.s !== null;

function sizeOffer(
	s: ReviewSource,
	f: TaskFacts,
	a: Answer,
	who: Who,
	days: Offer | null,
): Offer | null {
	const z = f.sizing;
	const from = z && z.amount !== null && z.unit !== null ? `${z.amount}${z.unit}` : null;
	if (a.end !== null) {
		const at = midnightOf(s.cal, a.end + 1);
		// The end the plan has already.
		if (
			f.s?.end !== null &&
			f.s?.end !== undefined &&
			s.wt.snap(at, 'end') === s.wt.snap(f.s.end, 'end')
		)
			return null;
		const i = planned(s, { type: 'resize', task: f.id, at });
		const attr = typeof i === 'string' || i.type === 'addBooking' ? 'end' : i.attr;
		const to = typeof i !== 'string' && i.type === 'setAttr' ? String(i.value) : dayText(a.end);
		return offer(
			s,
			draft({ kind: 'size', from: attr === z?.attr ? from : null, to, attr }, i),
			false,
		);
	}
	if (!a.left || !hasDates(f)) return null;
	const { left } = a;
	const { at } = who;
	const make = (spans: readonly Span[] | null): Offer | null => {
		const person = who.id;
		const to = effortFor(s, f, left, at, spans && person !== null ? { person, spans } : null);
		if (to === null) return null;
		const i = { type: 'setAttr', task: f.id, attr: 'effort', value: to } as const;
		return offer(s, draft({ kind: 'size', from, to, attr: 'effort' }, i), false);
	};
	const alone = make(null);
	if (!days?.spans) return alone;
	const withDays = make(days.spans);
	if (alone) return { ...alone, withDays };
	// Only the records make it differ: there is something to tick once they are.
	return withDays && { ...withDays, intents: [], withDays };
}

function taskReview(
	s: ReviewSource,
	a: Answer,
	id: TaskId | null,
	asked: AskedPerson | null,
	who: Who,
	o: { readonly sure: boolean; readonly words: Words; readonly reply: Reply },
): TaskReview {
	const sent = asked?.tasks.find(([t]) => refOf(t) === a.ref);
	const f = id === null ? null : factsOf(s.index, s.result, id);
	const base = { ref: a.ref, answer: a, group: '', now: null, changedSince: false };
	const notSent = asked !== null && !sent;
	if (!f || id === null || notSent) {
		const name = notSent ? (f?.name ?? '') : (sent?.[1] ?? '');
		return { ...base, task: notSent ? id : null, name, notSent, offers: [] };
	}
	const recorded = f.s?.complete ?? null;
	const now = recorded === null ? null : Math.round(recorded);
	const changedSince = now !== a.was && now !== (sent?.[2] ?? a.was);
	const sure = o.sure && !changedSince;
	const parent = f.sym.parent === null ? undefined : s.index.tasks.get(f.sym.parent);
	const progress =
		a.complete === null || a.complete === now
			? null
			: offer(
					s,
					draft(
						{ kind: 'progress', from: now === null ? null : `${now}%`, to: `${a.complete}%` },
						planned(s, { type: 'progress', task: id, percent: a.complete, exact: true }),
					),
					sure,
				);
	const days = daysOffer(s, f, a, who, sure);
	const size = sizeOffer(s, f, a, who, days);
	const note = noteOffer(s, f, a, who.name, o.reply.at, o.words);
	return {
		...base,
		task: id,
		name: f.name,
		group: parent ? (parent.name ?? parent.localId) : '',
		now,
		changedSince,
		notSent,
		offers: [progress, days, size, note].filter((x) => x !== null),
	};
}

export const offerKey = (t: TaskReview, o: Offer): string => `${t.ref}:${o.kind}`;

/** Whoever `ref` is: of the round it answers, else of the plan. */
function personOf(s: ReviewSource, round: Round | undefined, ref: number) {
	const asked = round?.people.find((p) => refOf(p.id) === ref) ?? null;
	const id = asked?.id ?? byRef(s.index.resources.keys()).get(ref) ?? null;
	const sym = id === null ? undefined : s.index.resources.get(id);
	const known = id === null ? null : { id, name: sym?.name ?? asked?.name ?? id };
	return { asked, known, inPlan: sym !== undefined };
}

/**
 * Checks a reply against the plan. It lets the page breathe between two tasks, as each dry run reads the
 * plan's text again; `stop` ends it early (null).
 */
export async function reviewReply(
	s: ReviewSource,
	reply: Reply,
	rounds: readonly Round[],
	words: Words,
	stop: () => boolean = () => false,
): Promise<Review | null> {
	const round = rounds.find((r) => r.round === reply.round);
	const { asked, known, inPlan } = personOf(s, round, reply.person);
	const stand = known ? standing(rounds, reply, known.id) : 'unknown';
	const who: Who = {
		id: inPlan && known ? known.id : null,
		name: known?.name ?? '',
		at: reply.at - s.cal.startEpoch / 60,
	};
	const ids = byRef(s.index.tasks.keys());
	const tasks: TaskReview[] = [];
	const o = { sure: stand === 'new', words, reply };
	const days: Span[] = [];
	for (const a of reply.answers) {
		if (stop()) return null;
		const t = taskReview(s, a, ids.get(a.ref) ?? null, asked, who, o);
		// One day is recorded for one task: the first keeps it, the next one is there to choose.
		const offers = t.offers.map((x) => {
			if (!x.ticked || !x.spans) return x;
			if (meet(x.spans, days)) return { ...x, ticked: false };
			days.push(...x.spans);
			return x;
		});
		tasks.push({ ...t, offers });
		await new Promise((r) => setTimeout(r));
	}
	return { reply, person: known, standing: stand, tasks };
}

export const meet = (a: readonly Span[], b: readonly Span[]): boolean =>
	a.some(([s, e]) => b.some(([t, f]) => s < f && t < e));

/** The offer as it stands with what is ticked: a size counts the days recorded with it. */
export function effective(t: TaskReview, o: Offer, ticked: ReadonlySet<string>): Offer | null {
	if (o.withDays === undefined) return o;
	const days = t.offers.find((x) => x.kind === 'days');
	if (days && ticked.has(offerKey(t, days))) return o.withDays;
	return o.intents.length > 0 || o.refused !== null ? o : null;
}

export interface Taken {
	readonly intents: readonly BatchIntent[];
	/** Some of the text is shared: the review has said so, and the tick was the answer. */
	readonly shared: boolean;
	/** The progress each task gets (`keepTaken`): a later reply takes its place. */
	readonly given: ReadonlyMap<TaskId, number>;
}

/** What is ticked, as the steps of one edit: a size before the records that count on it. */
export function intentsOf(r: Review, ticked: ReadonlySet<string>): Taken {
	const intents: BatchIntent[] = [];
	const given = new Map<TaskId, number>();
	let shared = false;
	const order: readonly OfferKind[] = ['size', 'days', 'progress', 'note'];
	for (const t of r.tasks) {
		for (const kind of order) {
			const found = t.offers.find((x) => x.kind === kind);
			if (!found || !ticked.has(offerKey(t, found))) continue;
			const o = effective(t, found, ticked);
			if (!o || o.refused !== null) continue;
			intents.push(...o.intents);
			shared ||= o.affects.length > 0;
			if (kind === 'progress' && t.task !== null && t.answer.complete !== null) {
				given.set(t.task, t.answer.complete);
			}
		}
	}
	return { intents, shared, given };
}
