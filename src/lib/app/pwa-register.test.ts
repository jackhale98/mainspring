// SPDX-License-Identifier: GPL-2.0-or-later
// The registration chunk against a fake service worker container (phase-4.md 9.1, 9.4; ADR-0012
// #6): registration under the base, readiness from the worker's status, the update flow's effects,
// and the persistence request.
import { describe, expect, it, vi } from 'vitest';
import {
	PERSIST_ASKED_KEY,
	REGISTRATION_WAIT_MS,
	startPwa,
	TAKEOVER_MS,
	type PwaEnv,
	type PwaHost,
} from './pwa-register';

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
	readonly reg = new FakeRegistration();
	registered: [string, RegistrationOptions | undefined][] = [];
	constructor(controller: FakeWorker | null) {
		super();
		this.controller = controller;
	}
	startMessages(): void {}
	async register(url: string, o?: RegistrationOptions): Promise<FakeRegistration> {
		this.registered.push([url, o]);
		return this.reg;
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

function prefs(): Map<string, string> & {
	getItem(k: string): string | null;
	setItem(k: string, v: string): void;
} {
	const m = new Map<string, string>() as Map<string, string> & {
		getItem(k: string): string | null;
		setItem(k: string, v: string): void;
	};
	m.getItem = (k) => m.get(k) ?? null;
	m.setItem = (k, v) => void m.set(k, v);
	return m;
}

function rig(o: { controlled?: boolean; supported?: boolean; persisted?: boolean } = {}) {
	const active = o.controlled === false ? null : new FakeWorker('activated');
	const c = new FakeContainer(active);
	c.reg.active = active;
	const reload = vi.fn();
	const persist = vi.fn(async () => true);
	const host: PwaHost = {
		offlineReady: false,
		updateWaiting: false,
		persisted: null,
		supported: o.supported ?? true,
		prefs: prefs(),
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

describe('startPwa', () => {
	it('registers sw.js with the base as its scope and asks the worker how ready it is', async () => {
		const { c, host, active } = rig();
		await tick();
		expect(c.registered).toEqual([['/sw.js', { scope: '/' }]]);
		expect(active?.sent).toEqual([{ type: 'status' }]);
		c.say({ type: 'status', build: 'b', offlineReady: true, engine: null });
		expect(host.offlineReady).toBe(true);
		c.say({ type: 'status', build: 'b', offlineReady: 'yes', engine: null });
		c.say('ready');
		expect(host.offlineReady).toBe(true);
		c.say({ type: 'status', build: 'b', offlineReady: false, engine: null });
		expect(host.offlineReady).toBe(false);
	});

	it('does nothing where no service worker can run', async () => {
		const { c, w } = rig({ supported: false });
		await tick();
		expect(c.registered).toEqual([]);
		expect(await w.activate(true)).toBe(false);
	});

	it('a new worker waits; Reload activates it, and the page reloads when it takes over', async () => {
		const { c, host, reload, w } = rig();
		await tick();
		const next = c.reg.install();
		expect(host.updateWaiting).toBe(true);
		expect(await w.activate(true)).toBe(true);
		expect(next.sent).toEqual([{ type: 'skip-waiting' }]);
		expect(reload).not.toHaveBeenCalled();
		c.takeOver(next);
		expect(reload).toHaveBeenCalledTimes(1);
		// The new controller is asked for its status.
		expect(next.sent).toContainEqual({ type: 'status' });
	});

	it('finds a worker that was already waiting when the chunk loaded', async () => {
		const active = new FakeWorker('activated');
		const c = new FakeContainer(active);
		c.reg.active = active;
		c.reg.waiting = new FakeWorker('installed');
		const host: PwaHost = {
			offlineReady: false,
			updateWaiting: false,
			persisted: null,
			supported: true,
			prefs: null,
		};
		startPwa(host, {
			container: c as unknown as ServiceWorkerContainer,
			storage: null,
			reload: () => undefined,
			setTimeout: () => 0,
			clearTimeout: () => undefined,
		});
		await tick();
		expect(host.updateWaiting).toBe(true);
	});

	it('reloads anyway when the new worker does not take over in time', async () => {
		const { c, reload, w, timers } = rig();
		await tick();
		c.reg.install();
		await w.activate(true);
		const takeover = timers.filter((t) => t.ms === TAKEOVER_MS);
		expect(takeover).toHaveLength(1);
		takeover[0]!.f();
		expect(reload).toHaveBeenCalledTimes(1);
	});

	it('the first worker claiming a fresh page is not an update', async () => {
		const { c, host, reload } = rig({ controlled: false });
		await tick();
		const first = new FakeWorker('activating');
		c.takeOver(first);
		expect(host.updateWaiting).toBe(false);
		expect(reload).not.toHaveBeenCalled();
	});

	it('a worker another tab activated leaves this page stale, and Reload reloads it', async () => {
		const { c, host, reload, w } = rig();
		await tick();
		const next = c.reg.install();
		c.takeOver(next);
		expect(host.updateWaiting).toBe(true);
		expect(reload).not.toHaveBeenCalled();
		expect(await w.activate(false)).toBe(true);
		expect(reload).toHaveBeenCalledTimes(1);
	});

	it('a waiting worker that becomes redundant takes the offer with it', async () => {
		const { c, host } = rig();
		await tick();
		const next = c.reg.install();
		c.reg.waiting = null;
		next.set('redundant');
		expect(host.updateWaiting).toBe(false);
	});

	it('with nothing waiting, Reload lets a newer build come from the network', async () => {
		const { c, w } = rig();
		await tick();
		expect(await w.activate(false)).toBe(false);
		expect(c.reg.unregistered).toBe(false);
		expect(await w.activate(true)).toBe(false);
		expect(c.reg.unregistered).toBe(true);
	});

	it('takes a registration that resolves with nothing (service workers blocked) as none', async () => {
		const c = new FakeContainer(null);
		c.register = async () => undefined as unknown as FakeRegistration;
		const host: PwaHost = {
			offlineReady: false,
			updateWaiting: false,
			persisted: null,
			supported: true,
			prefs: null,
		};
		const errors: unknown[] = [];
		const onError = (e: unknown) => errors.push(e);
		process.on('unhandledRejection', onError);
		try {
			const w = startPwa(host, {
				container: c as unknown as ServiceWorkerContainer,
				storage: null,
				reload: () => undefined,
				setTimeout: () => 0,
				clearTimeout: () => undefined,
			});
			await tick();
			w.update();
			expect(await w.activate(true)).toBe(false);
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
		const host: PwaHost = {
			offlineReady: false,
			updateWaiting: false,
			persisted: null,
			supported: true,
			prefs: null,
		};
		startPwa(host, {
			container: c as unknown as ServiceWorkerContainer,
			storage: null,
			reload: () => undefined,
			setTimeout: () => 0,
			clearTimeout: () => undefined,
		});
		await tick();
		expect(host.supported).toBe(false);
	});

	it('does not keep Reload waiting on a registration that never settles', async () => {
		// A page no worker serves reloads plainly at once.
		const fresh = new FakeContainer(null);
		fresh.register = () => new Promise(() => undefined);
		const plain = startPwa(
			{ offlineReady: false, updateWaiting: false, persisted: null, supported: true, prefs: null },
			{
				container: fresh as unknown as ServiceWorkerContainer,
				storage: null,
				reload: () => undefined,
				setTimeout: () => 0,
				clearTimeout: () => undefined,
			},
		);
		expect(await plain.activate(true)).toBe(false);
		// A served page waits for the registration, but not for ever.
		const c = new FakeContainer(new FakeWorker('activated'));
		c.register = () => new Promise(() => undefined);
		const waits: [() => void, number][] = [];
		const host: PwaHost = {
			offlineReady: false,
			updateWaiting: false,
			persisted: null,
			supported: true,
			prefs: null,
		};
		const w = startPwa(host, {
			container: c as unknown as ServiceWorkerContainer,
			storage: null,
			reload: () => undefined,
			setTimeout: (f, ms) => waits.push([f, ms]),
			clearTimeout: () => undefined,
		});
		const done = w.activate(true);
		await tick();
		expect(waits.map(([, ms]) => ms)).toEqual([REGISTRATION_WAIT_MS]);
		waits[0]![0]();
		expect(await done).toBe(false);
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
		c.say({ type: 'status', build: 'b', offlineReady: true, engine: null });
		expect(host.offlineReady).toBe(false);
	});
});
