// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The service worker's registration and what follows it (phase-4.md 9.1, 9.4; ADR-0012 #6;
 * ADR-0020 #4, #6), a lazy chunk: pwa.svelte.ts loads it in an idle task after the first schedule
 * result, or when a method of `app.pwa` needs it first.
 *
 * - Registers `<base>sw.js` with scope `<base>` (ADR-0006), where a service worker can run.
 * - Listens to the service worker's `status` (messages.ts) for `offlineReady`, and asks for it once
 *   registered and whenever the controller changes.
 * - Feeds the update flow (pwa-update.ts) with the registration's events and carries out its
 *   effects: `skip-waiting` to the waiting worker, a reload on `controllerchange` (or after
 *   `TAKEOVER_MS`), each after one more store of what autosave holds. For a newer build with no
 *   worker waiting, it unregisters only when the network just gave the page, so the caller's plain
 *   reload reaches the newer build; offline the app and its worker stay (review B1).
 * - Tells the worker this page's build with `status`; a worker of another build makes the page
 *   stale, which offers the reload (review M1).
 * - A first install that failed says so (`offlineFailed`), and `update` tries the registration
 *   again (review L5).
 * - Reads `navigator.storage.persisted()`, and asks `persist()` when pwa.svelte.ts says it is time:
 *   once per browser after a plan is kept on a later visit, and again after an install.
 */
import { isFromServiceWorker, type ToServiceWorker } from '../../pwa/messages';
import { sitePath } from '../site-path';
import { readPref, writePref, type PrefStorage } from '../state/storage';
import { updatePending, updateStep, type UpdateEvent, type UpdatePhase } from './pwa-update';

/** Set once persistence was asked for after a kept plan, so Firefox's prompt comes at most once. */
export const PERSIST_ASKED_KEY = 'mainspring.persist-asked';
/** How long Reload waits for the new worker to take over before it reloads anyway. */
export const TAKEOVER_MS = 5_000;
/**
 * How long Reload waits for the registration it needs to look at; a registration that never
 * settles (a browser that blocks service workers) must not keep the page from reloading.
 */
export const REGISTRATION_WAIT_MS = 3_000;
/** How long the reload waits for autosave's store before it goes ahead. */
export const FLUSH_WAIT_MS = 2_000;

/** What pwa.svelte.ts calls once this chunk is here. */
export interface PwaWorker {
	/** Asks the browser to look for a new service worker (the version check found a newer build). */
	update(): void;
	/** The update's Reload (pwa.svelte.ts `activateUpdate`): what became of it. */
	activate(o: ActivateOptions): Promise<ActivateResult>;
	/** Asks for persistent storage, if it is time (module comment); `installed` after an install. */
	persist(installed: boolean): Promise<void>;
	dispose(): void;
}

/**
 * What the update's Reload came to: `reloading` (through the service worker, which reloads the
 * page itself), `plain` (the caller reloads past the HTTP cache), or `kept` (nothing newer can
 * come now, offline or unreachable: the page stays and still offers the reload).
 */
export type ActivateResult = 'reloading' | 'plain' | 'kept';

export interface ActivateOptions {
	/** The version check found a newer build deployed. */
	readonly newer: boolean;
	/** Fetches the page from the network past every cache: whether that worked, just now. */
	readonly reachable: () => Promise<boolean>;
	/**
	 * What the person already confirmed before this Reload (reload-question.ts), so the question
	 * asked again after the wait is not the same one twice (pwa.svelte.ts `ask`). Not read here.
	 */
	readonly answered?: string | null;
}

/** The state this chunk writes (an `AppPwa`). */
export interface PwaHost {
	offlineReady: boolean;
	updateWaiting: boolean;
	persisted: boolean | null;
	/** The first install failed: "Not available offline yet" (L5). */
	offlineFailed: boolean;
	/** This page's build (ADR-0012): told to the worker, and compared with its build (M1). */
	readonly build: string;
	/** Stores what autosave holds; called right before the update's reload (L2). */
	readonly flush?: (() => Promise<unknown>) | undefined;
	/**
	 * Asked once more right before the reload, after the wait for the new worker: false keeps the
	 * page (a save began meanwhile, and the user said no).
	 */
	readonly ask?: (() => boolean) | undefined;
	/** Set false here when the browser refuses the registration. */
	supported: boolean;
	readonly prefs: PrefStorage | null;
}

/** The browser, as this chunk uses it (tests pass fakes). */
export interface PwaEnv {
	readonly container: ServiceWorkerContainer | null;
	readonly storage: Pick<StorageManager, 'persist' | 'persisted'> | null;
	readonly reload: () => void;
	readonly setTimeout: (f: () => void, ms: number) => unknown;
	readonly clearTimeout: (id: unknown) => void;
}

function browserEnv(): PwaEnv {
	const nav = globalThis.navigator;
	return {
		container: nav?.serviceWorker ?? null,
		storage: nav?.storage ?? null,
		reload: () => globalThis.location.reload(),
		setTimeout: (f, ms) => globalThis.setTimeout(f, ms),
		clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
	};
}

function post(to: ServiceWorker | null | undefined, m: ToServiceWorker): void {
	to?.postMessage(m);
}

