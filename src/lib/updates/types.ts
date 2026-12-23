// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Ask for updates (ADR-0024): what the manager's link holds (`Ask`) and what comes back (`Reply`). Both
 * stand after the `#` of an address, which a browser never sends to a server. An `Ask` has one person's
 * tasks and nothing about anybody else's; a `Reply` has the answers and references, and no names.
 *
 * A link is untrusted input: codec.ts bounds and checks it, and text from it is only ever shown as text.
 */

/** A day of the plan's own calendar, counted from 1970-01-01. */
export type Day = number;

/** The units of a size in a plan (tjp/values/duration.ts, which the small page does not load). */
export const UNITS = ['min', 'h', 'd', 'w', 'm', 'y'] as const;
export type Unit = (typeof UNITS)[number];

/** The largest number of a size that is asked about, or answered with. */
export const MAX_EFFORT = 100_000;

export interface Amount {
	/** Two decimals at most. */
	readonly amount: number;
	readonly unit: Unit;
}

export interface AskTask {
	/** `refOf` of the task's full id. */
	readonly ref: number;
	readonly name: string;
	/** The group it is in, '' at the top level. */
	readonly group: string;
	readonly start: Day;
	/** The last day it runs on; before `start` never. */
	readonly end: Day;
	/** Recorded progress in percent; null when the plan says nothing. */
	readonly complete: number | null;
	/** How far TaskJuggler expects it to be on the status date, in percent; null when it cannot say. */
	readonly expected: number | null;
	/**
	 * Its effort. Null for a task sized by time or by its dates, or whose effort the plan does not write as
	 * a plain number: it is asked for an expected end.
	 */
	readonly effort: Amount | null;
	readonly milestone: boolean;
}

export interface Ask {
	/** Drawn at random for every round; the manager's browser keeps what was asked under it (round.ts). */
	readonly round: number;
	/** `refOf` of the person's id. */
	readonly person: number;
	/** The plan's status date. */
	readonly day: Day;
	readonly planName: string;
	readonly personName: string;
	/** Where the reply is mailed to, '' when the manager gave none. */
	readonly replyTo: string;
	readonly tasks: readonly AskTask[];
}

/** Days worked on one task: how many pieces, and how many days in all. */
export const MAX_RANGES = 60;
export const MAX_DAYS = 400;

export const STATUSES = ['on-track', 'at-risk', 'need-help'] as const;
export type Status = (typeof STATUSES)[number];

export interface Answer {
	readonly ref: number;
	/** The progress that was sent, so that a change made since can be told. */
	readonly was: number | null;
	/** Null when the person left it as it was. */
	readonly complete: number | null;
	readonly left: Amount | null;
	/** The expected last day, for a task without an effort. */
	readonly end: Day | null;
	readonly status: Status;
	readonly note: string;
	/** Days worked, first and last, in order and apart (codec.ts refuses others). */
	readonly days: ReadonlyArray<readonly [Day, Day]>;
}

export interface Reply {
	readonly round: number;
	readonly person: number;
	/** When it was made, in minutes since 1970: of two replies to one round the later one counts. */
	readonly at: number;
	readonly answers: readonly Answer[];
	readonly note: string;
}

/** Why a link cannot be read. */
export type LinkProblem =
	/** No link of ours in the text. */
	| 'none'
	/** Cut short, or changed on its way. */
	| 'damaged'
	/** Made by a later version of the app. */
	| 'newer'
	/** An ask where a reply is expected, or the other way round. */
	| 'other-kind';

export type Read<T> =
	{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly problem: LinkProblem };
