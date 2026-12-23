// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The last-schedule cache (ADR-0015; phase-4.md 35): a plan reopened with the same text, under the
 * same engine build and browser, and for a plan whose `now` comes from the clock on the same local
 * day, shows the engine's result of an earlier run of that text without running the engine.
 * T28a fixed the types and contracts; T28b implements them here, in the lazy chunk
 * `schedule-cache` (cap 2,000 bytes gzip, with schedule-cache-db.ts): `textKey`, `isClockBound`,
 * `reusable`, `createScheduleCache` and `scheduleCache`. (Over 400 lines: the contract, types and
 * comments the callers build on, stays beside the code that keeps it.)
 *
 * ## Contract
 *
 * - **Never a schedule of its own** (#1). It stores the engine's own `ScheduleResult` and hands it
 *   back only for a request whose every input matches: the text, the identity and the clock. It
 *   never computes, merges, adjusts or moves a schedule.
 * - **The text key** (#3, `textKey`). SHA-256 through Web Crypto, as lowercase hex, of the UTF-8
 *   bytes (`TextEncoder`) of `JSON.stringify([entry, pairs])`, where `pairs` is every
 *   `[path, text]` of `files` sorted by path in code-unit order: files the entry does not include
 *   are in it too, and the key order of `files` does not matter. Text is hashed exactly as sent:
 *   no line-ending normalisation; `\r`, a BOM (U+FEFF) and replacement characters are kept; lone
 *   surrogates stay distinct (JSON escapes them). `revision` is not part of it.
 * - **The identity** (#4, `CacheIdentity`) and the entry format `v` (1) must equal the current
 *   ones.
 * - **The clock** (#5). Decided when an entry is written, from the engine's own result
 *   (`isClockBound`), and stored with it as `clock`. A day-bound entry is reused only on the local
 *   day of its `ranFrom` (`reusable`); one with a fixed `now` has no day limit.
 * - **Storage** (#7). Its own IndexedDB database `mainspring-schedules`, version 1, one object
 *   store `last` holding a `CachedSchedule` per `CacheKey` (out of line). Never the plan database
 *   (`mainspring`), and never synced, exported, committed or seen by the service worker (#11).
 *   Disposable: at most `maxEntries` (20) entries, the oldest `ranFrom` going first, and plans
 *   always win the quota (`keep`).
 * - **Failures are never shown** (#7). No failure here is a storage failure, a status or a toast,
 *   and nothing here delays or blocks autosave. No `ScheduleCache` member rejects.
 * - **Off** (#13). Every member answers as for an empty cache (a miss, no write, nothing to drop)
 *   when `identity.build` is `dev` (`astro dev`), without IndexedDB or `crypto.subtle` (not a
 *   secure context), and when the address has `?schedule-cache=off` (read here, so the switch adds
 *   nothing to a first load; for tests that time an engine run after a reload).
 *
 * ## Where it loads (#12)
 *
 * Never in a first load: first-load modules import only its types (`import type`, erased), and
 * the keeper and the sample path load it with `import()`, which nothing preloads.
 *
 * ## Who asks, per kind of plan (#2, #8)
 *
 * - **A stored plan** (folder and GitHub plans included), under its `WorkspaceId`.
 *   - Read: `PlanKeeper.find` starts loading this chunk while it reads the plan and sets the
 *     plan's `Opening.cached` to its `lookup`; a read-only tab (no lock) reads too.
 *   - Write: the keeper's `Kept` runs `keep` while it holds the plan's lock (the owner tab only,
 *     8.1 #7) and stops it when the plan closes or the lock is lost. A plan opened unstored gets
 *     its writer once its first save stored it, under its new id.
 *   - Drop: `PlanKeeper.remove` drops the entry after the store removed the plan.
 * - **A sample opened unchanged**, under `sample:<id>` (the user, 2026-12-17). Samples do not go
 *   through the keeper (a visit that only reads a sample never fetches its chunk, 12.1), so
 *   first-load code asks:
 *   - Read: `sampleOpening` (app.svelte.ts) gives a built-in sample's `Opening` a `cached` that
 *     loads this chunk and asks `scheduleCache().lookup`. The runner calls it for the start run,
 *     in `#load` once the sample's text has loaded: after the app shell, while the engine boots.
 *     On a first visit that is the chunk's first fetch.
 *   - Write: `Keeping.opened` (keeping.svelte.ts), which `#load` gives the runner (#12), runs
 *     `scheduleCache().keep` for a plan opened unstored from a sample (`unstored.from.sample`),
 *     from the same chunk, and stops it in `Keeping.end`. Every tab may write a sample's entry:
 *     no tab owns a sample.
 *   - For a `sample:` key, `keep` writes only a record of the text as it opened (`workspaceVersion`
 *     0: a workspace counts its versions from 0). The first change stores a copy (18.7), kept
 *     under its own id by the keeper; the sample's entry stays for its next unchanged open.
 * - **Not cached:** a plan opened unstored that is not a sample (`new`, which the store refused),
 *   and the runner's `scheduleOther` runs. **Not looked up:** a plan `create` just stored (its new
 *   id has no entry yet); its writer runs as for any stored plan.
 *
 * ## Contract notes (T28a), against phase-4.md 35.1
 *
 * - `CacheKey` replaces `WorkspaceId` as the key of `lookup`, `keep`, `drop` and the store
 *   (ADR-0015 #2 as amended: samples are cached too). A `WorkspaceId` has no ':' (`isWorkspaceId`),
 *   so the two kinds of key never meet.
 * - `scheduleCache` is added: one cache per page, which the keeper and the sample path share (one
 *   database connection, one write at a time, one limit).
 * - Function signatures are types (`TextKeyFn`, ...), as in the T3 interface PR (store-types.ts).
 * - `ranFrom` (#5) is defined by what the clock rule needs: no later than the moment the engine
 *   can have read the clock. ADR-0015's `seenAt − roundTripMs − shownMs − 60 s` misses that bound
 *   when the device sleeps during a run (the runner's timings come from `performance.now`, which
 *   may not advance while the device sleeps; the wall clock does) or when a writer first sees a
 *   record more than a minute after it arrived. Either can file a clock-based plan as fixed when
 *   the run crossed an hour, so it would be reused on later days: the unsafe direction. So the
 *   runner records the wall time at which each request went to the client (`RunTimings.sentAt`,
 *   from `Date.now()`), and `ranFrom` is the earlier of `sentAt` and ADR-0015's
 *   `seenAt − roundTripMs − shownMs`, less 60 s (ADR-0015 #5 as amended, T28a review). Never later
 *   than ADR-0015's value, so the change can only cost a run.
 * - `lookup`'s own timeout stays (it never leaves a caller waiting), but the 500 ms rule of #8 is
 *   the runner's (`FIRST_WAIT_MS`, run-types.ts), counted from the engine being ready (user,
 *   2026-12-17), and it covers loading this chunk. `lookup`'s own bound is the hang limit,
 *   `LOOKUP_TIMEOUT_MS`: a slow open while the engine boots still answers.
 *
 * ## Implementation notes (T28b)
 *
 * - An entry whose `project.now` does not parse is day-bound (`isClockBound`), and one whose
 *   `clock` is not a boolean is never reused (`reusable`): both only cost a run.
 * - The off switches are read once, when a cache is made: the shared one is made by the first
 *   lookup or writer of the page.
 * - A write that waits is replaced by a newer eligible record of the same writer; writes of all
 *   writers of one cache go one at a time, in the order they became due.
 * - Trimming to `maxEntries` reads keys through an index on `ranFrom` (schedule-cache-db.ts), never
 *   the stored results.
 */
import type { ScheduleRequest, ScheduleResult, WorkspacePath } from '../../engine/protocol';
import { BUILD } from '../app/build';
import type { RunRecord, ScheduleRunner } from '../workspace/run-types';
import type { SampleId } from '../workspace/samples';
import { scheduleRequestOf, type Workspace } from '../workspace/workspace';
import { OPEN_TIMEOUT_MS, ScheduleDb } from './schedule-cache-db';
import type { WorkspaceId } from './types';

/** A sample opened unchanged (ADR-0015 #2). There is no `sample:new`: a new plan is no sample. */
export type SampleCacheKey = `sample:${SampleId}`;

/** What an entry is stored under: a stored plan's id, or a sample's key. */
export type CacheKey = WorkspaceId | SampleCacheKey;

/** What else a reused result must have been computed under (ADR-0015 #4). */
export interface CacheIdentity {
	/**
	 * The app's build id (`BUILD.id`, ADR-0012): the interpreter, TaskJuggler and the bridge, and
	 * the worker's own JavaScript. So every deploy runs each plan once more. `dev` turns the cache
	 * off.
	 */
	readonly build: string;
	/** `navigator.userAgent`: the browser's `Intl` time-zone rules change with its version. */
	readonly host: string;
}

/**
 * One entry of store `last` (ADR-0015 #7), plain data for structured clone. A stored value of any
 * other shape (another `v`, a damaged record) is a miss.
 */
export interface CachedSchedule {
	/** The entry format; it changes with this shape. */
	readonly v: 1;
	/** `textKey` of the request that was answered. */
	readonly text: string;
	readonly build: string;
	readonly host: string;
	/** ms since the epoch, no later than the engine's reading of the clock in that run (#5). */
	readonly ranFrom: number;
	/** Day-bound (`isClockBound`): reused only on the local day of `ranFrom`. */
	readonly clock: boolean;
	/** As the engine sent it, the object itself; its `revision` and `timings` are never used. */
	readonly result: ScheduleResult;
}

/**
 * The text key of a request (ADR-0015 #3; module comment): 64 lowercase hex digits. Rejects
 * without `crypto.subtle`, where the cache is off.
 */
export type TextKeyFn = (request: Pick<ScheduleRequest, 'files' | 'entry'>) => Promise<string>;

/**
 * Whether a run of `files` that gave `result` read the clock (ADR-0015 #5), so its entry is
 * day-bound. True when any of these holds:
 * - `result.project` is null (parsing stopped before the header);
 * - `Date.parse(result.project.now)` lies between `floorHour(ranFrom)` and
 *   `floorHour(seenAt + 60 s)`, both included, in whole UTC hours (TaskJuggler's default `now` is
 *   the current UTC hour);
 * - a file of `files` refers to `${now}` or `${today}`, the optional call `${?now}` included
 *   (`/\$\{\s*\??(?:now|today)\b/`; review, 2026-12-17), which TaskJuggler sets from the clock as
 *   soon as the header is read, before any `now` line.
 *
 * `ranFrom` and `seenAt` are ms since the epoch: `seenAt` when the writer first saw the record,
 * `ranFrom` as `CachedSchedule.ranFrom`. A plan whose `now` line happens to fall in that window
 * is day-bound too, which only costs a run.
 */
export type IsClockBoundFn = (
	result: ScheduleResult,
	files: Readonly<Record<WorkspacePath, string>>,
	ranFrom: number,
	seenAt: number,
) => boolean;

/**
 * Whether entry `e` answers a request whose text key is `text`, at `now` (ms since the epoch),
 * under identity `id` (ADR-0015 #4, #5): `e.v` is 1, `e.text` equals `text`, and `e.build` and
 * `e.host` equal `id`'s. A day-bound entry (`e.clock`) also needs the clock not to have gone back
 * (`now >= e.ranFrom`) and the device's local calendar date of `e.ranFrom` to equal that of `now`,
 * both read in the device's current time zone: the first open of a new local day runs.
 */
export type ReusableFn = (
	e: CachedSchedule,
	id: CacheIdentity,
	text: string,
	now: number,
) => boolean;

export interface ScheduleCache {
	/**
	 * The stored result for exactly `request` under `plan` (ADR-0015 #8), or null: on a miss (no
	 * entry, or one that is not `reusable`), when the cache is off, for a request with `options`,
	 * `retain` or `fast`, on any error, and after `timeoutMs` (`LOOKUP_TIMEOUT_MS`, the database's
	 * opening included). Never rejects. It only reads: it never writes or refreshes an entry, so a
	 * read-only tab may call it. `Opening.cached` is this, bound to the plan's key.
	 */
	lookup(plan: CacheKey, request: ScheduleRequest): Promise<ScheduleResult | null>;
	/**
	 * Writes the runner's eligible records for `plan` until the returned stop is called (ADR-0015
	 * #9); "Who asks" in the module comment says who calls it (the owner tab only, for a stored
	 * plan). It subscribes to `runner` (which calls it at once with the current state).
	 * - **Eligible:** the state's `latest` record when it is not `cached` and its own `latest` is
	 *   true, while at write time its `workspaceVersion` is still `ws`'s version and the runner has
	 *   nothing `pending`; for a `sample:` key, version 0 only. Results with `ok: false` or errors
	 *   are written too: they are the engine's answer for that text. Failed runs have no record.
	 * - **When:** in an idle task 2 s after the last eligible record, with no newer one meanwhile; a
	 *   newer eligible record replaces a write that waits, also one that waits for the write in
	 *   flight: at most one write is in flight, and one per plan waits (review, 2026-12-17).
	 *   `pagehide` forces nothing: a missed write costs one run at the next open.
	 * - **The write:** in its own task, it checks the version again, takes the key from
	 *   `ws.texts()` without the baselines and `ws.snapshot().entry`, decides `clock` (`isClockBound`) with `ranFrom` and
	 *   `seenAt` (contract notes), and puts `{ v, text, build, host, ranFrom, clock, result }`.
	 * - **Limits:** before each write, the quota estimate: above 80% used, nothing is written and
	 *   every entry is deleted; a `QuotaExceededError` does the same, with no retry. Past
	 *   `maxEntries`, the entries with the oldest `ranFrom` are deleted.
	 * - **Stop:** unsubscribes and drops a write that waits; one in flight finishes.
	 */
	keep(plan: CacheKey, ws: Workspace, runner: ScheduleRunner): () => void;
	/**
	 * Deletes `plan`'s entry (a plan was removed, ADR-0015 #7). Best effort; never rejects. No
	 * write of this cache puts it back afterwards, one in flight included (plan ids are never used
	 * again; review, 2026-12-17).
	 */
	drop(plan: CacheKey): Promise<void>;
}

/** What `createScheduleCache` takes; the defaults are the browser's. */
export interface ScheduleCacheOptions {
	/** Default `globalThis.indexedDB`; without one the cache is off. */
	readonly factory?: IDBFactory;
	/** Default `{ build: BUILD.id, host: navigator.userAgent }`. */
	readonly identity?: CacheIdentity;
	/** Wall time in ms since the epoch; default `Date.now`. */
	readonly now?: () => number;
	/** Default `navigator.storage.estimate`; where there is none, writes go ahead. */
	readonly estimate?: () => Promise<StorageEstimate>;
	/** How long `lookup` waits, the database's opening included; default `LOOKUP_TIMEOUT_MS`. */
	readonly timeoutMs?: number;
	/** Default 20. */
	readonly maxEntries?: number;
}

/**
 * A cache on its own connection. T28b may add test seams to `ScheduleCacheOptions` (timers, the
 * address the off switch reads); the app passes none.
 */
export type CreateScheduleCacheFn = (o?: ScheduleCacheOptions) => ScheduleCache;

/** The page's one cache, made with the defaults on the first call (contract notes). */
export type SharedScheduleCacheFn = () => ScheduleCache;

const HOUR_MS = 3_600_000;
/** Clock skew between the threads (ADR-0015 #5). */
const PAD_MS = 60_000;
/** A write waits this long after the last eligible record (ADR-0015 #9). */
export const WRITE_DELAY_MS = 2000;
/** `lookup`'s own bound: the database's open limit, and a read after it (module comment). */
export const LOOKUP_TIMEOUT_MS = OPEN_TIMEOUT_MS + 500;
/** `${now}`, `${today}` and their optional calls `${?now}`, `${?today}` (ProjectFileScanner.rb). */
const NOW_MACRO = /\$\{\s*\??(?:now|today)\b/;

export const textKey: TextKeyFn = async ({ files, entry }) => {
	const pairs = Object.keys(files)
		.sort()
		.map((p) => [p, files[p]]);
	const bytes = new TextEncoder().encode(JSON.stringify([entry, pairs]));
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
};

const floorHour = (t: number): number => Math.floor(t / HOUR_MS) * HOUR_MS;

export const isClockBound: IsClockBoundFn = (result, files, ranFrom, seenAt) => {
	if (!result.project) return true;
	const now = Date.parse(result.project.now);
	// NaN is in no window: an unreadable `now` counts as the clock's (implementation notes).
	if (!(now < floorHour(ranFrom) || now > floorHour(seenAt + PAD_MS))) return true;
	return Object.values(files).some((t) => NOW_MACRO.test(t));
};

/** The device's local calendar date of `t`, in its time zone now. */
const localDay = (t: number): string => new Date(t).toDateString();

export const reusable: ReusableFn = (e, id, text, now) =>
	e.v === 1 &&
	e.text === text &&
	e.build === id.build &&
	e.host === id.host &&
	(e.clock === false ||
		(e.clock === true && now >= e.ranFrom && localDay(e.ranFrom) === localDay(now)));

/** The earliest moment the engine can have read the clock for record `r` (contract notes). */
function ranFromOf(r: RunRecord, seenAt: number): number {
	const t = r.timings;
	return t ? Math.min(t.sentAt, seenAt - t.roundTripMs - t.shownMs) - PAD_MS : seenAt - PAD_MS;
}

const OFF: ScheduleCache = {
	lookup: () => Promise.resolve(null),
	keep: () => () => undefined,
	drop: () => Promise.resolve(),
};

/** `fn` in an idle task, or in the next task where there are no idle callbacks (Safari, Node). */
function whenIdle(fn: () => void): () => void {
	if (typeof requestIdleCallback === 'function') {
		const h = requestIdleCallback(fn, { timeout: WRITE_DELAY_MS });
		return () => cancelIdleCallback(h);
	}
	const h = setTimeout(fn, 0);
	return () => clearTimeout(h);
}

export const createScheduleCache: CreateScheduleCacheFn = (o = {}) => {
	const factory = o.factory ?? globalThis.indexedDB;
	const id = o.identity ?? { build: BUILD.id, host: globalThis.navigator?.userAgent ?? '' };
	if (
		id.build === 'dev' ||
		!factory ||
		!globalThis.crypto?.subtle ||
		new URLSearchParams(globalThis.location?.search).get('schedule-cache') === 'off'
	) {
		return OFF;
	}
	const db = new ScheduleDb(factory);
	// The cache is made when a plan opens, while it is read: the lookup then finds the connection.
	db.warm();
	const now = o.now ?? Date.now;
	const storage = globalThis.navigator?.storage;
	const estimate = o.estimate ?? (storage?.estimate ? () => storage.estimate() : null);
	const max = o.maxEntries ?? 20;
	/** The write in flight; writes go one at a time. */
	let flight: Promise<void> | null = null;
	/** Per plan, the newest write that waits for it (`keep`). */
	const due = new Map<CacheKey, () => Promise<unknown>>();
	/** Plans dropped: never written again. */
	const dropped = new Set<CacheKey>();
	function pump(): void {
		const [next] = due;
		if (flight || !next) return;
		due.delete(next[0]);
		flight = next[1]()
			.catch(() => undefined)
			.then(() => {
				flight = null;
				pump();
			});
	}

	const clear = (): Promise<void> => db.clear().catch(() => undefined);

	async function write(
		plan: CacheKey,
		ws: Workspace,
		runner: ScheduleRunner,
		r: RunRecord,
		seenAt: number,
	) {
		const snap = ws.snapshot();
		if (runner.state.pending || snap.version !== r.workspaceVersion) return;
		const request = scheduleRequestOf(ws, 0);
		const ranFrom = ranFromOf(r, seenAt);
		const e: CachedSchedule = {
			v: 1,
			text: await textKey(request),
			build: id.build,
			host: id.host,
			ranFrom,
			clock: isClockBound(r.result, request.files, ranFrom, seenAt),
			result: r.result,
		};
		const q = await estimate?.().catch(() => null);
		if (q?.quota && (q.usage ?? 0) > 0.8 * q.quota) return clear();
		// A drop from here on deletes after this put: both wait for the same open, then start
		// their transactions in call order, which IndexedDB keeps.
		if (dropped.has(plan)) return;
		await db
			.put(plan, e, max)
			.catch((err: unknown) =>
				(err as { name?: unknown } | null)?.name === 'QuotaExceededError' ? clear() : undefined,
			);
	}

	return {
		lookup(plan, request) {
			if (request.options || request.retain || request.fast) return Promise.resolve(null);
			return new Promise((resolve) => {
				const timer = setTimeout(() => resolve(null), o.timeoutMs ?? LOOKUP_TIMEOUT_MS);
				const end = (r: ScheduleResult | null): void => {
					clearTimeout(timer);
					resolve(r);
				};
				Promise.all([textKey(request), db.get(plan)]).then(
					([text, e]) => {
						const c = e as CachedSchedule | null | undefined;
						const ok = typeof c === 'object' && c && typeof c.result === 'object' && c.result;
						end(ok && reusable(c, id, text, now()) ? c.result : null);
					},
					() => end(null),
				);
			});
		},

		keep(plan, ws, runner) {
			const sample = plan.startsWith('sample:');
			let seen: RunRecord | null = null;
			let cancel: (() => void) | null = null;
			let stopped = false;
			const off = runner.subscribe(({ latest: r }) => {
				if (!r || r === seen || r.cached || !r.latest || (sample && r.workspaceVersion !== 0))
					return;
				seen = r;
				const seenAt = now();
				cancel?.();
				const timer = setTimeout(() => {
					cancel = whenIdle(() => {
						cancel = null;
						due.set(plan, async () => stopped || write(plan, ws, runner, r, seenAt));
						pump();
					});
				}, WRITE_DELAY_MS);
				cancel = () => clearTimeout(timer);
			});
			return () => {
				stopped = true;
				off();
				cancel?.();
			};
		},

		drop(plan) {
			dropped.add(plan);
			due.delete(plan);
			return db.delete(plan).catch(() => undefined);
		},
	};
};

let shared: ScheduleCache | null = null;

export const scheduleCache: SharedScheduleCacheFn = () => (shared ??= createScheduleCache());
