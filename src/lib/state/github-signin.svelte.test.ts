// SPDX-License-Identifier: GPL-2.0-or-later
// Signing in to GitHub in the sheet (github-signin.svelte.ts; phase-4.md 7.3, 10.1, 18.2; T15), on the
// fake GitHub: the device flow where the build has a relay, "Use a token instead" always, Sign out, and
// Reconnect's rule that only the plan's account reconnects. The token is never in the state.
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import type { AccountInfo } from '../storage/store-types';
import type { RepoChoice } from '../storage/github/listing';
import { githubRig, TOKEN } from '../storage/testing/github-rig';
import { SignInState } from './github-signin.svelte';

type Rig = ReturnType<typeof githubRig>;

function make(r: Rig, expect?: { account: string; repo: string }) {
	const signedIn = vi.fn<(a: AccountInfo, repos: readonly RepoChoice[] | null) => void>();
	const s = new SignInState({
		client: () => Promise.resolve(r.client),
		signedIn,
		...(expect ? { expect } : {}),
	});
	return { s, signedIn };
}

const seed = (r: Rig) =>
	r.gh.seedRepo({
		owner: 'octo',
		name: 'plans',
		files: { 'p/plan.tjp': 'project p "P" 2027-01-04 +1m\n' },
	});

/** Everything the state shows, as text, to look for a token in. */
const shown = (s: SignInState): string =>
	JSON.stringify({
		accounts: s.accounts,
		problem: s.problem,
		device: s.device,
		screen: s.screen,
		readOnly: s.readOnlyRepos,
	});

describe('the first screen', () => {
	it('offers both ways where the build has a relay, and the token alone where it has none', async () => {
		const a = make(githubRig());
		await a.s.load();
		expect(a.s.deviceFlow).toBe(true);
		expect(a.s.screen).toBe('choose');
		const b = make(githubRig({ app: false }));
		await b.s.load();
		expect(b.s.deviceFlow).toBe(false);
		expect(b.s.screen).toBe('token');
		expect(b.s.canBack).toBe(false);
	});

	it('lists the accounts signed in on this device, and goes back to them from another sign-in', async () => {
		const r = githubRig();
		seed(r);
		await r.signIn();
		const { s } = make(r);
		await s.load();
		expect(s.screen).toBe('accounts');
		expect(s.accounts.map((a) => [a.login, a.kind, a.keep, a.usable])).toEqual([
			['octo', 'token', 'device', true],
		]);
		s.showAnother();
		expect(s.screen).toBe('choose');
		expect(s.canBack).toBe(true);
		s.back();
		expect(s.screen).toBe('accounts');
	});

	it('shows no account for Reconnect: only the sign-in', async () => {
		const r = githubRig();
		seed(r);
		const account = await r.signIn();
		const { s } = make(r, { account, repo: 'octo/plans' });
		await s.load();
		expect(s.accounts).toEqual([]);
		expect(s.screen).toBe('choose');
	});
});

describe('with a token', () => {
	it('signs in, keeps the token in the credential store only, and passes on the repositories', async () => {
		const r = githubRig();
		seed(r);
		r.gh.addToken(TOKEN, { login: 'octo' });
		const { s, signedIn } = make(r);
		await s.load();
		await s.withToken(TOKEN);
		expect(signedIn).toHaveBeenCalledTimes(1);
		const [account, repos] = signedIn.mock.calls[0]!;
		expect(account).toMatchObject({ login: 'octo', kind: 'token', keep: 'device' });
		expect(repos?.map((x) => x.fullName)).toEqual(['octo/plans']);
		expect(shown(s)).not.toContain(TOKEN);
		expect((await r.client.store.get(account.account))?.token).toBe(TOKEN);
		expect(s.busy).toBe(false);
	});

	it('keeps a session-only sign-in out of IndexedDB', async () => {
		const r = githubRig();
		seed(r);
		r.gh.addToken(TOKEN, { login: 'octo' });
		const { s, signedIn } = make(r);
		await s.load();
		s.keep = 'session';
		await s.withToken(TOKEN);
		expect(signedIn.mock.calls[0]![0].keep).toBe('session');
		const fresh = githubRig({ gh: r.gh, idb: r.idb });
		expect(await fresh.client.store.accounts()).toEqual([]);
	});

	it('says what is wrong with a token, without the token', async () => {
		const r = githubRig();
		seed(r);
		const { s, signedIn } = make(r);
		await s.load();
		await s.withToken('SECRET-not-a-known-token');
		expect(signedIn).not.toHaveBeenCalled();
		expect(s.problem).toEqual({ kind: 'token', problems: [{ kind: 'invalid' }] });
		expect(shown(s)).not.toContain('SECRET-not-a-known-token');
		// A token that can only read is refused too, naming the repository.
		r.gh.addToken(TOKEN, { login: 'octo', contents: 'read' });
		await s.withToken(TOKEN);
		expect(s.problem).toMatchObject({ kind: 'token', problems: [{ kind: 'read-only' }] });
		expect(shown(s)).not.toContain(TOKEN);
	});

	it('lists no read-only repository when the token can change every one it reaches', async () => {
		const r = githubRig();
		seed(r);
		r.gh.seedRepo({ owner: 'octo', name: 'other', files: {} });
		r.gh.addToken(TOKEN, { login: 'octo' });
		// The fake reports `permissions.push` from the token's contents; a hint that says no for one.
		const { s, signedIn } = make(r);
		await s.load();
		await s.withToken(TOKEN);
		expect(signedIn).toHaveBeenCalled();
		expect(s.readOnlyRepos).toEqual([]);
	});

	it('fails offline in words of its own, with nothing sent', async () => {
		const r = githubRig({ online: () => false });
		seed(r);
		r.gh.addToken(TOKEN, { login: 'octo' });
		const { s, signedIn } = make(r);
		await s.load();
		await s.withToken(TOKEN);
		expect(signedIn).not.toHaveBeenCalled();
		expect(s.problem).toMatchObject({ kind: 'failed', error: { kind: 'offline' } });
		expect(shown(s)).not.toContain(TOKEN);
		expect(r.gh.requests).toHaveLength(0);
	});

	it('asks a Reconnect for the repository, and takes only the plan’s account', async () => {
		const r = githubRig();
		seed(r);
		r.gh.seedRepo({ owner: 'someone', name: 'else', files: {} });
		r.gh.addToken('SECRET-other', { login: 'someone', repos: ['someone/else'] });
		const { s, signedIn } = make(r, { account: String(r.gh.userId('octo')), repo: 'octo/plans' });
		await s.load();
		// A token for another account that was not given the plan's repository: refused by the sign-in.
		await s.withToken('SECRET-other');
		expect(signedIn).not.toHaveBeenCalled();
		expect(s.problem).toMatchObject({ kind: 'token', problems: [{ kind: 'not-this-repository' }] });
		// An account with access to the repository, but a different one from the plan's.
		r.gh.addToken('SECRET-third', { login: 'third' });
		await s.withToken('SECRET-third');
		expect(signedIn).not.toHaveBeenCalled();
		expect(s.problem).toEqual({ kind: 'other-account', login: 'third' });
		// The plan's own account reconnects.
		r.gh.addToken(TOKEN, { login: 'octo' });
		await s.withToken(TOKEN);
		expect(signedIn).toHaveBeenCalledTimes(1);
		expect(s.problem).toBeNull();
	});
});

