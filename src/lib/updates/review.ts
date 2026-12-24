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
 * - **The status** becomes a status note of the task (ADR-0029 #5): the level and the words, by the person
 *   and with the time of the reply. It moves no dates, so it starts ticked. "On track" without a word is
 *   written only where it clears a worse level.
 * - A reply is somebody else's text. A task that was not sent changes nothing; and whatever is not known
 *   to be the newest answer to the newest question starts unticked.
 */
import type { TaskScenarioResult } from '../../engine/protocol';
import { factsOf, type TaskFacts } from '../gantt/intents-facts';
import { refusalMessage } from '../gantt/intents-check';
import { formatMinutes, midnightOf } from '../gantt/ticks';
import { trackingStrings } from '../strings-tracking';
import { bookingScenario, inScenario } from '../tjp/edit/bookings-checks';
import { topScenario } from '../tjp/edit/dep-graph';
import type { BatchIntent } from '../tjp/edit/types';
import '../tjp/edit/status-notes';
import { alertLevels, noteDate, statusNotes } from '../tjp/edit/status-read';
import { headlineWords, noteParts } from '../tjp/edit/status-text';
import type { ResourceId, TaskId } from '../tjp/index';
import { recordLines, recordScenario } from '../tracking/lines';
import { byRef } from './ask';
import { refOf } from './bytes';
import { dayText } from './form';
import {
	draft,
	endAt,
	offer,
	planned,
	type Offer,
	type OfferKind,
	type ReviewSource,
	type Words,
} from './review-offer';
import { bookedDays, effortFor, workedIn, workingOf, type Span } from './review-size';
import { standing, type AskedPerson, type Round, type Standing } from './round';
import { STATUSES, type Answer, type Reply, type Status } from './types';

export type { Offer, OfferKind, ReviewSource } from './review-offer';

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

interface Who {
	readonly id: ResourceId | null;
	readonly name: string;
	/** When they answered, in minutes of the plan. */
	readonly at: number;
}

/** Where work is recorded: in the tracking scenario, else in the one on screen (tracking/lines.ts). */
const recordsIn = (s: ReviewSource): string | null =>
	recordScenario(
		bookingScenario(s.snap, s.index),
		topScenario(s.index),
		s.result.project?.trackingScenario ?? null,
		s.writes,
	);

/** The plan's level for an answer: its lowest, its highest, and the one above the lowest for "At risk". */
function levelOf(levels: readonly string[] | null, status: Status): string | null {
	if (!levels) return null;
	return levels[status === 'need-help' ? levels.length - 1 : STATUSES.indexOf(status)] ?? null;
}

function statusOffer(
	s: ReviewSource,
	f: TaskFacts,
	a: Answer,
	who: Who,
	sure: boolean,
	words: Words,
): Offer | null {
	const project = s.result.project;
	if (!project) return null;
	const levels = alertLevels(s.snap, s.index);
	const notes = statusNotes(s.snap, s.index, f.id);
	const alert = levelOf(levels, a.status);
	const typed = noteParts(a.note);
	const newest = notes.at(-1);
	const worse = newest?.alert != null && levels !== null && newest.alert !== levels[0];
	if (a.status === 'on-track' && typed.headline === '' && !worse) return null;
	// Without a level of the plan's to write, the words say it.
	const level = headlineWords(words[a.status]);
	const said = typed.headline || level;
	const line = alert === null && typed.headline !== '' ? `${level}. ${said}` : said;
	const headline = who.id === null && who.name !== '' ? `${who.name}: ${line}` : line;
	const { details } = typed;
	const when = (after: readonly { readonly epoch: number | null }[]) =>
		noteDate(project, after, s.cal.startEpoch + who.at * 60, s.zones);
	const first = when([]);
	const d = { kind: 'status', from: null, to: level } as const;
	if (!first)
		return offer(s, { ...d, intents: [], refused: refusalMessage('invalid-value') }, sure);
	const name = `${who.name}: `;
	const plain = (h: string): string => (h.startsWith(name) ? h.slice(name.length) : h);
	// A reply taken in before said the same. The author may have been written into the headline.
	const same = notes.some(
		(n) =>
			(n.epoch ?? -Infinity) >= first.epoch &&
			plain(n.headline) === plain(headline) &&
			n.details === details &&
			(n.alert ?? levels?.[0] ?? null) === alert,
	);
	if (same) return null;
	// Older than the newest note, it goes before it; of two with one date TaskJuggler takes the worse level.
	const at = when(notes.filter((n) => (n.epoch ?? Infinity) <= first.epoch));
	const note = { date: (at ?? first).date, headline, alert, author: who.id, details };
	return offer(s, { ...d, intents: [{ type: 'addStatusNote', task: f.id, note }] }, sure);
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
	const scenario = recordsIn(s);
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
	words: Words,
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
		const i = endAt(s, f, at, words);
		const attr = typeof i !== 'string' && 'attr' in i ? i.attr : 'end';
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
	const kept = recordsIn(s) ?? topScenario(s.index);
	const inKept = s.result.tasks.find((t) => t.id === f.id)?.scenarios[kept];
	const worked = inKept
		? workedIn(s, f.id, kept, inKept.recorded)
		: workedIn(s, f.id, s.scenario, f.s.recorded);
	const make = (spans: readonly Span[] | null): Offer | null => {
		const person = who.id;
		const to = effortFor(
			s,
			f,
			left,
			at,
			worked,
			spans && person !== null ? { person, spans } : null,
		);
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
	const size = sizeOffer(s, f, a, who, days, o.words);
	const status = statusOffer(s, f, a, who, o.sure, o.words);
	return {
		...base,
		task: id,
		name: f.name,
		group: parent ? (parent.name ?? parent.localId) : '',
		now,
		changedSince,
		notSent,
		offers: [progress, days, size, status].filter((x) => x !== null),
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
	const order: readonly OfferKind[] = ['size', 'days', 'progress', 'status'];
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
