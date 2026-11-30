// SPDX-License-Identifier: GPL-2.0-or-later
// The device flow through the relay (device-flow.ts; phase-4.md 7.3 B, 18.2) on the fake GitHub and
// its clock: pending, slow_down (GitHub's interval, else 5 s more), expired (by GitHub or by time),
// denied, success with the tokens kept and their expiry, a network failure while polling, and no
// relay configured.
import { describe, expect, it } from 'vitest';
import { githubRig } from '../testing/github-rig';
import { DEVICE_VERIFICATION_URL } from './endpoints';

describe('the device flow (7.3 B)', () => {
	it('shows a code and GitHub’s address, polls while pending, then keeps the tokens', async () => {
		const r = githubRig();
		const t0 = r.gh.clock.now();
		const flow = await r.client.auth.startDeviceFlow();
		expect(flow.userCode).toBe(r.gh.device.flows[0]!.userCode);
		expect(flow.verificationUri).toBe(DEVICE_VERIFICATION_URL);
		expect(flow.expiresAt).toBe(t0 + 900_000);
		r.gh.device.script('pending', 'pending', 'success');
		const states: string[] = [];
		const out = await flow.wait({ keep: 'device', onState: (s) => states.push(s) });
		expect(states).toEqual(['pending', 'pending']);
		expect(r.slept).toEqual([5000, 5000, 5000]);
		expect(out).toMatchObject({
			status: 'signed-in',
			account: { login: 'octocat', kind: 'app', keep: 'device' },
		});
		if (out.status !== 'signed-in') return;
		const c = await r.client.store.get(out.account.account);
		expect(c?.token).toMatch(/^ghu_/);
		expect(c?.refreshToken).toMatch(/^ghr_/);
		expect(c?.expiresAt).toBe(r.gh.clock.now() + 28_800_000);
		expect(c?.refreshExpiresAt).toBe(r.gh.clock.now() + 15_811_200_000);
		// The relay calls carried the client id and never a token of ours.
		for (const rec of [...r.gh.requestsOf('deviceCode'), ...r.gh.requestsOf('accessToken')]) {
			expect(rec.headers['authorization']).toBeUndefined();
			expect((rec.body as { client_id: string }).client_id).toBe(r.gh.clientId);
		}
	});

	it('slows down by GitHub’s interval, or by 5 s when it gives none', async () => {
		const r = githubRig();
		const flow = await r.client.auth.startDeviceFlow();
		r.gh.device.script('slow_down', 'pending', 'success');
		const states: string[] = [];
		await flow.wait({ keep: 'device', onState: (s) => states.push(s) });
		expect(states).toEqual(['slow-down', 'pending']);
		// The fake says interval 10 with slow_down.
		expect(r.slept).toEqual([5000, 10_000, 10_000]);

		const r2 = githubRig({ fake: { enforceInterval: true } });
		const f2 = await r2.client.auth.startDeviceFlow();
		r2.gh.device.approve();
		expect((await f2.wait({ keep: 'device' })).status).toBe('signed-in');
	});

	it('never polls sooner after slow_down, whatever interval GitHub names (review item 7)', async () => {
		const r = githubRig();
		const flow = await r.client.auth.startDeviceFlow();
		r.gh.failNext({
			endpoint: 'accessToken',
			status: 200,
			body: { error: 'slow_down', interval: 3 },
		});
		r.gh.device.approve();
		expect((await flow.wait({ keep: 'device' })).status).toBe('signed-in');
		expect(r.slept).toEqual([5000, 10_000]);
	});

	it('is expired when GitHub says so, or when the code’s time runs out', async () => {
		const r = githubRig();
		const flow = await r.client.auth.startDeviceFlow();
		r.gh.device.script('pending', 'expired');
		expect(await flow.wait({ keep: 'device' })).toEqual({ status: 'expired' });

		const f2 = await r.client.auth.startDeviceFlow();
		const polls = r.gh.requestsOf('accessToken').length;
		r.gh.clock.advance(900_000);
		expect(await f2.wait({ keep: 'device' })).toEqual({ status: 'expired' });
		expect(r.gh.requestsOf('accessToken')).toHaveLength(polls);
		expect(await r.client.auth.accounts()).toEqual([]);
	});

	it('is denied when the user says no', async () => {
		const r = githubRig();
		const flow = await r.client.auth.startDeviceFlow();
		r.gh.device.deny();
		expect(await flow.wait({ keep: 'device' })).toEqual({ status: 'denied' });
		expect(await r.client.auth.accounts()).toEqual([]);
	});

	it('goes on polling through a network failure', async () => {
		const r = githubRig();
		const flow = await r.client.auth.startDeviceFlow();
		r.gh.failNext({ endpoint: 'accessToken', status: 502, times: 4 });
		r.gh.device.approve();
		const states: string[] = [];
		const out = await flow.wait({ keep: 'session', onState: (s) => states.push(s) });
		expect(out).toMatchObject({ status: 'signed-in', account: { keep: 'session' } });
		// Each failed poll waits for the next interval; none is sent twice at once.
		expect(states).toEqual(['pending', 'pending', 'pending', 'pending']);
		expect(r.gh.requestsOf('accessToken')).toHaveLength(5);
		expect(r.slept).toEqual([5000, 5000, 5000, 5000, 5000]);
	});

	it('fails on an answer it does not know how to wait for', async () => {
		const r = githubRig();
		r.gh.failNext({ endpoint: 'deviceCode', status: 200, body: { error: 'device_flow_disabled' } });
		await expect(r.client.auth.startDeviceFlow()).rejects.toMatchObject({
			error: { kind: 'server', detail: 'github: relay answered without a device code' },
		});
		const flow = await r.client.auth.startDeviceFlow();
		r.gh.failNext({
			endpoint: 'accessToken',
			status: 200,
			body: { error: 'device_flow_disabled' },
		});
		expect(await flow.wait({ keep: 'device' })).toEqual({
			status: 'failed',
			error: {
				kind: 'server',
				retryAfterMs: null,
				detail: 'github: device flow device_flow_disabled',
			},
		});
		r.gh.failNext({ endpoint: 'accessToken', status: 200, body: { surprise: true } });
		expect(await flow.wait({ keep: 'device' })).toMatchObject({
			status: 'failed',
			error: { kind: 'server' },
		});
	});

	it('stops when its signal aborts', async () => {
		const r = githubRig();
		const flow = await r.client.auth.startDeviceFlow();
		const c = new AbortController();
		c.abort(new Error('closed the sheet'));
		await expect(flow.wait({ keep: 'device', signal: c.signal })).rejects.toThrow(
			'closed the sheet',
		);
	});

	it('cannot start without a configured relay', async () => {
		const r = githubRig({ app: false });
		expect(r.client.auth.deviceFlow).toBe(false);
		await expect(r.client.auth.startDeviceFlow()).rejects.toMatchObject({
			error: { kind: 'unsupported' },
		});
		expect(r.gh.requests).toHaveLength(0);
	});
});
