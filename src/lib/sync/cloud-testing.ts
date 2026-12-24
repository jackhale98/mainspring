// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Test-only: a service that keeps files with versions, as OneDrive and Dropbox do, and its provider,
 * by the contract of storage/types.ts (notes T33): `write` lists first, then writes one file after the
 * other, each only on the version that was read, new files first and the main file last; `read` lists,
 * downloads and lists again; `held` asks the history, which keeps every version, the newest few, or none
 * (`FakeCloud.keeps`). Each device has a provider of its own, with its own faults: offline (known
 * to the browser, or a dead network that it does not see), signed out, no permission, a wait the service
 * asks for, slow answers, and a write that is cut off, whose answer is lost, whose upload arrives after
 * it was given up (`FakeCloud.arrive`), or that arrives although the page was closed. Not imported by
 * application code.
 */
import {
	StorageFailure,
	storageError,
	type Access,
	type CloudLocation,
	type ProviderLocation,
	type RemoteSnapshot,
	type StorageProvider,
	type WorkspacePath,
	type WriteRequest,
	type WriteResult,
} from '../storage/types';
import { deviceAt, type Device, type DeviceOptions } from './sync-testing';

export interface CloudFile {
	readonly version: number;
	readonly bytes: Uint8Array;
	readonly by: string;
}

/** An upload that the service took: who, over which version, and whether that device had read it. */
export interface Upload {
	readonly by: string;
	readonly path: WorkspacePath;
	readonly over: number | null;
	readonly version: number;
	readonly known: boolean;
	readonly text: string;
}

interface Pending {
	readonly by: string;
	readonly path: WorkspacePath;
	readonly base: number | null;
	readonly bytes: Uint8Array;
	/** Whether the device had read or written the version it is made on. */
	readonly known: boolean;
}

/** What goes wrong with one write, at its file number `at` (from 0). */
export interface WriteFault {
	/** `cut`: the file never arrives. `lost`: it does, its answer does not. `late`: it arrives later. */
	readonly kind: 'cut' | 'lost' | 'late';
	readonly at: number;
}

const enc = new TextEncoder();
const text = (b: Uint8Array): string => new TextDecoder().decode(b);

export const CLOUD: CloudLocation = {
	kind: 'onedrive',
	account: 'ms:1',
	drive: 'd',
	folder: 'f',
	name: 'Plans',
};

export class FakeCloud {
	readonly files = new Map<WorkspacePath, CloudFile>();
	/** Every version there ever was, for `held` and the tests' questions. */
	readonly versions: Array<CloudFile & { readonly path: WorkspacePath }> = [];
	readonly uploads: Upload[] = [];
	/** Uploads that were given up and are still on their way. */
	late: Pending[] = [];
	gone = false;
	/** How many versions of a file the history keeps, the newest; 0: it is switched off. */
	keeps = Infinity;
	#version = 0;

	constructor(files: Readonly<Record<string, string>>) {
		for (const [p, t] of Object.entries(files)) this.put(p, t);
	}

