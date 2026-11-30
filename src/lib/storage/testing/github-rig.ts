// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The GitHub provider's unit tests on the fake GitHub (tests/fakes/github, T9; phase-4.md 13.3): a
 * `FakeGitHub`, the client over its `fetch` and its manual clock (a wait advances the clock, so a
 * `retry-after` or a device-flow interval takes no real time), and the credential store on a fresh
 * fake-indexeddb. Tokens here are plain words, not GitHub's token shapes, so the secret scan never
 * sees one.
 */
import { IDBFactory } from 'fake-indexeddb';
import {
	FakeGitHub,
	type FakeGitHubOptions,
	type TokenOptions,
} from '../../../../tests/fakes/github';
import { createCredentialStore } from '../github/credentials';
import { createGitHubClient, type GitHubClient } from '../github/github-client';
import type { CredentialStore } from '../store-types';
import { fakeLocks } from './fake-locks';
import type { Fetch } from '../net';
import { send } from '../../../../tests/fakes/github/testing';
import type { GitHubLocation } from '../types';

export const TOKEN = 'SECRET-test-token-7f3a9c';

export interface GitHubRig {
	readonly gh: FakeGitHub;
	readonly client: GitHubClient;
	readonly idb: IDBFactory;
	/** Every wait asked for, ms, in order. */
	readonly slept: number[];
	/** net.ts's log lines. */
	readonly logs: string[];
	/** Adds `token` on the fake and signs in with it; the account key. */
	signIn(
		token?: string,
		o?: Partial<TokenOptions> & { readonly keep?: 'device' | 'session' },
	): Promise<string>;
	/** A location of `octo/plans` on `main` (default) for `account`. */
	loc(account: string, o?: Partial<GitHubLocation>): GitHubLocation;
}

export interface RigOptions {
	/** Another device on the same GitHub: this fake instead of a new one. */
	readonly gh?: FakeGitHub;
	/** With the sign-in relay configured (default true). */
	readonly app?: boolean;
	readonly fake?: FakeGitHubOptions;
	/** Wraps the fake's fetch (to watch or change requests). */
	readonly fetch?: (f: Fetch) => Fetch;
	readonly online?: () => boolean;
	/** Another tab of the same browser: its database (default a new one). */
	readonly idb?: IDBFactory;
	/** The browser's Web Locks, shared by its tabs (default a new fake; null: none). */
	readonly locks?: LockManager | null;
	/** Wraps the credential store (to watch or hold its writes). */
	readonly store?: (s: CredentialStore) => CredentialStore;
	/** How long a refresh waits for another tab's lock (real ms; default auth.ts's). */
	readonly lockTimeoutMs?: number;
}

export function githubRig(o: RigOptions = {}): GitHubRig {
	const gh = o.gh ?? new FakeGitHub(o.fake);
	const slept: number[] = [];
	const logs: string[] = [];
	const idb = o.idb ?? new IDBFactory();
	const sleep = async (ms: number, signal?: AbortSignal): Promise<void> => {
		if (signal?.aborted) throw signal.reason;
		slept.push(ms);
		gh.clock.advance(ms);
		await Promise.resolve();
		if (signal?.aborted) throw signal.reason;
	};
	const base: Fetch = (i, init) => gh.fetch(i, init);
	const client = createGitHubClient({
		fetch: o.fetch ? o.fetch(base) : base,
		app: o.app === false ? null : { relayOrigin: gh.relayOrigin, clientId: gh.clientId },
		...(o.store
			? { store: o.store(createCredentialStore({ indexedDB: idb })) }
			: { indexedDB: idb }),
		locks: o.locks === undefined ? fakeLocks() : o.locks,
		...(o.lockTimeoutMs === undefined ? {} : { lockTimeoutMs: o.lockTimeoutMs }),
		now: () => gh.clock.now(),
		sleep,
		random: () => 0,
		online: o.online ?? (() => true),
		log: (line) => logs.push(line),
	});
	return {
		gh,
		client,
		idb,
		slept,
		logs,
		async signIn(token = TOKEN, t = {}) {
			const { keep = 'device', ...opts } = t;
			gh.addToken(token, { login: 'octo', ...opts });
			const r = await client.auth.signInWithToken(token, { keep });
			if (r.status !== 'signed-in') throw new Error(`rig: sign-in ${JSON.stringify(r)}`);
			return r.account.account;
		},
		loc: (account, l = {}) => ({
			kind: 'github',
			account,
			owner: 'octo',
			repo: 'plans',
			branch: 'main',
			dir: '',
			...l,
		}),
	};
}

/** Text as bytes, and bytes as text, for the tests' expectations. */
export const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
export const text = (b: Uint8Array | undefined): string =>
	b === undefined ? '<none>' : new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);

/** A commit made by hand on `octo/plans`'s head, with entries of any mode (a link, an executable). */
export async function pushModes(
	gh: FakeGitHub,
	entries: readonly { path: string; mode: string; data: string }[],
	token = TOKEN,
): Promise<void> {
	const p = { owner: 'octo', repo: 'plans' };
	const head = gh.head('octo/plans') ?? '';
	const base = gh.repo('octo/plans').commit(head)?.tree ?? '';
	const tree = [];
	for (const e of entries) {
		const b = await send(gh, 'createBlob', p, {
			token,
			body: { content: Buffer.from(e.data).toString('base64'), encoding: 'base64' },
		});
		tree.push({ path: e.path, mode: e.mode, type: 'blob', sha: (b.json as { sha: string }).sha });
	}
	const t = await send(gh, 'createTree', p, { token, body: { base_tree: base, tree } });
	const c = await send(gh, 'createCommit', p, {
		token,
		body: { message: 'modes', tree: (t.json as { sha: string }).sha, parents: [head] },
	});
	const sha = (c.json as { sha: string }).sha;
	await send(gh, 'updateRef', { ...p, ref: 'heads/main' }, { token, body: { sha, force: false } });
}
