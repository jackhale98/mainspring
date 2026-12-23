// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The rounds the manager's browser remembers for a plan (ADR-0024 #6, #7): who was asked about what,
 * when, and which reply was taken in. The plan's text never gets any of it. Kept in `localStorage` as the
 * other preferences of a plan are, the last `KEEP_ROUNDS` of them; blocked or full storage, or text that is
 * not ours, means there is none, and a reply can still be reviewed.
 */
import { readPref, writePref, type ListedStorage, type PrefStorage } from '../state/storage';
import type { ResourceId, TaskId } from '../tjp/index';
import type { Day, Reply } from './types';

export const KEEP_ROUNDS = 8;
const PREFIX = 'mainspring.updates.';
export const roundsKey = (plan: string): string => PREFIX + plan;

export interface AskedPerson {
	readonly id: ResourceId;
	/** The name then: the plan may have dropped them since. */
	readonly name: string;
	/** Each task's id, the name it had, and the progress the reply taken in last gave it. */
	readonly tasks: ReadonlyArray<readonly [id: TaskId, name: string, given?: number]>;
	/** `Reply.at` of the reply that was taken in last; null while there is none. */
	readonly taken: number | null;
}

export interface Round {
	/** `Ask.round`. */
	readonly round: number;
	/** The status date it asked for. */
	readonly day: Day;
	readonly people: readonly AskedPerson[];
}

const isCount = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;

function person(x: unknown): AskedPerson | null {
	if (!isRecord(x) || typeof x['id'] !== 'string' || typeof x['name'] !== 'string') return null;
	const { id, name, tasks, taken } = x;
	if (!Array.isArray(tasks) || !(taken === null || isCount(taken))) return null;
	const pairs = tasks.filter(
		(t): t is [string, string, number?] =>
			Array.isArray(t) &&
			typeof t[0] === 'string' &&
			typeof t[1] === 'string' &&
			(t[2] === undefined || isCount(t[2])),
	);
	return { id, name, tasks: pairs, taken };
}

function round(x: unknown): Round | null {
	if (!isRecord(x) || !isCount(x['round']) || !isCount(x['day'])) return null;
	if (!Array.isArray(x['people'])) return null;
	const people = x['people'].map(person).filter((p) => p !== null);
	return { round: x['round'], day: x['day'], people };
}

/** Newest first. */
export function readRounds(storage: PrefStorage | null, plan: string): readonly Round[] {
	try {
		const list: unknown = JSON.parse(readPref(storage, roundsKey(plan)) ?? '[]');
		return Array.isArray(list) ? list.map(round).filter((r) => r !== null) : [];
	} catch {
		return [];
	}
}

const write = (storage: PrefStorage | null, plan: string, rounds: readonly Round[]): void =>
	writePref(storage, roundsKey(plan), JSON.stringify(rounds.slice(0, KEEP_ROUNDS)));

/** Adds a round, or puts a person into the round that is there (each link is made when it is asked for). */
export function keepAsked(
	storage: PrefStorage | null,
	plan: string,
	of: Pick<Round, 'round' | 'day'>,
	who: Omit<AskedPerson, 'taken'>,
): void {
	const rounds = readRounds(storage, plan);
	const old = rounds.find((r) => r.round === of.round);
	const before = old?.people.find((p) => p.id === who.id);
	// A link made before in this round may be answered still: its tasks were asked about as well.
	const tasks = new Map([...(before?.tasks ?? []), ...who.tasks].map((t) => [t[0], t]));
	for (const t of before?.tasks ?? []) {
		const [id, name] = tasks.get(t[0]) ?? t;
		if (t[2] !== undefined) tasks.set(id, [id, name, t[2]]);
	}
	const now = { ...who, tasks: [...tasks.values()], taken: before?.taken ?? null };
	const people = before
		? (old?.people ?? []).map((p) => (p === before ? now : p))
		: [...(old?.people ?? []), now];
	const next = { round: of.round, day: of.day, people };
	write(storage, plan, old ? rounds.map((r) => (r === old ? next : r)) : [next, ...rounds]);
}

/**
 * Notes that `reply` was taken in for the person, with the progress it gave each task: a second reply to
 * the round still has the progress that was sent, and takes the place of the first (review.ts).
 */
export function keepTaken(
	storage: PrefStorage | null,
	plan: string,
	reply: Pick<Reply, 'round' | 'at'>,
	id: ResourceId,
	given: ReadonlyMap<TaskId, number> = new Map(),
): void {
	const taken = (p: AskedPerson): AskedPerson => ({
		...p,
		// An older reply taken in afterwards does not make the later one new again.
		taken: Math.max(p.taken ?? 0, reply.at),
		tasks: p.tasks.map(([task, name, was]) => {
			const now = given.get(task) ?? was;
			return now === undefined ? [task, name] : [task, name, now];
		}),
	});
	const rounds = readRounds(storage, plan).map((r) =>
		r.round !== reply.round
			? r
			: { ...r, people: r.people.map((p) => (p.id === id ? taken(p) : p)) },
	);
	if (rounds.length > 0) write(storage, plan, rounds);
}

/** A new round's number. */
export const newRound = (): number => crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;

/**
 * Of which plan a reply is: the one whose rounds have its number. Null when this browser did not ask.
 * A sample and the copy its first change made (state/storage.ts) both have the rounds from before:
 * the one that is `open` is meant, else the copy.
 */
export function planOf(storage: ListedStorage | null, round: number, open: string): string | null {
	const has = (plan: string) => readRounds(storage, plan).some((r) => r.round === round);
	if (has(open)) return open;
	let found: string | null = null;
	try {
		for (let i = 0; storage && i < storage.length; i++) {
			const key = storage.key(i);
			if (!key?.startsWith(PREFIX)) continue;
			const plan = key.slice(PREFIX.length);
			if (has(plan) && !found?.startsWith('ws:')) found = plan;
		}
	} catch {
		// Blocked storage: nobody knows.
	}
	return found;
}

/** How a reply stands to what was asked and taken in before. */
export type Standing =
	| 'new'
	/** This very reply was taken in already. */
	| 'taken'
	/** A later reply to the same round was taken in. */
	| 'replaced'
	/** The person was asked again since. */
	| 'older-round'
	/** This browser did not ask, or has forgotten. */
	| 'unknown';

export function standing(
	rounds: readonly Round[],
	reply: Pick<Reply, 'round' | 'at'>,
	id: ResourceId,
): Standing {
	const at = rounds.findIndex((r) => r.round === reply.round);
	const asked = rounds[at]?.people.find((p) => p.id === id);
	if (!asked) return 'unknown';
	if (asked.taken === reply.at) return 'taken';
	if (asked.taken !== null && asked.taken > reply.at) return 'replaced';
	return rounds.slice(0, at).some((r) => r.people.some((p) => p.id === id)) ? 'older-round' : 'new';
}
