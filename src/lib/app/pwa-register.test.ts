// SPDX-License-Identifier: GPL-2.0-or-later
// The registration chunk against a fake service worker container (phase-4.md 9.1, 9.4; ADR-0012
// #6): registration under the base, readiness from the worker's status, the update flow's effects,
// and the persistence request; with the T11 review's cases (B1 offline Reload, M1 a worker of
// another build, L2 the store before the reload, L5 a failed first install).
import { describe, expect, it, vi } from 'vitest';
import {
	FLUSH_WAIT_MS,
	PERSIST_ASKED_KEY,
	REGISTRATION_WAIT_MS,
	startPwa,
	TAKEOVER_MS,
	type PwaEnv,
	type PwaHost,
} from './pwa-register';

const BUILD = 'b-1';

class FakeWorker extends EventTarget {
	state: ServiceWorkerState;
	readonly sent: unknown[] = [];
	constructor(state: ServiceWorkerState) {
		super();
		this.state = state;
	}
	postMessage(m: unknown): void {
		this.sent.push(m);
	}
	set(state: ServiceWorkerState): void {
		this.state = state;
		this.dispatchEvent(new Event('statechange'));
	}
}

class FakeRegistration extends EventTarget {
	installing: FakeWorker | null = null;
	waiting: FakeWorker | null = null;
	active: FakeWorker | null = null;
	updates = 0;
	unregistered = false;
	async update(): Promise<void> {
		this.updates++;
	}
	async unregister(): Promise<boolean> {
		this.unregistered = true;
		return true;
	}
	/** A new worker installs: `updatefound`, then `installed`. */
	install(): FakeWorker {
		const w = new FakeWorker('installing');
		this.installing = w;
		this.dispatchEvent(new Event('updatefound'));
		this.installing = null;
		this.waiting = w;
		w.set('installed');
		return w;
	}
}

class FakeContainer extends EventTarget {
	controller: FakeWorker | null;
	reg = new FakeRegistration();
	registered: [string, RegistrationOptions | undefined][] = [];
	constructor(controller: FakeWorker | null) {
		super();
		this.controller = controller;
	}
	startMessages(): void {}
	register(url: string, o?: RegistrationOptions): Promise<FakeRegistration | undefined> {
		this.registered.push([url, o]);
		return Promise.resolve(this.reg);
	}
	/** The worker `w` takes over the page. */
	takeOver(w: FakeWorker): void {
		this.controller = w;
		this.reg.active = w;
		if (this.reg.waiting === w) this.reg.waiting = null;
		w.set('activated');
		this.dispatchEvent(new Event('controllerchange'));
	}
	say(data: unknown): void {
		this.dispatchEvent(new MessageEvent('message', { data }));
	}
}

function prefs(): { getItem(k: string): string | null; setItem(k: string, v: string): void } {
	const m = new Map<string, string>();
	return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}

interface RigOptions {
	controlled?: boolean;
	supported?: boolean;
	persisted?: boolean;
	container?: FakeContainer;
	flush?: () => Promise<unknown>;
	ask?: () => boolean;
}

