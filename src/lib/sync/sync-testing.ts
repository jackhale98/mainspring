// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Test-only rig for the sync controller (controller.svelte.ts, core.ts; phase-4.md 13.1): a plan
 * stored in the real local store on fake-indexeddb, its workspace with autosave into that store,
 * a fake runner that judges each text with a function (or the real engine, in the engine test),
 * and a provider: the fake GitHub (tests/fakes/github, through the real GitHub provider) or an
 * in-memory folder (storage/testing/fake-fsa.ts, through the real folder provider); a plan in the
 * cloud has a fake of its own (cloud-testing.ts). `reload()`
 * opens the same plan again from the store, as a new page would. Not imported by application code.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { EngineMessage, ScheduleResult, TaskResult } from '../../engine/protocol';
import type { GitHubAsk } from '../state/github-ask';
import { createAutosave } from '../storage/autosave';
import { decodeSnapshot } from '../storage/codec';
import { createFolderProvider } from '../storage/folder';
import { createLocalStore } from '../storage/local-store';
import type { LocalStore, SyncBase } from '../storage/store-types';
import { FakeFs, memoryHandles } from '../storage/testing/fake-fsa';
import { githubRig, type GitHubRig } from '../storage/testing/github-rig';
import type { Fetch } from '../storage/net';
import type {
	FolderLocation,
	GitHubLocation,
	ProviderLocation,
	StorageProvider,
	WorkspacePath,
} from '../storage/types';
import { engineDiagnostics } from '../tjp/diagnostics';
import { NO_HINTS } from '../tjp/index';
import { checkOf } from '../workspace/run-check';
import type { RunnerState, RunRecord, ScheduleCheck } from '../workspace/run-types';
import { result } from '../workspace/testing/fake-engine-client';
import { createHistory, type WorkspaceHistory } from '../workspace/history';
import { createWorkspace, type Workspace } from '../workspace/workspace';
import { cloudParts } from './cloud';
import { Controller, type Page } from './controller.svelte';
import { textsOf } from './queue';

/** What the fake engine says of a text. */
export interface Verdict {
	readonly ok?: boolean;
	readonly messages?: readonly EngineMessage[];
	readonly tasks?: readonly TaskResult[];
}
export type Judge = (files: Readonly<Record<string, string>>, entry: string) => Verdict;

export function engineMessage(level: EngineMessage['level'], id: string, line = 1): EngineMessage {
	return { level, id, text: id, file: 'plan.tjp', line, column: null, scenario: null };
}

/** The runner's checks over a judge: every check is a run of the text as it is. */
export class FakeRunner {
	judge: Judge = () => ({});
	/** How many texts that are not the workspace's were scheduled. */
	others = 0;
	checks = 0;
	#rev = 0;
	#latest: RunRecord | null = null;
	readonly #listeners = new Set<(s: RunnerState) => void>();
	readonly #ws: Workspace;

	constructor(ws: Workspace) {
		this.#ws = ws;
	}

	#result(files: Readonly<Record<string, string>>, entry: string): ScheduleResult {
		const v = this.judge(files, entry);
		const messages = [...(v.messages ?? [])];
		const ok = v.ok ?? !messages.some((m) => m.level === 'error' || m.level === 'fatal');
		return result(++this.#rev, { ok, messages, tasks: [...(v.tasks ?? [])] });
	}