	/** Another editor, without the app, writes a file whole. */
	put(path: WorkspacePath, data: string | Uint8Array, by = 'editor'): void {
		const bytes = typeof data === 'string' ? enc.encode(data) : data;
		const f = { version: ++this.#version, bytes, by };
		this.files.set(path, f);
		this.versions.push({ ...f, path });
	}

	texts(): Record<string, string> {
		return Object.fromEntries([...this.files].map(([p, f]) => [p, text(f.bytes)]));
	}

	/** One conditional upload; false when the file is not at the version it was made on. */
	upload(u: Pending): boolean {
		const now = this.files.get(u.path)?.version ?? null;
		if (now !== u.base) return false;
		this.put(u.path, u.bytes, u.by);
		const { by, path, known } = u;
		this.uploads.push({ by, path, over: now, version: this.#version, known, text: text(u.bytes) });
		return true;
	}

	/** What was on its way arrives; how many the service took. */
	arrive(): number {
		return this.late.splice(0).filter((u) => this.upload(u)).length;
	}

	revision(): string {
		return JSON.stringify([...this.files].map(([p, f]) => [p, f.version]).sort());
	}

	provider(by: string): FakeCloudProvider {
		return new FakeCloudProvider(this, by);
	}

	/** A device with a provider of its own. */
	async device(by: string, o: DeviceOptions & { readonly loc?: CloudLocation } = {}) {
		const p = this.provider(by);
		const d = await deviceAt(p as unknown as StorageProvider<ProviderLocation>, o.loc ?? CLOUD, {
			online: () => !p.offline,
			...o,
		});
		p.calls.length = 0;
		return { p, d };
	}
}

export type CloudDevice = { readonly p: FakeCloudProvider; readonly d: Device };

export class FakeCloudProvider implements StorageProvider<CloudLocation> {
	readonly kind = 'onedrive' as const;
	readonly by: string;
	readonly #cloud: FakeCloud;
	/** `head`, `list`, `get plan.tjp`, `put plan.tjp`, `held plan.tjp`, `version plan.tjp`: every call that reached for the service. */
	readonly calls: string[] = [];
	offline = false;
	/** No call gets through, and `online()` still says true. */
	dead = false;
	signedOut = false;
	denied: false | 'all' | 'write' = false;
	/** The next call answers "busy", and asks for this wait. */
	busy: number | null = null;
	/** The next write is `failed` with this kind before its first file. */
	refuse: 'quota' | 'server' | null = null;
	fault: WriteFault | null = null;
	/** Faults that did happen, for a test that counts them. */
	happened: Record<string, number> = {};
	/** Writes that ended without saying what arrived: also a `moved`, which names no file of several. */
	missing = 0;
	/** Runs before each call to the service. */
	before: ((call: string) => void | Promise<void>) | null = null;
	/** The time a call takes. */
	latency: (() => Promise<void>) | null = null;
	/** An upload under way arrives also when the page was closed; its answer goes nowhere. */
	landsWhenClosed = false;
	/** Versions this device downloaded or wrote. */
	readonly #seen = new Set<number>();

	constructor(cloud: FakeCloud, by: string) {
		this.#cloud = cloud;
		this.by = by;
	}

	access(): Promise<Access> {
		return Promise.resolve(
			this.signedOut ? 'signed-out' : this.denied === 'all' ? 'denied' : 'granted',
		);
	}

	requestAccess(): Promise<Access> {
		return this.access();
	}

	#count(what: string): void {
		this.happened[what] = (this.happened[what] ?? 0) + 1;
	}

	async #call(call: string, signal?: AbortSignal): Promise<void> {
		signal?.throwIfAborted();
		await this.before?.(call);
		await (this.latency?.() ?? Promise.resolve());
		if (!(this.landsWhenClosed && call.startsWith('put'))) signal?.throwIfAborted();
		const fail = (e: ReturnType<typeof storageError>): never => {
			this.#count(e.kind);
			throw new StorageFailure(e);
		};
		if (this.dead) this.#count('dead network');
		if (this.offline || this.dead) fail(storageError('offline', call));
		if (this.signedOut) fail(storageError('auth', call));
		this.calls.push(call);
		if (this.denied === 'all' || (this.denied === 'write' && call.startsWith('put')))
			fail(storageError('permission', call));
		if (this.busy !== null) {
			const ms = this.busy;
			this.busy = null;
			fail(storageError('rate-limited', call, ms));
		}
	}

	async head(_loc: CloudLocation, signal?: AbortSignal): Promise<string | null> {
		await this.#call('head', signal);
		return this.#cloud.gone ? null : this.#cloud.revision();
	}

	async read(_loc: CloudLocation, signal?: AbortSignal): Promise<RemoteSnapshot> {
		for (let i = 0; i < 3; i++) {
			await this.#call('list', signal);
			if (this.#cloud.gone) throw new StorageFailure(storageError('not-found', 'folder'));
			const revision = this.#cloud.revision();
			const files = new Map<WorkspacePath, Uint8Array>();
			const versions: number[] = [];
			for (const p of [...this.#cloud.files.keys()]) {
				await this.#call(`get ${p}`, signal);
				const f = this.#cloud.files.get(p);
				if (!f) break;
				files.set(p, f.bytes);
				versions.push(f.version);
			}
			await this.#call('list', signal);
			if (this.#cloud.revision() !== revision) continue;
			for (const v of versions) this.#seen.add(v);
			return { revision, files, author: null, at: 1 };
		}
		throw new StorageFailure(storageError('server', 'the files keep changing'));
	}

	/** The newest version first, as both services list them; the text of each older one is a call. */
	async held(
		_loc: CloudLocation,
		path: WorkspacePath,
		base: string,
		texts: readonly Uint8Array[],
		signal?: AbortSignal,
	): Promise<number | null> {
		await this.#call(`held ${path}`, signal);
		const { keeps, versions, files } = this.#cloud;
		if (keeps === 0) {
			this.#count('no history');
			throw new StorageFailure(storageError('unsupported', 'history'));
		}
		const after = new Map(JSON.parse(base) as Array<[string, number]>).get(path) ?? 0;
		const all = versions.filter((v) => v.path === path).slice(-keeps);
		for (const v of all.filter((x) => x.version > after).reverse()) {
			if (v.version !== files.get(path)?.version) await this.#call(`version ${path}`, signal);
			const i = texts.findLastIndex((t) => text(t) === text(v.bytes));
			if (i >= 0) {
				this.#count('held');
				return i;
			}
		}
		const every = versions.filter((v) => v.path === path).length === all.length;
		if (!every && !all.some((v) => v.version <= after)) {
			this.#count('short history');
			throw new StorageFailure(storageError('unsupported', 'history'));
		}
		this.#count('not held');
		return null;
	}

	async write(_loc: CloudLocation, req: WriteRequest, signal?: AbortSignal): Promise<WriteResult> {
		const fault = this.fault;
		this.fault = null;
		// What went out, and was not refused.
		const sent: WorkspacePath[] = [];
		try {
			await this.#call('list', signal);
			if (this.#cloud.gone) throw new StorageFailure(storageError('not-found', 'folder'));
			if (this.refuse) throw new StorageFailure(storageError(this.refuse, 'put'));
			const head = this.#cloud.revision();
			if (head !== req.base) {
				if (req.files.size > 1) this.missing++;
				return { status: 'moved', head, commit: null };
			}
			const at = new Map(JSON.parse(req.base) as Array<[string, number]>);
			const rank = (p: string) => (p.endsWith('.tjp') ? 2 : at.has(p) ? 1 : 0);
			const order = [...req.files].sort(([a], [b]) => rank(a) - rank(b));
			for (const [i, [path, bytes]] of order.entries()) {
				await this.#call(`put ${path}`, signal);
				sent.push(path);
				const base = at.get(path) ?? null;
				const known = base === null || this.#seen.has(base);
				const u: Pending = { by: this.by, path, base, bytes, known };
				const here = fault?.at === i ? fault.kind : null;
				if (here === 'late') this.#cloud.late.push(u);
				if (here === 'cut' || here === 'late') {
					this.#count(here);
					throw new StorageFailure(storageError('offline', here));
				}
				const took = this.#cloud.upload(u);
				if (signal?.aborted) {
					if (took) this.#count('landed after the page closed');
					signal.throwIfAborted();
				}
				if (!took) {
					if (req.files.size > 1) this.missing++;
					return { status: 'moved', head: this.#cloud.revision(), commit: null };
				}
				if (here === 'lost') {
					this.#count(here);
					throw new StorageFailure(storageError('offline', here));
				}
				const version = this.#cloud.files.get(path)!.version;
				this.#seen.add(version);
				at.set(path, version);
			}
			return { status: 'written', revision: JSON.stringify([...at].sort()) };
		} catch (e) {
			if (sent.length > 0 || !(e instanceof StorageFailure)) this.missing++;
			if (e instanceof StorageFailure) return { status: 'failed', error: e.error, sent };
			throw e;
		}
	}
}
