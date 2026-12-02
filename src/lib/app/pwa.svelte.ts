// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The page's side of the PWA, `app.pwa` (phase-4.md 6.6, 9.1, 9.2, 9.4; ADR-0020 #4 to #6;
 * ADR-0012 #6; contract in src/pwa/messages.ts). This class is all a first load holds: the state,
 * the install prompt (Chromium's `beforeinstallprompt` can come before anything else loads, so it
 * is kept from the start) and `start()`. Registering the service worker, its messages, the update
 * flow, the persistence request and the quota are pwa-register.ts, a chunk fetched in an idle task
 * after the first schedule result (`start`), so a first open is not slowed (12.2), or when a
 * method needs it first.
 *
 * - **Offline.** `offlineReady` once the service worker says both caches are complete ("Ready to
 *   work offline"). `supported` is false where no service worker can run (a dev server, an origin
 *   that is not secure, a browser without them): nothing registers and nothing is offered.
 * - **Update.** `updateWaiting` while a new worker waits (or a newer one took this page over):
 *   AppUpdates shows "New version · Reload", and its Reload calls `activateUpdate`.
 * - **Install.** `installable` while Chromium's prompt is kept; `install()` shows it (in a tap).
 *   `installed` when running as an installed app. iOS has no prompt: Settings shows the steps
 *   (T17). Nothing prompts by itself (18.21).
 * - **Persistence** (9.4). `persisted` is `navigator.storage.persisted()`. `planKept()` asks for
 *   persistence when a plan is kept here, but never on a first visit (Firefox shows a prompt): only
 *   when plans were already kept on an earlier visit (the eviction marker, storage/marker.ts, was
 *   set when this page started), and once per browser; an install asks too. Usage and quota
 *   for Settings are read there (state/settings.svelte.ts), not in a first load.
 */
import { INITIAL_PWA_STATE, type PwaState } from '../../pwa/messages';
import { MARKER_KEY } from '../storage/marker';
import { readPref, type PrefStorage } from '../state/storage';

/** The install hint's preference: 'done' once it was ended (T17). */
export const INSTALL_HINT_KEY = 'mainspring.install-hint';
import type { ActivateOptions, ActivateResult, PwaWorker } from './pwa-register';

/** Chromium's install prompt event (not in the DOM types). */
export interface InstallPromptEvent extends Event {
	prompt(): Promise<void>;
	readonly userChoice: Promise<{ readonly outcome: 'accepted' | 'dismissed' }>;
}

export interface AppPwaOptions {
	/** This build's id (ADR-0012); a dev server ('dev') has no service worker. */
	readonly build: string;
	/** Where the eviction marker and the "persistence asked" note are; default `localStorage`. */
	readonly prefs: PrefStorage | null;
	/** The window the install events come to; null in tests without one. */
	readonly win?: Pick<Window, 'addEventListener' | 'removeEventListener' | 'matchMedia'> | null;
	/** Loads the registration chunk; default `import('./pwa-register')`. */
	readonly load?: () => Promise<typeof import('./pwa-register')>;
	/** Stores what autosave holds; called right before the update's reload (review L2). */
	readonly flush?: () => Promise<unknown>;
	/**
	 * Asked right before the update's reload, after the wait for the new worker; false keeps the page.
	 * `answered` is what the person confirmed before this Reload (`activateUpdate`), or null.
	 */
	readonly ask?: (answered: string | null) => boolean;
}

/** Runs `f` when the main thread is idle (Safari has no `requestIdleCallback`). */
function idle(f: () => void): void {
	if (typeof requestIdleCallback === 'function') requestIdleCallback(f, { timeout: 2_000 });
	else setTimeout(f, 0);
}

export class AppPwa implements PwaState {
	offlineReady = $state(INITIAL_PWA_STATE.offlineReady);
	updateWaiting = $state(INITIAL_PWA_STATE.updateWaiting);
	installable = $state(INITIAL_PWA_STATE.installable);
	installed = $state(INITIAL_PWA_STATE.installed);
	persisted = $state<boolean | null>(INITIAL_PWA_STATE.persisted);
	/** The first install failed: offline is not available yet, and is tried again (review L5). */
	offlineFailed = $state(false);
	/**
	 * A service worker can run here (module comment); false too once the browser refused to
	 * register it (blocked, or a private window that allows none).
	 */
	supported = $state(false);
	/** Plans were kept here before this page started: not a first visit (9.4). */
	readonly returning: boolean;
	/** The install hint was ended on this device (T17; the preference is written in its chunk). */
	readonly hintDone: boolean;
	readonly build: string;
	readonly prefs: PrefStorage | null;
	#prompt: InstallPromptEvent | null = null;
	#worker: Promise<PwaWorker> | null = null;
	/** `start` was called (the first schedule result is in): the chunk may load. */
	started = $state(false);
	/** A plan was kept on a later visit: persistence is asked for once the chunk is here. */
	#kept = false;
	/** `checkForUpdate` came before `start`: it runs with it (review L3). */
	#updateAsked = false;
	readonly #o: AppPwaOptions;
	readonly #win: AppPwaOptions['win'];

