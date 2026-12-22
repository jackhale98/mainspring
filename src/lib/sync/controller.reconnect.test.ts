// SPDX-License-Identifier: GPL-2.0-or-later
// Reconnect after a revoked or expired token (phase-4.md 29; T14 part two left it as "Still not
// connected", T15 wires it): a GitHub plan whose sign-in is gone, or whose account cannot reach the
// repository, asks for the sign-in sheet (`signIn`), waits for it, and goes on with the sync once the
// account has signed in again; a sheet closed with nothing done answers as before. A folder never asks.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GitHubAsk } from '../state/github-ask';
import { TOKEN } from '../storage/testing/github-rig';
import { PLAN } from './merge-testing';
import { remoteTexts, syncRig, type Device } from './sync-testing';

const opened: Device[] = [];
afterEach(() => {
	for (const d of opened.splice(0)) d.dispose();
});

async function rig(signIn?: (ask: GitHubAsk) => void) {
	const r = await syncRig(PLAN, 'github');
	const d = await r.device(signIn ? { signIn } : {});
	opened.push(d);
	return { r, d, fake: r.gh!.gh };
}

describe('Reconnect on GitHub (T15)', () => {
	it('without a sign-in sheet answers as the provider does', async () => {
		const { d, fake } = await rig();
		fake.expireToken(TOKEN);
		expect(await d.c.reconnect()).toEqual({ kind: 'needs-access', access: 'signed-out' });
	});

	it('asks for the sheet when the token was revoked, and syncs once the account signed in again', async () => {
		const asked: GitHubAsk[] = [];
		const { r, d, fake } = await rig((ask) => {
			asked.push(ask);
			// The person signs in again with a new token for the same account, then the sheet closes.
			fake.addToken('SECRET-renewed', { login: 'octo' });
			void r
				.gh!.client.auth.signInWithToken('SECRET-renewed', { keep: 'device' })
				.then(() => ask.done?.(true));
		});
		d.type('plan.tjp', 'effort 3d', 'effort 5d');
		fake.expireToken(TOKEN);
		const o = await d.c.reconnect();
		expect(asked).toHaveLength(1);
		expect(asked[0]).toMatchObject({
			mode: 'reconnect',
			why: 'signed-out',
			location: { kind: 'github', owner: 'octo', repo: 'plans' },
		});
		// The sync that follows is an ordinary one: nothing was lost, and nothing is forced.
		expect(o.kind).not.toBe('needs-access');
		expect(d.c.status.kind).not.toBe('needs-access');
		expect(remoteTexts(r)['plan.tjp']).toBe(PLAN['plan.tjp']);
		expect(d.texts()['plan.tjp']).toContain('effort 5d');
	});

	it('does not ask again right after a sign-in', async () => {
		const signIn = vi.fn();
		const { d, fake } = await rig(signIn);
		fake.tokens.get(TOKEN)!.repos = new Set<string>();
		expect(await d.c.reconnect(false)).toEqual({ kind: 'needs-access', access: 'denied' });
		expect(signIn).not.toHaveBeenCalled();
	});

	it('answers needs-access when the sheet is closed without signing in', async () => {
		const done = vi.fn();
		const { d, fake } = await rig((ask) => {
			done();
			ask.done?.(false);
		});
		fake.expireToken(TOKEN);
		expect(await d.c.reconnect()).toEqual({ kind: 'needs-access', access: 'signed-out' });
		expect(done).toHaveBeenCalledTimes(1);
	});

	it('says denied when the account can no longer reach the repository', async () => {
		const asked: GitHubAsk[] = [];
		const { d, fake } = await rig((ask) => {
			asked.push(ask);
			ask.done?.(false);
		});
		fake.tokens.get(TOKEN)!.repos = new Set<string>();
		expect(await d.c.reconnect()).toEqual({ kind: 'needs-access', access: 'denied' });
		expect(asked[0]?.why).toBe('denied');
	});

	it('does not ask for a plan that is not on GitHub', async () => {
		const signIn = vi.fn();
		const r = await syncRig(PLAN, 'folder');
		const d = await r.device({ signIn });
		opened.push(d);
		await d.c.reconnect();
		expect(signIn).not.toHaveBeenCalled();
	});
});