describe('with the device flow', () => {
	it('shows the code, waits for the approval and signs in', async () => {
		const r = githubRig();
		seed(r);
		r.gh.device.script('pending', 'pending', 'success');
		const { s, signedIn } = make(r);
		await s.load();
		const started = s.beginDevice();
		await vi.waitFor(() => expect(s.device?.phase).toBe('waiting'));
		expect(s.device?.code).toBe(r.gh.device.flows[0]!.userCode);
		expect(s.device?.uri).toBe('https://github.com/login/device');
		await started;
		expect(signedIn).toHaveBeenCalledTimes(1);
		const [account, repos] = signedIn.mock.calls[0]!;
		expect(account).toMatchObject({ login: 'octocat', kind: 'app' });
		expect(repos).toBeNull();
		expect(await r.client.store.accounts()).toHaveLength(1);
	});

	it('says when the code ran out or was refused, and offers a new one', async () => {
		const r = githubRig();
		const { s, signedIn } = make(r);
		await s.load();
		r.gh.device.script('pending', 'expired');
		await s.beginDevice();
		expect(s.problem).toEqual({ kind: 'expired' });
		expect(s.device?.phase).toBe('over');
		r.gh.device.script('denied');
		await s.beginDevice();
		expect(s.problem).toEqual({ kind: 'denied' });
		expect(signedIn).not.toHaveBeenCalled();
		expect(r.gh.device.flows).toHaveLength(2);
	});

	it('stops waiting when the person goes back, and signs nobody in', async () => {
		const r = githubRig();
		const { s, signedIn } = make(r);
		await s.load();
		r.gh.device.script(...Array<'pending'>(5).fill('pending'));
		void s.beginDevice();
		await vi.waitFor(() => expect(s.device).not.toBeNull());
		s.back();
		expect(s.screen).toBe('choose');
		expect(s.device).toBeNull();
		r.gh.device.approve();
		await new Promise((res) => setTimeout(res, 20));
		expect(signedIn).not.toHaveBeenCalled();
		expect(s.problem).toBeNull();
		expect(s.busy).toBe(false);
	});

	it('is not offered, and cannot start, without a relay', async () => {
		const r = githubRig({ app: false });
		const { s } = make(r);
		await s.load();
		await s.beginDevice();
		expect(s.problem).toMatchObject({ kind: 'failed', error: { kind: 'unsupported' } });
		expect(r.gh.requests).toHaveLength(0);
	});

	it('is only for the plan’s account on Reconnect', async () => {
		const r = githubRig();
		const { s, signedIn } = make(r, { account: '999', repo: 'octo/plans' });
		await s.load();
		r.gh.device.script('success');
		await s.beginDevice();
		expect(signedIn).not.toHaveBeenCalled();
		expect(s.problem).toEqual({ kind: 'other-account', login: 'octocat' });
		expect(s.screen).toBe('choose');
	});
});

describe('Sign out', () => {
	it('deletes the account from this device and from the list', async () => {
		const r = githubRig();
		seed(r);
		const account = await r.signIn();
		const { s } = make(r);
		await s.load();
		await s.signOut(account);
		expect(s.accounts).toEqual([]);
		expect(s.screen).toBe('choose');
		expect(s.signedOut).toBe('token');
		expect(await r.client.store.accounts()).toEqual([]);
	});
});