	constructor(o: AppPwaOptions) {
		this.#o = o;
		this.build = o.build;
		this.prefs = o.prefs;
		this.returning = readPref(o.prefs, MARKER_KEY) === '1';
		this.hintDone = readPref(o.prefs, INSTALL_HINT_KEY) === 'done';
		const nav = globalThis.navigator as Navigator | undefined;
		this.supported =
			o.build !== 'dev' && globalThis.isSecureContext === true && !!nav && 'serviceWorker' in nav;
		const win = (this.#win = o.win === undefined ? (globalThis.window ?? null) : o.win);
		this.installed =
			win?.matchMedia?.('(display-mode: standalone)').matches === true ||
			(nav as { standalone?: boolean } | undefined)?.standalone === true;
		win?.addEventListener('beforeinstallprompt', this.#onPrompt);
		win?.addEventListener('appinstalled', this.#onInstalled);
	}

	readonly #onPrompt = (e: Event): void => {
		// Kept for "Install app"; the browser's own banner is not shown (18.21).
		e.preventDefault();
		this.#prompt = e as InstallPromptEvent;
		this.installable = true;
	};

	readonly #onInstalled = (): void => {
		this.#prompt = null;
		this.installable = false;
		this.installed = true;
		this.#use((w) => w.persist(true));
	};

	/** After the first schedule result: registers in an idle task (12.2). Once. */
	start(): void {
		if (this.started) return;
		this.started = true;
		idle(() =>
			this.#use((w) => {
				if (this.#kept) void w.persist(false);
				if (this.#updateAsked) w.update();
			}),
		);
	}

	/**
	 * The install hint's chunk may load (T17 review): a returning visit, after the first result (as
	 * the rest of a returning visit's chunks, `start`), not installed, and the hint not ended.
	 */
	get hintMay(): boolean {
		return this.started && this.returning && !this.installed && !this.hintDone;
	}

	/** Shows Chromium's install prompt; call it in a tap. */
	async install(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
		const p = this.#prompt;
		if (!p) return 'unavailable';
		this.#prompt = null;
		this.installable = false;
		await p.prompt();
		return (await p.userChoice).outcome;
	}

	/**
	 * A plan is kept in this browser: ask for persistence if it is time (module comment), and not
	 * before `start`, so a returning visit's restore does not bring the chunk ahead of the first result.
	 */
	planKept(): void {
		if (!this.returning) return;
		this.#kept = true;
		if (this.started) this.#use((w) => w.persist(false));
	}

	/**
	 * The version check found a newer build, or a failed install should be tried again: the browser
	 * looks for the service worker now, or once `start` has run (9.1: not before the first result).
	 */
	checkForUpdate(): void {
		if (!this.supported) return;
		if (this.started) this.#use((w) => w.update());
		else this.#updateAsked = true;
	}

	/**
	 * Reloads onto the newer build through the service worker (ADR-0012 #6): `reloading` when the
	 * worker reloads the page, `plain` when the caller should reload plainly (no worker runs, or the
	 * network just gave the page), `kept` when nothing newer can come now (offline): the page stays.
	 */
	async activateUpdate(o: ActivateOptions): Promise<ActivateResult> {
		this.#answered = o.answered ?? null;
		if (!this.supported) return 'plain';
		return (await this.#load()).activate(o);
	}

	/** Stores what autosave holds (the reload's last step, review L2). */
	flush(): Promise<unknown> {
		return this.#o.flush?.() ?? Promise.resolve();
	}

	#answered: string | null = null;

	/**
	 * Whether the reload may go ahead now: asked once more after the wait (re-review nit), unless
	 * the question is the one the person just confirmed.
	 */
	readonly ask = (): boolean => this.#o.ask?.(this.#answered) ?? true;

	dispose(): void {
		this.#win?.removeEventListener('beforeinstallprompt', this.#onPrompt);
		this.#win?.removeEventListener('appinstalled', this.#onInstalled);
		void this.#worker?.then(
			(w) => w.dispose(),
			() => undefined,
		);
	}

	/** Runs `f` on the registration chunk once it is here; a chunk that failed to load is tried again next time. */
	#use(f: (w: PwaWorker) => unknown): void {
		this.#load().then(f, () => undefined);
	}

	#load(): Promise<PwaWorker> {
		this.#worker ??= (this.#o.load ?? (() => import('./pwa-register')))().then(
			(m) => m.startPwa(this),
			(e: unknown) => {
				this.#worker = null;
				throw e;
			},
		);
		return this.#worker;
	}
}
