// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a `booking` statement says (phase-5.md 5.4), read from its `OpaqueStatement`:
 * `booking ana 2026-01-05 - 2026-01-07, 2026-01-09 { sloppy 2 }` in a task, or the task's id in place
 * of the person's in a resource. The forms follow rule_taskBooking and rule_resourceBooking
 * (TjpSyntaxRules.rb:5989, 4762): one id, a list of intervals each of which may be a single day, and
 * a body of `sloppy` and `overtime`, where the last of each counts (rule_bookingAttributes, :504).
 *
 * `readBooking` gives the parts of one statement (scan-items.ts); the ids and the instants depend on
 * where the statement is read, so `resolveBooking` works them out during the link walk.
 */
import type { SyntaxNode } from '@lezer/common';
import { statementHead, statementsIn, type SourceRange } from '../tree';
import {
	parseIntervals,
	resolveInterval,
	type Interval,
	type IntervalSpans,
	type Span,
} from '../values';
import type { BookingInterval, IndexContext } from './types';

export interface BookingParts {
	/** The id token: a person in a task's booking, a task in a resource's. */
	readonly ref: Span;
	/** The id as written; null when a macro writes it. */
	readonly path: string | null;
	/** Null when a macro writes one of them, or they do not parse. */
	readonly intervals: readonly WrittenInterval[] | null;
	/** `sloppy` and `overtime` as TaskJuggler reads them; null when they cannot be read. */
	readonly sloppy: number | null;
	readonly overtime: number | null;
}

/** An interval as written, with where its start and its end stand (values/interval.ts). */
export interface WrittenInterval {
	readonly value: Interval;
	readonly spans: IntervalSpans;
}

const COMMENTS: ReadonlySet<string> = new Set(['LineComment', 'BlockComment']);

/** The last value of a body option, 0 when it is not there, null when it cannot be read. */
function option(body: SyntaxNode | null, text: string, name: string): number | null {
	let value: number | null = 0;
	for (const s of body ? statementsIn(body) : []) {
		const m = /^(\w+)\s+(\d+)$/.exec(text.slice(s.from, s.to));
		// A macro call may write either option.
		if (!m) return null;
		if (m[1] === name) value = Number(m[2]);
	}
	return value;
}

/** The parts of a `booking` statement, or null when it is another statement or has no id. */
export function readBooking(stmt: SyntaxNode, text: string): BookingParts | null {
	const head = statementHead(stmt);
	if (head?.name !== 'Keyword' || text.slice(head.from, head.to) !== 'booking') return null;
	let ref: SyntaxNode | null = head.nextSibling;
	while (ref && COMMENTS.has(ref.name)) ref = ref.nextSibling;
	if (!ref || ref.name === 'Body') return null;
	const body = stmt.getChild('Body');
	const list = parseIntervals(text.slice(ref.to, body?.from ?? stmt.to), ref.to);
	return {
		ref: { from: ref.from, to: ref.to },
		path:
			ref.name === 'Identifier' || ref.name === 'AbsoluteId' ? text.slice(ref.from, ref.to) : null,
		intervals: list.ok
			? list.value.map((value, i) => ({ value, spans: list.items[i] as IntervalSpans }))
			: null,
		sloppy: option(body, text, 'sloppy'),
		overtime: option(body, text, 'overtime'),
	};
}

/** Where an interval stands, start through end. */
export const intervalSpan = ({ spans }: WrittenInterval): Span => ({
	from: spans.start.from,
	to: spans.end?.to ?? spans.start.to,
});

/**
 * The intervals as instants, read with the project settings in force there; null when one of them
 * cannot be: written with a macro, misaligned, or read in a time zone the text does not give.
 */
export function resolveBooking(
	file: SourceRange['file'],
	parts: BookingParts,
	ctx: IndexContext,
): BookingInterval[] | null {
	if (!parts.intervals || ctx.unknown.has('zone')) return null;
	const out: BookingInterval[] = [];
	for (const iv of parts.intervals) {
		const r = resolveInterval(iv.value, ctx);
		if (!r.ok) return null;
		out.push({ at: { file, ...intervalSpan(iv) }, start: r.value[0], end: r.value[1] });
	}
	return out;
}
