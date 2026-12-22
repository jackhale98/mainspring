// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Keeping the open plan in this browser (phase-4.md 7.1, 9.4, 18.7; state/app-storage.ts): the part
 * of `AppState` that loads lazily, with the local store, the owner lock and autosave (12.1). It is
 * fetched the first time a plan has to be kept: on start when the last plan is a stored one or the
 * eviction marker is set, at the first change of a plan opened unstored (a sample), and when "New
 * plan…" or a stored plan opens. A visit that only reads a sample never fetches it.
 *
 * `AppState` keeps what the views read (`planKey`, `keep`, `readOnly`, ...) and opens plans; this
 * module finds and creates stored plans and keeps the open one (`Kept`): its autosave, its lock, and
 * the copy that the first change of a plan opened unstored stores whole ("Tutorial (copy)", 18.7).
 * It tells `AppState` what happened through `KeeperHost`.
 *
 * - **The copy's preferences** (ADR-0008 #3 amended): when the copy is stored, the preferences kept
 *   under the sample's key are copied under the copy's, once, as its defaults (`copyPlanPrefs`).
 * - **The lock** (lock.ts): a tab that asks for the plan gets it after this one has stored what
 *   autosave holds; then nothing more is stored here and `KeeperHost.lost` makes the tab read-only.
 *   The owner opens the plan with `own` (local-store.ts, the owner epoch): a save of this tab that
 *   arrives after another tab took the plan is refused with `not-owner`, which is a loss too.
 * - **Changes a loss leaves unstored** (T4 re-check N1): a save refused with `not-owner`, or
 *   changes autosave still held when the lock was lost (taken by force from a slow or frozen tab,
 *   or typed while the handover was storing), are reported as a failed save (`not-owner`) besides
 *   the loss, so the tab says that they were not kept and asks before they are dropped.
 * - **A damaged plan** (T4 review M2): a stored plan without files, or without its entry file, is
 *   not opened: `find` gives its lock back and rejects, and the app says it could not be opened.
 * - **The last schedule** (ADR-0015; storage/schedule-cache.ts, "Who asks"): `find` starts loading
 *   the cache's chunk while it reads the plan and gives the opening its lookup (`cached`), in a
 *   read-only tab too; `Kept` writes the plan's schedule while this tab holds the lock, under the
 *   plan's id (for a plan opened unstored, once its first save stored it), and stops when the
 *   plan closes or the lock goes; `remove` drops the entry.
 *
 * (About 410 lines: `Kept` owns the autosave, the lock and the cache's writer together, because
 * each one stops when the lock goes; splitting them would pass that state between modules.)
 */
import type { ScheduleRequest, ScheduleResult } from '../../engine/protocol';
import { strings } from '../strings';
import { createAutosave, type Autosave, type AutosaveState } from '../storage/autosave';
import { createLocalStore } from '../storage/local-store';
import { acquire, type HeldLock } from '../storage/lock';
import type {
	LocalStore,
	PendingWrite,
	StoredConflict,
	StoredPlan,
	SyncBase,
} from '../storage/store-types';
import { isWorkspaceId, StorageFailure, storageError } from '../storage/types';
import type { Location, WorkspaceId, WorkspacePath } from '../storage/types';
import type { ScheduleCache } from '../storage/schedule-cache';
import type { ScheduleRunner } from '../workspace/run-types';
import type { SampleWorkspace } from '../workspace/samples';
import type { Workspace } from '../workspace/workspace';
import type { PastVersion } from './plan-versions';
import type { ListedStorage } from './storage';

export type Acquire = (
	id: WorkspaceId,
	o?: { readonly steal?: boolean },
) => Promise<HeldLock | 'held-elsewhere'>;

export interface KeeperOptions {
	/** Default the IndexedDB store (local-store.ts). */
	readonly store?: LocalStore | undefined;
	/** Default Web Locks' (lock.ts). */
	readonly acquire?: Acquire | undefined;
	readonly prefs: ListedStorage | null;
	/**
	 * A stored plan's preference key (app-storage.ts `planKey`), given by the app so that this chunk
	 * shares no module with a first load but the ones it already has.
	 */
	readonly keyOf: (id: WorkspaceId) => string;
	/** The page's last-schedule cache; default its lazy chunk's `scheduleCache()`. */
	readonly schedules?: (() => Promise<ScheduleCache>) | undefined;
}

