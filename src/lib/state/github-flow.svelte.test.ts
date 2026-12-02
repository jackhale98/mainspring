// SPDX-License-Identifier: GPL-2.0-or-later
// The GitHub sheet's flow (github-flow.svelte.ts; phase-4.md 7.3, 11.1, 29; T15), on the fake GitHub:
// the steps follow what has been done and can be gone back through; Reconnect is the sign-in alone and
// answers its asker; closing answers no; a sign-in that goes while picking sends the person back to sign
// in again; what failed offline loads again when the connection returns.
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import type { GitHubLocation } from '../storage/types';
import { githubRig, TOKEN } from '../storage/testing/github-rig';
import { GitHubFlow, type FlowDeps } from './github-flow.svelte';
import type { GitHubAsk } from './github-ask';

type Rig = ReturnType<typeof githubRig>;

function make(r: Rig, ask: GitHubAsk) {
	const said: string[] = [];
	const closed = vi.fn();
	const open = vi.fn(async () => true);
	const deps: FlowDeps = {
		app: {
			planLabel: 'Kitchen',
			openGitHub: open,
			saveTo: vi.fn(async () => ({ kind: 'cancelled' }) as const),
			openNewPlan: vi.fn(async () => true),
			edits: { say: (m: string) => void said.push(m) },
		},
		client: () => Promise.resolve(r.client),
	};
	const flow = new GitHubFlow(ask, deps, closed);
	return { flow, said, closed, open };
}

const seed = (r: Rig) =>
	r.gh.seedRepo({
		owner: 'octo',
		name: 'plans',
		files: { 'p/plan.tjp': 'project p "P" 2027-01-04 +1m\n' },
	});

describe('Open', () => {
	it('goes from sign-in to repositories to folder, and back', async () => {
		const r = githubRig();
		seed(r);
		await r.signIn();
		const { flow } = make(r, { mode: 'open' });
		await flow.start();
		expect(flow.step).toBe('sign-in');
		expect(flow.sign.screen).toBe('accounts');
		flow.use(flow.sign.accounts[0]!);
		expect(flow.step).toBe('repos');
		await vi.waitFor(() => expect(flow.pick.repos.state).toBe('ready'));
		await flow.pick.chooseRepo(flow.pick.shown[0]!);
		expect(flow.step).toBe('place');
		flow.back();
		expect(flow.step).toBe('repos');
		flow.back();
		expect(flow.step).toBe('sign-in');
		expect(flow.account).toBeNull();
	});

	it('says what it did in the toasts line and answers its asker when the plan opened', async () => {
		const r = githubRig();
		seed(r);
		await r.signIn();
		const done = vi.fn();
		const { flow, said, closed, open } = make(r, { mode: 'open', done });
		await flow.start();
		flow.use(flow.sign.accounts[0]!);
		await vi.waitFor(() => expect(flow.pick.repos.state).toBe('ready'));
		await flow.pick.chooseRepo(flow.pick.shown[0]!);
		flow.pick.dirText = 'p';
		await flow.pick.open();
		expect((open.mock.calls[0] as unknown as [GitHubLocation])[0]).toMatchObject({ dir: 'p' });
		expect(done).toHaveBeenCalledWith(true);
		expect(closed).toHaveBeenCalledTimes(1);
		expect(said).toEqual(['Opened “p” of octo/plans on main.']);
		// Closed twice: answered once.
		flow.close();
		expect(done).toHaveBeenCalledTimes(1);
	});

	it('closing answers no', async () => {
		const r = githubRig();
		const done = vi.fn();
		const { flow, closed } = make(r, { mode: 'open', done });
		await flow.start();
		flow.close();
		expect(done).toHaveBeenCalledWith(false);
		expect(closed).toHaveBeenCalledTimes(1);
	});

	it('goes back to signing in when the sign-in goes while picking', async () => {
		const r = githubRig();
		seed(r);
		await r.signIn();
		const { flow } = make(r, { mode: 'open' });
		await flow.start();
		flow.use(flow.sign.accounts[0]!);
		await vi.waitFor(() => expect(flow.pick.repos.state).toBe('ready'));
		flow.signedOut();
		expect(flow.step).toBe('sign-in');
		expect(flow.sign.problem).toMatchObject({ kind: 'failed', error: { kind: 'auth' } });
	});

	it('loads again when the connection returns', async () => {
		const r = githubRig();
		seed(r);
		await r.signIn();
		const { flow } = make(r, { mode: 'open' });
		await flow.start();
		r.gh.setOffline(true);
		flow.use(flow.sign.accounts[0]!);
		await vi.waitFor(() => expect(flow.pick.repos.state).toBe('error'));
		r.gh.setOffline(false);
		flow.retryOffline();
		await vi.waitFor(() => expect(flow.pick.repos.state).toBe('ready'));
	});
});

describe('Reconnect', () => {
	it('is the sign-in alone: the plan’s account signs in, and the asker is answered yes', async () => {
		const r = githubRig();
		seed(r);
		const account = await r.signIn();
		r.gh.expireToken(TOKEN);
		const done = vi.fn();
		const loc = r.loc(account, { dir: 'p' });
		const { flow, closed } = make(r, { mode: 'reconnect', location: loc, why: 'signed-out', done });
		await flow.start();
		expect(flow.reconnectRepo).toBe('octo/plans');
		expect(flow.why).toBe('signed-out');
		// The account that has to sign in is named, from what the device still knows of it (N3).
		expect(flow.reconnectLogin).toBe('octo');
		expect(flow.sign.accounts).toEqual([]);
		r.gh.addToken('SECRET-flow-renewed', { login: 'octo' });
		await flow.sign.withToken('SECRET-flow-renewed');
		expect(done).toHaveBeenCalledWith(true);
		expect(closed).toHaveBeenCalledTimes(1);
		expect(flow.pick.repos.state).toBe('idle');
	});

	it('does not reconnect with another account, and closing answers no', async () => {
		const r = githubRig();
		seed(r);
		const account = await r.signIn();
		const done = vi.fn();
		const { flow } = make(r, { mode: 'reconnect', location: r.loc(account), why: 'denied', done });
		await flow.start();
		r.gh.addToken('SECRET-flow-other', { login: 'other' });
		await flow.sign.withToken('SECRET-flow-other');
		expect(done).not.toHaveBeenCalled();
		expect(flow.sign.problem).toEqual({ kind: 'other-account', login: 'other' });
		flow.close();
		expect(done).toHaveBeenCalledWith(false);
	});
});
