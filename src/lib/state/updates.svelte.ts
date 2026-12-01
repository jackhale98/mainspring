// SPDX-License-Identifier: GPL-2.0-or-later
// Whether a newer build is deployed, for the status strip and the engine popover (ADR-0012). The
// service worker's update drives the same "New version · Reload" (ADR-0012 #6 and its amendment):
// a waiting worker makes `status` 'available', a newer build found by the version check makes the
// browser look for its worker, and Reload goes through the worker when one waits (`worker`,
// lib/app/pwa.svelte.ts). Reload asks first only for what `reloadQuestion` names.
import { BUILD } from '../app/build';
import type { ActivateOptions, ActivateResult } from '../app/pwa-register';
import { reloadQuestionText, type ReloadQuestion } from '../app/reload-question';
import { strings } from '../strings';
import {
	pageReachable,
	reloadToLatest,
	watchForUpdates,
	type BuildInfo,
	type CheckResult,
	type WatchOptions,
} from '../app/update-check';

type Fetch = WatchOptions['fetch'];

/** The service worker's side of an update (`app.pwa`). */
export interface UpdateWorker {
	/** A new service worker waits, or a newer one took this page over. */
	readonly updateWaiting: boolean;
	/** A service worker can run here; `offlineReady` once it has cached the app and the engine. */
	readonly supported: boolean;
	readonly offlineReady: boolean;
	/** The first install failed: offline is not available yet (review L5). */
	readonly offlineFailed: boolean;
	/** The browser looks for the service worker again (a newer build, or a failed install). */
	checkForUpdate(): void;
	/** Reloads through the service worker (pwa-register.ts `ActivateResult`). */
	activateUpdate(o: ActivateOptions): Promise<ActivateResult>;
	/** Stores what autosave holds, right before a reload (review L2). */
	flush(): Promise<unknown>;
}

export interface AppUpdatesOptions {
	readonly build?: BuildInfo;
	readonly url: string;
	readonly fetch?: Fetch;
	readonly visibility?: WatchOptions['visibility'];
	readonly location?: Pick<Location, 'href' | 'reload'>;
	readonly firstDelayMs?: number;
	readonly worker?: UpdateWorker;
	/** Says a sentence in the app's message line (the edit toasts'), e.g. why Reload did nothing. */
	readonly say?: (message: string) => void;
}

export class AppUpdates {
	checking = $state(false);
	readonly build: BuildInfo;
	readonly #opts: AppUpdatesOptions;
	readonly #fetch: Fetch;
	readonly #worker: UpdateWorker | undefined;
	#watch: ReturnType<typeof watchForUpdates> | null = null;
	/** What the version check said last. */
	#checked = $state<CheckResult>('unknown');

	constructor(opts: AppUpdatesOptions) {
		this.#opts = opts;
		this.build = opts.build ?? BUILD;
		this.#fetch = opts.fetch ?? ((url, init) => globalThis.fetch(url, init));
		this.#worker = opts.worker;
	}

	/**
	 * 'available' once a newer build is deployed or its service worker waits; 'current' when checked
	 * and up to date.
	 */
	get status(): CheckResult {
		return this.#worker?.updateWaiting ? 'available' : this.#checked;
	}

	/** The popover's offline line: null where nothing can work offline. */
	get offline(): 'ready' | 'preparing' | 'failed' | null {
		const w = this.#worker;
		if (!w?.supported) return null;
		return w.offlineReady ? 'ready' : w.offlineFailed ? 'failed' : 'preparing';
	}

	start(): void {
		this.#watch ??= watchForUpdates({
			current: this.build,
			url: this.#opts.url,
			fetch: this.#fetch,
			visibility: this.#opts.visibility,
			firstDelayMs: this.#opts.firstDelayMs,
			onResult: (r) => this.#result(r),
		});
	}

	stop(): void {
		this.#watch?.stop();
		this.#watch = null;
	}

	/** Asks now (the popover's "Check for updates"). */
	async checkNow(): Promise<CheckResult> {
		this.start();
		this.checking = true;
		try {
			// The check reports its result through `onResult` (#result).
			await this.#watch?.check();
			return this.status;
		} finally {
			this.checking = false;
		}
	}

	#result(r: CheckResult): void {
		const w = this.#worker;
		// A newer build: its worker is looked for. A failed install is tried again (review L5).
		if ((r === 'available' && this.#checked !== 'available') || w?.offlineFailed) {
			w?.checkForUpdate();
		}
		this.#checked = r;
	}

	/**
	 * Reloads onto the newest build: through the service worker when one waits, else plainly with
	 * the page fetched past the HTTP cache. With a `question`, `confirm` is asked first, and a "no"
	 * keeps the page. When nothing newer can come now (offline, no worker waiting; review B1) the
	 * page stays and still offers the reload. Returns whether it reloaded.
	 */
	async reload(
		question: ReloadQuestion | null,
		confirm: (q: ReloadQuestion) => boolean,
	): Promise<boolean> {
		if (question !== null && !confirm(question)) return false;
		const loc = this.#opts.location ?? globalThis.location;
		const w = this.#worker;
		const r = w
			? await w.activateUpdate({
					newer: this.#checked === 'available',
					reachable: () => pageReachable(loc.href, this.#fetch),
					answered: question,
				})
			: 'plain';
		if (r === 'reloading') return true;
		if (r === 'kept') {
			this.#opts.say?.(strings.update.offlineLater);
			return false;
		}
		await w?.flush();
		await reloadToLatest(loc, this.#fetch);
		return true;
	}

	/** `reload` with the app's own question; every Reload button calls this. */
	reloadAsking(question: ReloadQuestion | null): Promise<boolean> {
		return this.reload(question, (q) => globalThis.confirm(reloadQuestionText(q)));
	}
}
