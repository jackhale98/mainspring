// SPDX-License-Identifier: GPL-2.0-or-later
// Whether a newer build is deployed, for the status strip and the engine popover (ADR-0012). The
// service worker's update drives the same "New version · Reload" (ADR-0012 #6 and its amendment):
// a waiting worker makes `status` 'available', a newer build found by the version check makes the
// browser look for its worker, and Reload goes through the worker when one waits (`worker`,
// lib/app/pwa.svelte.ts). Reload asks first only for what `reloadQuestion` names.
import { BUILD } from '../app/build';
import type { ReloadQuestion } from '../app/reload-question';
import { strings } from '../strings';
import {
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
	/** The version check found a newer build: the browser looks for its service worker now. */
	checkForUpdate(): void;
	/** Reloads through the service worker; false when the caller should reload plainly. */
	activateUpdate(newer: boolean): Promise<boolean>;
}

export interface AppUpdatesOptions {
	readonly build?: BuildInfo;
	readonly url: string;
	readonly fetch?: Fetch;
	readonly visibility?: WatchOptions['visibility'];
	readonly location?: Pick<Location, 'href' | 'reload'>;
	readonly firstDelayMs?: number;
	readonly worker?: UpdateWorker;
}

const QUESTIONS: Record<ReloadQuestion, string> = {
	unsaved: strings.update.confirmReload,
	saving: strings.update.confirmSaving,
	conflict: strings.update.confirmConflict,
};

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
	get offline(): 'ready' | 'preparing' | null {
		const w = this.#worker;
		return !w?.supported ? null : w.offlineReady ? 'ready' : 'preparing';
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
			const r = (await this.#watch?.check()) ?? 'unknown';
			this.#result(r);
			return this.status;
		} finally {
			this.checking = false;
		}
	}

	#result(r: CheckResult): void {
		if (r === 'available' && this.#checked !== 'available') this.#worker?.checkForUpdate();
		this.#checked = r;
	}

	/**
	 * Reloads onto the newest build: through the service worker when one waits, else plainly with
	 * the page fetched past the HTTP cache. With a `question`, `confirm` is asked first, and a "no"
	 * keeps the page. Returns whether it reloaded.
	 */
	async reload(
		question: ReloadQuestion | null,
		confirm: (q: ReloadQuestion) => boolean,
	): Promise<boolean> {
		if (question !== null && !confirm(question)) return false;
		if (await this.#worker?.activateUpdate(this.#checked === 'available')) return true;
		await reloadToLatest(this.#opts.location ?? globalThis.location, this.#fetch);
		return true;
	}

	/** `reload` with the app's own question; every Reload button calls this. */
	reloadAsking(question: ReloadQuestion | null): Promise<boolean> {
		return this.reload(question, (q) => globalThis.confirm(QUESTIONS[q]));
	}
}