function rig(o: RigOptions = {}) {
	const active = o.controlled === false ? null : new FakeWorker('activated');
	const c = o.container ?? new FakeContainer(active);
	if (!o.container) c.reg.active = active;
	const reload = vi.fn();
	const persist = vi.fn(async () => true);
	const host: PwaHost = {
		offlineReady: false,
		updateWaiting: false,
		persisted: null,
		offlineFailed: false,
		supported: o.supported ?? true,
		prefs: prefs(),
		build: BUILD,
		flush: o.flush,
		ask: o.ask,
	};
	const timers: { f: () => void; ms: number }[] = [];
	const env: PwaEnv = {
		container: c as unknown as ServiceWorkerContainer,
		storage: { persist, persisted: async () => o.persisted ?? false },
		reload,
		setTimeout: (f, ms) => timers.push({ f, ms }),
		clearTimeout: () => undefined,
	};
	const w = startPwa(host, env);
	return { c, host, reload, persist, w, active, timers };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const online = { newer: true, reachable: async () => true };
const offline = { newer: true, reachable: async () => false };
const status = (o: { build?: string; offlineReady?: boolean } = {}) => ({
	type: 'status',
	build: o.build ?? BUILD,
	offlineReady: o.offlineReady ?? true,
	engine: null,
});

describe('startPwa', () => {
	it('registers sw.js with the base as its scope and tells the worker its build', async () => {
		const { c, host, active } = rig();
		await tick();
		expect(c.registered).toEqual([['/sw.js', { scope: '/' }]]);
		expect(active?.sent).toEqual([{ type: 'status', build: BUILD }]);
		c.say(status());
		expect(host.offlineReady).toBe(true);
		c.say({ ...status(), offlineReady: 'yes' });
		c.say('ready');
		expect(host.offlineReady).toBe(true);
		c.say(status({ offlineReady: false }));
		expect(host.offlineReady).toBe(false);
		expect(host.updateWaiting).toBe(false);
	});

	it('does nothing where no service worker can run', async () => {
		const { c, w } = rig({ supported: false });
		await tick();
		expect(c.registered).toEqual([]);
		expect(await w.activate(online)).toBe('plain');
	});

	it('a new worker waits; Reload activates it, and the page reloads when it takes over', async () => {
		const { c, host, reload, w } = rig();
		await tick();
		const next = c.reg.install();
		expect(host.updateWaiting).toBe(true);
		expect(await w.activate(online)).toBe('reloading');
		expect(next.sent).toEqual([{ type: 'skip-waiting' }]);
		expect(reload).not.toHaveBeenCalled();
		c.takeOver(next);
		await tick();
		expect(reload).toHaveBeenCalledTimes(1);
		// The new controller is asked for its status.
		expect(next.sent).toContainEqual({ type: 'status', build: BUILD });
	});

	it('stores what autosave holds right before the reload (L2)', async () => {
		let stored: () => void = () => undefined;
		const flush = vi.fn(() => new Promise<void>((r) => (stored = r)));
		const { c, reload, w, timers } = rig({ flush });
		await tick();
		const next = c.reg.install();
		await w.activate(online);
		c.takeOver(next);
		await tick();
		expect(flush).toHaveBeenCalledTimes(1);
		expect(reload).not.toHaveBeenCalled();
		stored();
		await tick();
		expect(reload).toHaveBeenCalledTimes(1);
		// A store that hangs does not keep the page: the reload goes ahead after FLUSH_WAIT_MS.
		const hung = rig({ flush: () => new Promise(() => undefined) });
		await tick();
		const again = hung.c.reg.install();
		await hung.w.activate(online);
		hung.c.takeOver(again);
		await tick();
		expect(hung.reload).not.toHaveBeenCalled();
		hung.timers.find((t) => t.ms === FLUSH_WAIT_MS)!.f();
		expect(hung.reload).toHaveBeenCalledTimes(1);
		expect(timers.some((t) => t.ms === TAKEOVER_MS)).toBe(true);
	});

	it('asks once more right before the reload; a "no" keeps the page, still offering it', async () => {
		let yes = false;
		const ask = vi.fn(() => yes);
		const { c, host, reload, w } = rig({ ask });
		await tick();
		const next = c.reg.install();
		await w.activate(online);
		c.takeOver(next);
		await tick();
		expect(ask).toHaveBeenCalledTimes(1);
		expect(reload).not.toHaveBeenCalled();
		expect(host.updateWaiting).toBe(true);
		yes = true;
		expect(await w.activate(online)).toBe('reloading');
		await tick();
		expect(reload).toHaveBeenCalledTimes(1);
	});

	it('finds a worker that was already waiting when the chunk loaded', async () => {
		const active = new FakeWorker('activated');
		const c = new FakeContainer(active);
		c.reg.active = active;
		c.reg.waiting = new FakeWorker('installed');
		const { host } = rig({ container: c });
		await tick();
		expect(host.updateWaiting).toBe(true);
	});

	it('reloads anyway when the new worker does not take over in time', async () => {
		const { c, reload, w, timers } = rig();
		await tick();
		c.reg.install();
		await w.activate(online);
		const takeover = timers.filter((t) => t.ms === TAKEOVER_MS);
		expect(takeover).toHaveLength(1);
		takeover[0]!.f();
		await tick();
		expect(reload).toHaveBeenCalledTimes(1);
	});

	it('the first worker claiming a fresh page of its own build is not an update', async () => {
		const { c, host, reload } = rig({ controlled: false });
		await tick();
		const first = new FakeWorker('activating');
		c.takeOver(first);
		c.say(status());
		expect(host.updateWaiting).toBe(false);
		expect(reload).not.toHaveBeenCalled();
	});

	it('a worker of another build makes the page stale, and Reload reloads it (M1)', async () => {
		// A deploy landed between this page's load and its registration: the worker that claims it
		// is of the next build.
		const { c, host, reload, w } = rig({ controlled: false });
		await tick();
		c.takeOver(new FakeWorker('activating'));
		c.say(status({ build: 'b-2' }));
		expect(host.updateWaiting).toBe(true);
		expect(await w.activate(online)).toBe('reloading');
		await tick();
		expect(reload).toHaveBeenCalledTimes(1);
	});

	it('a worker another tab activated leaves this page stale, and Reload reloads it', async () => {
		const { c, host, reload, w } = rig();
		await tick();
		const next = c.reg.install();
		c.takeOver(next);
		expect(host.updateWaiting).toBe(true);
		expect(reload).not.toHaveBeenCalled();
		expect(await w.activate({ newer: false, reachable: async () => true })).toBe('reloading');
		await tick();
		expect(reload).toHaveBeenCalledTimes(1);
	});

	it('a waiting worker that becomes redundant takes the offer with it', async () => {
		const { c, host } = rig();
		await tick();
		const next = c.reg.install();
		c.reg.waiting = null;
		next.set('redundant');
		expect(host.updateWaiting).toBe(false);
		expect(host.offlineFailed).toBe(false);
	});

	it('with nothing waiting and the page from the network just now, a newer build comes from it', async () => {
		const { c, w } = rig();
		await tick();
		expect(await w.activate({ newer: false, reachable: async () => true })).toBe('plain');
		expect(c.reg.unregistered).toBe(false);
		expect(await w.activate(online)).toBe('plain');
		expect(c.reg.unregistered).toBe(true);
	});

	it('offline, with nothing waiting, the page and its worker stay (B1)', async () => {
		const { c, reload, w } = rig();
		await tick();
		const reachable = vi.fn(async () => false);
		expect(await w.activate({ newer: true, reachable })).toBe('kept');
		expect(reachable).toHaveBeenCalledTimes(1);
		expect(c.reg.unregistered).toBe(false);
		expect(reload).not.toHaveBeenCalled();
		// The browser looks for the new worker again.
		await tick();
		expect(c.reg.updates).toBe(1);
		// Not newer: the reload goes through the worker, which has this build cached.
		expect(await w.activate({ ...offline, newer: false })).toBe('plain');
		expect(c.reg.unregistered).toBe(false);
	});

	it('takes a registration that resolves with nothing (service workers blocked) as none', async () => {
		const c = new FakeContainer(null);
		c.register = async () => undefined;
		const errors: unknown[] = [];
		const onError = (e: unknown) => errors.push(e);
		process.on('unhandledRejection', onError);
		try {
			const { host, w } = rig({ container: c });
			await tick();
			w.update();
			expect(await w.activate(online)).toBe('plain');
			await tick();
			expect(errors).toEqual([]);
			expect(host.updateWaiting).toBe(false);
			// Nothing will make it ready: the offline line is not offered.
			expect(host.supported).toBe(false);
		} finally {
			process.off('unhandledRejection', onError);
		}
	});

	it('takes a refused registration as no service worker', async () => {
		const c = new FakeContainer(null);
		c.register = () => Promise.reject(new DOMException('blocked', 'SecurityError'));
		const { host } = rig({ container: c });
		await tick();
		expect(host.supported).toBe(false);
	});

	it('does not keep Reload waiting on a registration that never settles', async () => {
		// A page no worker serves reloads plainly at once.
		const fresh = new FakeContainer(null);
		fresh.register = () => new Promise(() => undefined);
		expect(await rig({ container: fresh }).w.activate(online)).toBe('plain');
		// A served page waits for the registration, but not for ever.
		const c = new FakeContainer(new FakeWorker('activated'));
		c.register = () => new Promise(() => undefined);
		const { w, timers } = rig({ container: c });
		const done = w.activate(online);
		await tick();
		expect(timers.map((t) => t.ms)).toEqual([REGISTRATION_WAIT_MS]);
		timers[0]!.f();
		expect(await done).toBe('kept');
	});

	it('says when the first install failed, and tries the registration again (L5)', async () => {
		const { c, host, w } = rig({ controlled: false });
		await tick();
		c.reg.active = null;
		const first = new FakeWorker('installing');
		c.reg.installing = first;
		c.reg.dispatchEvent(new Event('updatefound'));
		c.reg.installing = null;
		first.set('redundant');
		expect(host.offlineFailed).toBe(true);
		const before = c.registered.length;
		w.update();
		await tick();
		await tick();
		expect(c.registered.length).toBe(before + 1);
		// Once a worker is ready, the failure is forgotten.
		c.say(status());
		expect(host.offlineFailed).toBe(false);
	});

	it('looks for a new worker when the version check found a newer build', async () => {
		const { c, w } = rig();
		w.update();
		await tick();
		await tick();
		expect(c.reg.updates).toBe(1);
	});

	it('asks for persistence once per browser, and again after an install', async () => {
		const { host, persist, w } = rig();
		await tick();
		expect(host.persisted).toBe(false);
		await w.persist(false);
		expect(persist).toHaveBeenCalledTimes(1);
		expect(host.persisted).toBe(true);
		expect(host.prefs?.getItem(PERSIST_ASKED_KEY)).toBe('1');
		host.persisted = false;
		await w.persist(false);
		expect(persist).toHaveBeenCalledTimes(1);
		await w.persist(true);
		expect(persist).toHaveBeenCalledTimes(2);
	});

	it('does not ask when storage is persistent already', async () => {
		const { persist, w } = rig({ persisted: true });
		await tick();
		await w.persist(true);
		expect(persist).not.toHaveBeenCalled();
	});

	it('stops listening when disposed', async () => {
		const { c, host, w } = rig();
		await tick();
		w.dispose();
		c.say(status());
		expect(host.offlineReady).toBe(false);
	});
});