/** How a plan that opened unstored is stored on its first change. */
export interface Unstored {
	readonly name: string;
	/** What the chooser lists once it is stored. */
	readonly label: string;
	readonly from: StoredPlan['from'];
	/**
	 * Where it lives when not only in this browser (a folder opened while the store refused, T5
	 * review M1): its first save stores it there, with this base.
	 */
	readonly at?: MadeAt;
}

/** Where a plan made from a provider is stored: its location, and what was read as its base. */
export interface MadeAt {
	readonly location: Location;
	readonly base: SyncBase;
}

/** The files a plan was opened with that had bytes that are not UTF-8 (18.11). */
export function lossyOf(from: StoredPlan['from'], base: SyncBase | null): Set<WorkspacePath> {
	const lossy = new Set(base?.lossy);
	if ('opened' in from) for (const p of from.lossy ?? []) lossy.add(p);
	return lossy;
}

/**
 * Where an opened plan lives and what it was made from (T5): Save to… and Export read it. `lossy`
 * names the files that had bytes that are not UTF-8 when they were read (the base's, or
 * `from.lossy` for opened files, 18.11): their text holds replacement characters.
 */
export interface Where {
	readonly location: Location;
	readonly from: StoredPlan['from'] | null;
	readonly lossy: ReadonlySet<WorkspacePath>;
}

/** A plan about to open (`AppState`'s `#load`). */
export interface Opening {
	/** Its `planKey`: a sample's id, `new` (a new plan the store did not take), or `ws:<id>`. */
	readonly key: string;
	readonly label: string;
	readonly load: () => Promise<SampleWorkspace>;
	/** A stored plan's id and lock; a null lock opens it read-only (another tab has it). */
	readonly stored: { readonly id: WorkspaceId; readonly lock: HeldLock | null } | null;
	/** How a plan opened unstored is stored on its first change. */
	readonly unstored: Unstored | null;
	/** Made with "New plan…" just now: it opens on the Gantt (ADR-0013). */
	readonly fresh?: boolean;
	/** Reopened from the store: an empty undo says why. */
	readonly restored?: boolean;
	/** When the store last wrote a reopened plan (ms since the epoch): "last kept" until this tab saves. */
	readonly keptAt?: number;
	/** Opened because the last plan could not be: it does not become the last plan (T4 review H2). */
	readonly fallback?: boolean;
	/** A past version of a plan (T42): read only, unstored, under the plan's preference key. */
	readonly past?: PastVersion;
	/** Where it lives (T5); default: only in this browser, from nothing known, nothing lossy. */
	readonly where?: Where;
	/**
	 * A stored plan at a provider: its base, queue and waiting conflict as stored, for its sync
	 * controller (T7). Absent for a plan only in this browser.
	 */
	readonly sync?: StoredSync;
	/**
	 * Its first save stores every file whole (Save to…, T5: the workspace stays open, and what was
	 * typed while the plan moved is kept too).
	 */
	readonly all?: boolean;
	/**
	 * The last-schedule cache's answer for its start run (ADR-0015 #2, #8): `#load` passes it to the
	 * runner as `ScheduleRunnerOptions.first`, whose contract it keeps. Set by `find` for a stored
	 * plan, read-only ones included (`lookup` under its `WorkspaceId`; the cache chunk starts loading
	 * while the plan is read), and by `sampleOpening` (app.svelte.ts) for a sample (`sample:<id>`;
	 * storage/schedule-cache.ts, "Who asks"). Absent for a plan `create` just stored (its new id has
	 * no entry) and for a plan opened unstored that is not a sample (`new`).
	 */
	readonly cached?: (request: ScheduleRequest) => Promise<ScheduleResult | null>;
}

/** What a stored plan's sync controller starts from (T7; store-types.ts `OpenedPlan`). */
export interface StoredSync {
	readonly base: SyncBase;
	readonly queue: readonly PendingWrite[];
	readonly conflict: StoredConflict | null;
}

/** What the keeper tells `AppState` about the plan it keeps (`k`). */
export interface KeeperHost {
	/** An autosave finished or failed; `not-owner` when another tab took the plan first (N1). */
	saved(k: Kept, st: AutosaveState): void;
	/** The plan that opened unstored is stored now, as `id` (preference key `key`), listed as `label`. */
	stored(k: Kept, id: WorkspaceId, key: string, label: string): void;
	/** Another tab took the plan ("Open here instead"); nothing is stored here any more. */
	lost(k: Kept): void;
}

