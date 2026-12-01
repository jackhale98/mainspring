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
 *   `TAKEOVER_MS`), and for a newer build with no worker waiting, an unregister so the caller's
 *   plain reload reaches the network rather than the cached shell.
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

/** What pwa.svelte.ts calls once this chunk is here. */
export interface PwaWorker {
	/** Asks the browser to look for a new service worker (the version check found a newer build). */
	update(): void;
	/** The update's Reload (pwa.svelte.ts `activateUpdate`): true when a reload follows. */
	activate(newer: boolean): Promise<boolean>;
	/** Asks for persistent storage, if it is time (module comment); `installed` after an install. */
	persist(installed: boolean): Promise<void>;
	dispose(): void;
}

/** The state this chunk writes (an `AppPwa`). */
export interface PwaHost {
	offlineReady: boolean;
	updateWaiting: boolean;
	persisted: boolean | null;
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

	const step = (e: UpdateEvent): void => {
		const s = updateStep(phase, e);
		phase = s.phase;
		host.updateWaiting = updatePending(phase);
		if (s.effect === 'skip-waiting') {
			post(reg?.waiting, { type: 'skip-waiting' });
			timer = env.setTimeout(() => step({ type: 'timeout' }), TAKEOVER_MS);
		} else if (s.effect === 'reload') {
			env.clearTimeout(timer);
			env.reload();
		}
	};
	const ask = (): void => post(c?.controller ?? reg?.active, { type: 'status' });
	/** Follows an installing or waiting worker until it waits, or goes away. */
	const follow = (w: ServiceWorker | null): void => {
		if (!w) return;
		const check = (): void => {
			if (w.state === 'installed' && c?.controller) step({ type: 'waiting' });
			else if (w.state === 'redundant' && !reg?.waiting) step({ type: 'gone' });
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
	if (c) {
		on(c, 'message', (e) => {
			const m = (e as MessageEvent).data;
			if (isFromServiceWorker(m)) host.offlineReady = m.offlineReady;
		});
		c.startMessages();
		on(c, 'controllerchange', () => {
			const before = had;
			had = !!c.controller;
			step({ type: 'controller', had: before });
			ask();
		});
		ready = c
			.register(sitePath('sw.js'), { scope: sitePath('') })
			.then((r: ServiceWorkerRegistration | undefined) => {
				// A browser that blocks service workers may answer with nothing (Playwright's block does).
				if (!r) return refused();
				reg = r;
				follow(r.waiting);
				follow(r.installing);
				on(r, 'updatefound', () => follow(r.installing));
				ask();
				return r;
			}, refused);
	}
	env.storage?.persisted().then(
		(p) => (host.persisted = p),
		() => undefined,
	);

	return {
		update() {
			void ready.then((r) => r?.update()).catch(() => undefined);
		},
		async activate(newer) {
			// No worker serves this page and none waits: the plain reload reaches the network.
			if (!c || (phase === 'current' && !c.controller)) return false;
			const r = await Promise.race([
				ready,
				new Promise<null>((resolve) => env.setTimeout(() => resolve(null), REGISTRATION_WAIT_MS)),
			]);
			step({ type: 'reload' });
			if (phase !== 'current') return true;
			// Nothing waits: the cached shell would come back, so let the reload reach the network.
			if (newer && c.controller && r) await r.unregister().catch(() => false);
			return false;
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