export function startPwa(host: PwaHost, env: PwaEnv = browserEnv()): PwaWorker {
	const c = host.supported ? env.container : null;
	let phase: UpdatePhase = 'current';
	let had = !!c?.controller;
	let reg: ServiceWorkerRegistration | null = null;
	let timer: unknown = null;
	const offs: (() => void)[] = [];
	const on = (t: EventTarget, type: string, f: (e: Event) => void): void => {
		t.addEventListener(type, f);
		offs.push(() => t.removeEventListener(type, f));
	};

	/**
	 * Stores what autosave holds, asks once more, then reloads; a store that hangs does not keep the
	 * page (L2). A "no" leaves the page stale: it still offers the reload.
	 */
	const reload = (): void => {
		let done = false;
		const go = (): void => {
			if (done) return;
			done = true;
			if (host.ask && !host.ask()) step({ type: 'declined' });
			else env.reload();
		};
		env.setTimeout(go, FLUSH_WAIT_MS);
		Promise.resolve(host.flush?.()).then(go, go);
	};
	const step = (e: UpdateEvent): void => {
		const s = updateStep(phase, e);
		phase = s.phase;
		host.updateWaiting = updatePending(phase);
		if (s.effect === 'skip-waiting') {
			post(reg?.waiting, { type: 'skip-waiting' });
			timer = env.setTimeout(() => step({ type: 'timeout' }), TAKEOVER_MS);
		} else if (s.effect === 'reload') {
			env.clearTimeout(timer);
			reload();
		}
	};
	const ask = (): void => post(c?.controller ?? reg?.active, { type: 'status', build: host.build });
	/** Follows an installing or waiting worker until it waits, or goes away. */
	const follow = (w: ServiceWorker | null): void => {
		if (!w) return;
		let installed = w.state !== 'installing';
		const check = (): void => {
			if (w.state === 'installed') installed = true;
			if (w.state === 'installed' && c?.controller) step({ type: 'waiting' });
			else if (w.state === 'redundant' && !reg?.waiting) {
				step({ type: 'gone' });
				// A first install that failed: nothing can open offline until a later try works (L5).
				if (!installed && !reg?.active) host.offlineFailed = true;
			} else if (w.state === 'activated') host.offlineFailed = false;
		};
		on(w, 'statechange', check);
		check();
	};

	let ready: Promise<ServiceWorkerRegistration | null> = Promise.resolve(null);
	/** The browser will not run the worker: nothing is offered as offline. */
	const refused = (): null => {
		host.supported = false;
		return null;
	};
	const register = (): Promise<ServiceWorkerRegistration | null> =>
		c!
			.register(sitePath('sw.js'), { scope: sitePath('') })
			.then((r: ServiceWorkerRegistration | undefined) => {
				// A browser that blocks service workers may answer with nothing (Playwright's block does).
				if (!r) return refused();
				if (r !== reg) {
					reg = r;
					follow(r.waiting);
					follow(r.installing);
					on(r, 'updatefound', () => follow(r.installing));
				}
				ask();
				return r;
			}, refused);
	if (c) {
		on(c, 'message', (e) => {
			const m = (e as MessageEvent).data;
			if (!isFromServiceWorker(m)) return;
			host.offlineReady = m.offlineReady;
			if (m.offlineReady) host.offlineFailed = false;
			// The worker serving this page is of another build (another tab took the update, or a
			// deploy landed between this page's load and its registration): offer the reload (M1).
			if (m.build !== host.build) step({ type: 'foreign' });
		});
		c.startMessages();
		on(c, 'controllerchange', () => {
			const before = had;
			had = !!c.controller;
			step({ type: 'controller', had: before });
			ask();
		});
		ready = register();
	}
	env.storage?.persisted().then(
		(p) => (host.persisted = p),
		() => undefined,
	);

	return {
		update() {
			if (!c) return;
			void ready
				.then((r) => {
					// No worker installed yet (the first install failed): try the registration again.
					if (!r || (!r.active && !r.installing && !r.waiting)) return (ready = register());
					return r.update();
				})
				.catch(() => undefined);
		},
		async activate({ newer, reachable }) {
			// No worker serves this page and none waits: the plain reload reaches the network.
			if (!c || (phase === 'current' && !c.controller)) return 'plain';
			const r = await Promise.race([
				ready,
				new Promise<null>((resolve) => env.setTimeout(() => resolve(null), REGISTRATION_WAIT_MS)),
			]);
			step({ type: 'reload' });
			if (phase !== 'current') return 'reloading';
			// Nothing waits, and a plain reload would get this build's cached shell again. Only when the
			// network just gave the page is the worker set aside so the reload reaches the newer build
			// (B1); offline, or with no answer, the app and its worker stay, and the browser looks for
			// the new worker again.
			if (!newer) return 'plain';
			if (r && (await reachable())) {
				await r.unregister().catch(() => false);
				return 'plain';
			}
			void r?.update().catch(() => undefined);
			return 'kept';
		},
		async persist(installed) {
			const s = env.storage;
			if (!s || host.persisted === true) return;
			if (!installed && readPref(host.prefs, PERSIST_ASKED_KEY) === '1') return;
			writePref(host.prefs, PERSIST_ASKED_KEY, '1');
			try {
				host.persisted = await s.persist();
			} catch {
				// Not supported here: `persisted` stays as read.
			}
		},
		dispose() {
			env.clearTimeout(timer);
			for (const off of offs.splice(0)) off();
		},
	};
}