/** One open plan being kept. */
export interface Kept {
	/** Stores what autosave holds; resolves once that is stored or has failed. */
	flush(): Promise<void>;
	/** The plan closes: what is left is stored, then the lock is given up. */
	end(): void;
	/** Read-only from now on: nothing more is stored. */
	stop(): void;
}

const BROWSER: Location = { kind: 'browser' };
const NOT_OWNER = storageError('not-owner', 'taken');

/**
 * Copies every preference of plan `from` (`mainspring.<what>.<from>`) to plan `to`, keeping any that
 * `to` has already (module comment).
 */
export function copyPlanPrefs(storage: ListedStorage | null, from: string, to: string): void {
	const end = `.${from}`;
	try {
		if (!storage) return;
		const keys: string[] = [];
		for (let i = 0; i < storage.length; i++) {
			const k = storage.key(i);
			if (k?.startsWith('mainspring.') && k.endsWith(end)) keys.push(k);
		}
		for (const k of keys) {
			const into = k.slice(0, -from.length) + to;
			const v = storage.getItem(k);
			if (v !== null && storage.getItem(into) === null) storage.setItem(into, v);
		}
	} catch {
		// Blocked storage: the copy starts from the defaults.
	}
}

export class PlanKeeper {
	readonly #host: KeeperHost;
	readonly #store: LocalStore;
	readonly #acquire: Acquire;
	readonly #prefs: ListedStorage | null;
	readonly #keyOf: (id: WorkspaceId) => string;
	readonly #schedules: () => Promise<ScheduleCache>;

	constructor(host: KeeperHost, o: KeeperOptions) {
		this.#host = host;
		this.#store = o.store ?? createLocalStore();
		this.#acquire = o.acquire ?? acquire;
		this.#prefs = o.prefs;
		this.#keyOf = o.keyOf;
		this.#schedules =
			o.schedules ?? (() => import('../storage/schedule-cache').then((m) => m.scheduleCache()));
	}

	/**
	 * The stored plan `id` as it opens, with its lock, taken from another tab when `steal`; a null
	 * lock when another tab has it (it opens read-only). Null when there is no such plan. Rejects
	 * with the store's `StorageFailure`.
	 */
	async find(id: string, steal: boolean): Promise<Opening | null> {
		if (!isWorkspaceId(id)) return null;
		// Loads while the plan is read; a chunk that cannot load is a miss.
		const cache = this.#schedules().catch(() => null);
		const l = await this.#acquire(id, steal ? { steal } : undefined);
		const lock = l === 'held-elsewhere' ? null : l;
		try {
			const opened = await this.#store.open(id, { own: lock !== null });
			if (!opened) {
				lock?.release();
				return null;
			}
			const { plan } = opened;
			if (!opened.files.has(plan.entry)) {
				throw new StorageFailure(storageError('server', 'damaged: no entry file'));
			}
			const seed = { entry: plan.entry, files: Object.fromEntries(opened.files) };
			const lossy = lossyOf(plan.from, opened.base);
			return {
				key: this.#keyOf(id),
				label: 'newPlan' in plan.from ? strings.newPlan.listed(plan.name) : plan.name,
				load: () => Promise.resolve(seed),
				stored: { id, lock },
				unstored: null,
				restored: true,
				keptAt: plan.updatedAt,
				where: { location: plan.location, from: plan.from, lossy },
				cached: async (r) => (await cache)?.lookup(id, r) ?? null,
				...(opened.base && plan.location.kind !== 'browser'
					? { sync: { base: opened.base, queue: opened.queue, conflict: opened.conflict } }
					: {}),
			};
		} catch (e) {
			lock?.release();
			throw e;
		}
	}