	checked(version: number, signal?: AbortSignal): Promise<ScheduleCheck | null> {
		if (signal?.aborted) return Promise.resolve(null);
		const snap = this.#ws.snapshot();
		if (snap.version < version) throw new Error(`no version ${version} yet`);
		this.checks++;
		const r = this.#result(Object.fromEntries(textsOf(snap)), snap.entry);
		const record: RunRecord = {
			revision: r.revision,
			workspaceVersion: snap.version,
			result: r,
			latest: true,
			diagnostics: engineDiagnostics(r, snap),
			hints: NO_HINTS,
			finish: null,
			timings: {
				engine: r.timings,
				roundTripMs: 0,
				processMs: 0,
				longestTaskMs: 0,
				shownMs: 0,
				sentAt: 0,
			},
		};
		this.#latest = record;
		for (const l of this.#listeners) l({ latest: record } as RunnerState);
		return Promise.resolve(checkOf(record, snap));
	}

	scheduleOther(files: Readonly<Record<string, string>>, entry: string) {
		this.others++;
		return Promise.resolve(this.#result(files, entry));
	}

	subscribe(l: (s: RunnerState) => void): () => void {
		this.#listeners.add(l);
		l({ latest: this.#latest } as RunnerState);
		return () => void this.#listeners.delete(l);
	}
}

export const DIR = 'plans/demo';

export interface Device {
	readonly ws: Workspace;
	readonly history: WorkspaceHistory;
	readonly runner: FakeRunner;
	readonly c: Controller;
	readonly store: LocalStore;
	/** The workspace's text now. */
	texts(): Record<string, string>;
	/** Replaces `find` in `file` as typing would, once. */
	type(file: string, find: string, insert: string): void;
	/** Opens the plan again from the store (a reload), the controller disposed first. */
	reload(o?: { online?: () => boolean }): Promise<Device>;
	dispose(): void;
}

export interface DeviceOptions {
	readonly online?: () => boolean;
	readonly judge?: Judge;
	readonly idb?: IDBFactory;
	/** Where `online`, focus and visibility come from (default none). */
	readonly page?: Page | null;
	/** A folder with "Save to the folder automatically" on (18.6), after this many ms. */
	readonly autoSaveMs?: number;
	/** With `autoSaveMs`: whether the setting starts on (default); false starts it off (T17's toggle). */
	readonly autoSaveOn?: boolean;
	/** What the app does when Reconnect needs the GitHub sheet (T15). */
	readonly signIn?: (ask: GitHubAsk) => void;
	/** The controller's clock (default the real one). */
	readonly now?: () => number;
}

export interface SyncRig {
	readonly provider: StorageProvider<ProviderLocation>;
	readonly loc: ProviderLocation;
	readonly gh: GitHubRig | null;
	readonly fs: FakeFs | null;
	/** A device that opened the plan from the provider now (stored in its own browser). */
	device(o?: DeviceOptions): Promise<Device>;
}

/** The plan seeded on GitHub (under `DIR`) or in a folder, and a way to open devices on it. */
export async function syncRig(
	files: Readonly<Record<string, string>>,
	kind: 'github' | 'folder' = 'github',
	o: { readonly fetch?: (f: Fetch) => Fetch } = {},
): Promise<SyncRig> {
	let provider: StorageProvider<ProviderLocation>;
	let loc: ProviderLocation;
	let gh: GitHubRig | null = null;
	let fs: FakeFs | null = null;
	if (kind === 'github') {
		gh = githubRig(o.fetch ? { fetch: o.fetch } : {});
		gh.gh.seedRepo({
			owner: 'octo',
			name: 'plans',
			files: Object.fromEntries(Object.entries(files).map(([p, t]) => [`${DIR}/${p}`, t])),
		});
		const account = await gh.signIn();
		loc = gh.loc(account, { dir: DIR }) satisfies GitHubLocation;
		provider = gh.client.provider as StorageProvider<ProviderLocation>;
	} else {
		fs = new FakeFs('plans');
		for (const [p, t] of Object.entries(files)) fs.put(p, t);
		const root = fs.root;
		const fp = createFolderProvider({ handles: memoryHandles(), pick: async () => root });
		loc = (await fp.pick()) as FolderLocation;
		provider = fp as StorageProvider<ProviderLocation>;
	}
	return { provider, loc, gh, fs, device: (o) => deviceAt(provider, loc, o) };
}

/** A device that opens the plan at `loc` now, stored in its own browser. */
export async function deviceAt(
	provider: StorageProvider<ProviderLocation>,
	loc: ProviderLocation,
	o: DeviceOptions = {},
): Promise<Device> {
	const idb = o.idb ?? new IDBFactory();
	const snap = await provider.read(loc);
	const base: SyncBase = { ...decodeSnapshot(snap), kept: new Set(), summary: null };
	const store = createLocalStore({ indexedDB: idb, marker: null });
	const entry = [...base.files.keys()].find((p) => p.endsWith('.tjp')) ?? 'plan.tjp';
	const id = await store.create(
		{ name: 'demo', entry, location: loc, from: { opened: true } },
		base.files,
		base,
	);
	return open(idb, id, provider, loc, o);
}

async function open(
	idb: IDBFactory,
	id: string,
	provider: StorageProvider<ProviderLocation>,
	loc: ProviderLocation,
	o: DeviceOptions,
): Promise<Device> {
	const store = createLocalStore({ indexedDB: idb, marker: null });
	const opened = await store.open(id, { own: true });
	if (!opened?.base) throw new Error('no plan');
	const ws = createWorkspace({
		entry: opened.plan.entry,
		files: Object.fromEntries(opened.files),
	});
	const history = createHistory(ws);
	const saves = createAutosave({
		workspace: ws,
		save: (files, snap) => store.saveFiles(id, files, snap.version),
		page: null,
	});
	const runner = new FakeRunner(ws);
	if (o.judge) runner.judge = o.judge;
	const location: ProviderLocation =
		o.autoSaveMs !== undefined && loc.kind === 'folder'
			? { ...loc, autoSave: o.autoSaveOn ?? true }
			: loc;
	const c = new Controller({
		id,
		location,
		...(o.autoSaveMs !== undefined ? { folderAutoSaveMs: o.autoSaveMs } : {}),
		workspace: ws,
		history,
		runner,
		store,
		provider,
		// As the app's: true once what autosave held is stored (a store failure is the store's own).
		flush: () => saves.flush().then(() => true),
		base: opened.base,
		queue: opened.queue,
		conflict: opened.conflict,
		page: o.page ?? null,
		syncAtStart: false,
		pause: () => Promise.resolve(),
		...(o.online ? { online: o.online } : {}),
		...(o.now ? { now: o.now } : {}),
		...(o.signIn ? { signIn: o.signIn } : {}),
		...(loc.kind === 'onedrive' || loc.kind === 'dropbox' ? { cloud: cloudParts } : {}),
	});
	await c.started;
	const d: Device = {
		ws,
		history,
		runner,
		c,
		store,
		texts: () => Object.fromEntries(textsOf(ws.snapshot())),
		type(file, find, insert) {
			const state = ws.state(file);
			const at = state.doc.toString().indexOf(find);
			if (at < 0) throw new Error(`no "${find}" in ${file}`);
			ws.commit(
				file,
				state.update({ changes: { from: at, to: at + find.length, insert } }),
				'typing',
			);
		},
		async reload(r = {}) {
			await saves.flush();
			d.dispose();
			return open(idb, id, provider, loc, { ...o, ...r, judge: runner.judge });
		},
		dispose() {
			c.dispose();
			saves.dispose();
		},
	};
	return d;
}

/** The remote's files under `DIR` as text. */
export function remoteTexts(rig: SyncRig): Record<WorkspacePath, string> {
	if (rig.gh) {
		const out: Record<string, string> = {};
		for (const [p, b] of Object.entries(rig.gh.gh.files('octo/plans', { dir: DIR }))) {
			out[p] = new TextDecoder().decode(b);
		}
		return out;
	}
	const fs = rig.fs!;
	const out: Record<string, string> = {};
	for (const p of fs.paths()) out[p] = new TextDecoder().decode(fs.bytes(p) ?? new Uint8Array());
	return out;
}
