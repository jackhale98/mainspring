// SPDX-License-Identifier: GPL-2.0-or-later
// The web flow with PKCE (web-flow.ts; phase-4.md 45) on the fake GitHub: only where the relay holds the
// secret; the address says who, where back and the challenge, never the verifier; the code gives the same
// kept sign-in as the device flow, once; a wrong verifier or a spent code is refused.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { githubRig } from '../testing/github-rig';

const redirectUri = 'https://app.test/mainspring/app/';

describe('the web flow (45)', () => {
	it('is offered only when the relay says that it can finish it', async () => {
		const r = githubRig();
		expect(await r.client.auth.webFlow()).toBe(false);
		r.gh.device.web = true;
		expect(await r.client.auth.webFlow()).toBe(true);
		// An older relay does not know the question.
		r.gh.failNext({ endpoint: 'ways', status: 404 });
		expect(await r.client.auth.webFlow()).toBe(false);
		expect(await githubRig({ app: false }).client.auth.webFlow()).toBe(false);
	});

	it('goes to GitHub with a challenge, and a new state and verifier each time', async () => {
		const r = githubRig();
		const a = await r.client.auth.startWebFlow({ redirectUri, login: 'octo', choose: true });
		const u = new URL(a.url);
		expect(u.origin + u.pathname).toBe('https://github.com/login/oauth/authorize');
		expect(Object.fromEntries(u.searchParams)).toEqual({
			client_id: r.gh.clientId,
			redirect_uri: redirectUri,
			state: a.state,
			code_challenge: createHash('sha256').update(a.verifier).digest('base64url'),
			code_challenge_method: 'S256',
			login: 'octo',
			prompt: 'select_account',
		});
		expect(a.url).not.toContain(a.verifier);
		expect(a.verifier.length).toBeGreaterThanOrEqual(43);
		const b = await r.client.auth.startWebFlow({ redirectUri });
		expect(b.state).not.toBe(a.state);
		expect(b.verifier).not.toBe(a.verifier);
	});

	it('exchanges the code for a kept sign-in that can be renewed, and only once', async () => {
		const r = githubRig();
		r.gh.device.web = true;
		const s = await r.client.auth.startWebFlow({ redirectUri });
		const back = new URL(r.gh.device.authorize(s.url, { login: 'octo' }));
		expect(back.searchParams.get('state')).toBe(s.state);
		const finish = {
			code: back.searchParams.get('code')!,
			verifier: s.verifier,
			redirectUri,
			keep: 'session' as const,
		};
		const out = await r.client.auth.finishWebFlow(finish);
		expect(out).toMatchObject({
			status: 'signed-in',
			account: { login: 'octo', kind: 'app', keep: 'session' },
		});
		if (out.status !== 'signed-in') return;
		const c = await r.client.store.get(out.account.account);
		expect(c?.refreshToken).toMatch(/^ghr_/);
		r.gh.clock.advance(28_800_000);
		expect(await r.client.auth.token(out.account.account)).not.toBe(c?.token);
		expect(await r.client.auth.finishWebFlow(finish)).toEqual({ status: 'expired' });
	});

	it('refuses a code without its verifier, and says when the relay has no secret', async () => {
		const r = githubRig();
		r.gh.device.web = true;
		const s = await r.client.auth.startWebFlow({ redirectUri });
		const codeOf = () => new URL(r.gh.device.authorize(s.url)).searchParams.get('code')!;
		const o = { redirectUri, keep: 'device' as const };
		expect(await r.client.auth.finishWebFlow({ ...o, code: codeOf(), verifier: 'other' })).toEqual({
			status: 'expired',
		});
		r.gh.device.web = false;
		expect(
			await r.client.auth.finishWebFlow({ ...o, code: codeOf(), verifier: s.verifier }),
		).toMatchObject({ status: 'failed', error: { kind: 'server' } });
		expect(await r.client.auth.accounts()).toEqual([]);
	});
});
