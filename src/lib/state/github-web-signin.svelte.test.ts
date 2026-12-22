// SPDX-License-Identifier: GPL-2.0-or-later
// "Sign in with GitHub" by GitHub's own page (github-signin.svelte.ts, github-flow.svelte.ts; phase-4.md 45):
// leaves with what is needed to go on, comes back to the step it was for, and falls back to a code.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitHubLocation } from '../storage/types';
import { githubRig } from '../storage/testing/github-rig';
import { GitHubFlow, type FlowDeps } from './github-flow.svelte';
import type { GitHubAsk } from './github-ask';
import { takeSignInReturn } from './sign-in-return';

const APP = 'https://app.test/app/';
type Rig = ReturnType<typeof githubRig>;

beforeEach(() => {
	const m = new Map<string, string>();
	vi.stubGlobal('sessionStorage', {
		getItem: (k: string) => m.get(k) ?? null,
		setItem: (k: string, v: string) => void m.set(k, v),
		removeItem: (k: string) => void m.delete(k),
	});
});
afterEach(() => vi.unstubAllGlobals());

function make(r: Rig, ask: GitHubAsk, stays = false) {
	const leave = vi.fn(async (_url: string) => !stays);
	const deps: FlowDeps = {
		app: {
			planLabel: 'Kitchen',
			openGitHub: vi.fn(async () => true),
			saveTo: vi.fn(async () => ({ kind: 'cancelled' }) as const),
			openNewPlan: vi.fn(async () => true),
			edits: { say: () => undefined },
		},
		client: () => Promise.resolve(r.client),
		web: { leave, page: () => ({ uri: APP, back: '?mode=text', plan: 'ws:a' }) },
	};
	return { flow: new GitHubFlow(ask, deps, () => undefined), leave };
}
const back = (url: string) => {
	const returned = takeSignInReturn({ url, replace: () => undefined });
	if (!returned) throw new Error('not a return');
	return returned;
};

describe('signing in on GitHub’s page', () => {
	it('leaves, and goes on with saving at the list of repositories', async () => {
		const r = githubRig();
		r.gh.device.web = true;
		const a = make(r, { mode: 'save' });
		await a.flow.start();
		await vi.waitFor(() => expect(a.flow.sign.web).toBe(true));
		await a.flow.sign.begin();
		expect(a.leave).toHaveBeenCalledTimes(1);
		expect(a.flow.sign.busy).toBe(true);
		expect(r.gh.requestsOf('deviceCode')).toHaveLength(0);

		// The app starts again, with GitHub's answer.
		const returned = back(r.gh.device.authorize(a.leave.mock.calls[0]![0], { login: 'octo' }));
		expect(returned.pending).toMatchObject({ mode: 'save', back: '?mode=text' });
		const b = make(r, { mode: 'save', returned });
		await b.flow.start();
		expect(b.flow.account?.login).toBe('octo');
		expect(b.flow.step).toBe('repos');
	});

	it('asks for a code when the relay cannot finish it, or this browser keeps nothing', async () => {
		const r = githubRig();
		const a = make(r, { mode: 'open' });
		await a.flow.start();
		void a.flow.sign.begin();
		await vi.waitFor(() => expect(a.flow.sign.screen).toBe('device'));
		a.flow.close();

		r.gh.device.web = true;
		vi.stubGlobal('sessionStorage', undefined);
		const b = make(r, { mode: 'open' });
		await b.flow.start();
		void b.flow.sign.begin();
		await vi.waitFor(() => expect(b.flow.sign.screen).toBe('device'));
		b.flow.close();
		expect(a.leave).not.toHaveBeenCalled();
		expect(b.leave).not.toHaveBeenCalled();
	});

	it('gives the button back to a person who stays, or comes back without an answer', async () => {
		const r = githubRig();
		r.gh.device.web = true;
		const stays = make(r, { mode: 'open' }, true);
		await stays.flow.start();
		await stays.flow.sign.begin();
		expect(stays.flow.sign.busy).toBe(false);
		const left = make(r, { mode: 'open' });
		await left.flow.start();
		await left.flow.sign.begin();
		left.flow.sign.cameBack();
		expect(left.flow.sign.busy).toBe(false);
	});

	it('says why nobody was signed in, and offers the ways again', async () => {
		const r = githubRig();
		r.gh.device.web = true;
		const a = make(r, { mode: 'open' });
		await a.flow.start();
		await a.flow.sign.begin();
		const url = a.leave.mock.calls[0]![0];
		const denied = make(r, {
			mode: 'open',
			returned: back(r.gh.device.authorize(url, { deny: true })),
		});
		await denied.flow.start();
		expect(denied.flow.sign.problem).toEqual({ kind: 'denied' });
		const lost = make(r, { mode: 'open', returned: back(r.gh.device.authorize(url)) });
		await lost.flow.start();
		expect(lost.flow.sign.problem).toEqual({ kind: 'lost' });
		expect(lost.flow.sign.screen).toBe('choose');
	});

	it('Reconnect tells its asker, and refuses another account', async () => {
		const r = githubRig();
		r.gh.device.web = true;
		const location: GitHubLocation = {
			kind: 'github',
			account: String(r.gh.userId('octo')),
			owner: 'octo',
			repo: 'plans',
			branch: 'main',
			dir: '',
		};
		for (const [login, ok] of [
			['someone-else', false],
			['octo', true],
		] as const) {
			const a = make(r, { mode: 'reconnect', location });
			await a.flow.start();
			await a.flow.sign.begin();
			const returned = back(r.gh.device.authorize(a.leave.mock.calls[0]![0], { login }));
			expect(returned.pending?.location).toEqual(location);
			const done = vi.fn();
			const b = make(r, { mode: 'reconnect', location, returned, done });
			await b.flow.start();
			if (ok) expect(done).toHaveBeenCalledExactlyOnceWith(true);
			else expect(b.flow.sign.problem).toEqual({ kind: 'other-account', login });
			if (ok) continue;
			expect(b.flow.sign.screen).toBe('choose');
			// Trying again: GitHub asks which account, or it would send the same one back.
			await b.flow.sign.begin();
			expect(b.leave.mock.calls[0]![0]).toContain('prompt=select_account');
		}
	});

	it('Reconnect lets the person choose when the device no longer knows the login', async () => {
		const r = githubRig();
		r.gh.device.web = true;
		const location: GitHubLocation = {
			kind: 'github',
			account: '999',
			owner: 'octo',
			repo: 'plans',
			branch: 'main',
			dir: '',
		};
		const a = make(r, { mode: 'reconnect', location, why: 'denied' });
		await a.flow.start();
		await a.flow.sign.begin();
		const url = a.leave.mock.calls[0]![0];
		expect(url).toContain('prompt=select_account');
		expect(url).not.toContain('login=');
		const { pending } = back(r.gh.device.authorize(url, { login: 'octo' }));
		expect(pending).toMatchObject({ why: 'denied', plan: 'ws:a' });
	});

	it('does not leave the page once the token form was opened instead', async () => {
		const r = githubRig();
		r.gh.device.web = true;
		const a = make(r, { mode: 'open' });
		await a.flow.start();
		const going = a.flow.sign.begin();
		a.flow.sign.showToken();
		await going;
		expect(a.leave).not.toHaveBeenCalled();
		expect(a.flow.sign.busy).toBe(false);
		expect(a.flow.sign.screen).toBe('token');
	});
});