	/**
	 * Stores a new plan with its lock, and how it opens: "New plan…" (18.7, opens on the Gantt),
	 * opened files, or a folder (T5: at `at.location`, with its sync base and the files it read
	 * lossy).
	 */
	async create(p: Unstored, seed: SampleWorkspace, at: MadeAt | null = null): Promise<Opening> {
		const id = await this.#store.create(
			{ name: p.name, entry: seed.entry, location: at?.location ?? BROWSER, from: p.from },
			new Map(Object.entries(seed.files)),
			at?.base ?? null,
		);
		const l = await this.#acquire(id);
		const lossy = lossyOf(p.from, at?.base ?? null);
		return {
			key: this.#keyOf(id),
			label: p.label,
			load: () => Promise.resolve(seed),
			stored: { id, lock: l === 'held-elsewhere' ? null : l },
			unstored: null,
			fresh: 'newPlan' in p.from,
			where: { location: at?.location ?? BROWSER, from: p.from, lossy },
			...(at ? { sync: { base: at.base, queue: [], conflict: null } } : {}),
		};
	}

	/** The local store (the sync controller writes the base, the queue and conflicts, T7). */
	get store(): LocalStore {
		return this.#store;
	}

	/** Deletes a stored plan and all its records (Save to… moved it elsewhere, T5), and its last schedule. */
	async remove(id: WorkspaceId): Promise<void> {
		await this.#store.remove(id);
		await this.#schedules().then(
			(c) => c.drop(id),
			() => undefined,
		);
	}

	/** The plans kept in this browser, most recently changed first (the chooser lists them). */
	plans(): Promise<readonly StoredPlan[]> {
		return this.#store.plans();
	}

	/** True once when the browser cleared the plans it kept (9.4). */
	cleared(): Promise<boolean> {
		return this.#store.cleared();
	}

	/**
	 * Keeps the open plan: a stored one by `id`, with its `lock`; one that opened unstored (`id`
	 * null) is stored whole by its first save, as `unstored` says, and so is every file of one that
	 * `all` names (Opening `all`). `key` is its preference key now. `runner` is the plan's: its
	 * schedule is written to the last-schedule cache while the lock is held (module comment).
	 */
	keep(
		ws: Workspace,
		id: WorkspaceId | null,
		lock: HeldLock | null,
		unstored: Unstored | null,
		key: string,
		all = false,
		runner: ScheduleRunner | null = null,
	): Kept {
		let sid = id;
		let held = lock;
		let unwrite: (() => void) | null = null;
		let ended = false;
		const write = (plan: WorkspaceId): void => {
			if (runner && held)
				void this.#schedules().then(
					(c) => void (ended || (unwrite = c.keep(plan, ws, runner))),
					() => undefined,
				);
		};
		const halt = (): void => {
			ended = true;
			unwrite?.();
		};
		const k: Kept = {
			flush: () => saves.flush(),
			end: () => {
				halt();
				void saves.flush().then(() => {
					saves.dispose();
					held?.release();
				});
			},
			stop: () => {
				halt();
				saves.dispose();
			},
		};
		const saves = createAutosave({
			workspace: ws,
			// Unstored: the first save is the whole plan.
			all: all || sid === null,
			save: async (files, snap) => {
				if (sid !== null) return this.#store.saveFiles(sid, files, snap.version);
				if (!unstored) return;
				const at = unstored.at;
				const made = await this.#store.create(
					{
						name: unstored.name,
						entry: snap.entry,
						location: at?.location ?? BROWSER,
						from: unstored.from,
					},
					files,
					at?.base ?? null,
				);
				sid = made;
				const l = await this.#acquire(made);
				held = l === 'held-elsewhere' ? null : l;
				if (held) this.#hold(k, held, saves);
				write(made);
				const to = this.#keyOf(made);
				copyPlanPrefs(this.#prefs, key, to);
				this.#host.stored(k, made, to, unstored.label);
			},
			onState: (st) => {
				this.#host.saved(k, st);
				// Another tab owns the plan now (it took it first): this tab only reads it, and the
				// refused changes stay on screen (module comment).
				if (st.kind === 'failed' && st.error.kind === 'not-owner') {
					k.stop();
					held?.release();
					this.#host.lost(k);
				}
			},
		});
		if (held) this.#hold(k, held, saves);
		if (sid !== null) write(sid);
		return k;
	}

	#hold(k: Kept, lock: HeldLock, saves: Autosave): void {
		lock.onAsked(() => k.flush());
		void lock.lost.then(async () => {
			k.stop();
			this.#host.lost(k);
			// A save in flight settles (no new one starts); what is left was not stored (N1).
			await saves.flush();
			if (saves.pending) this.#host.saved(k, { kind: 'failed', error: NOT_OWNER });
		});
	}
}
