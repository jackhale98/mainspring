// SPDX-License-Identifier: GPL-2.0-or-later
// The sign-in relay: the app's own two calls (relay.ts through net.ts's shape) reach GitHub with
// the known fields only, and everything else is refused before GitHub is asked.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SIGN_IN_RELAY } from '../src/lib/storage/github/endpoints';
import worker, { type Env } from './worker';

const APP = 'https://jackhale98.github.io';
const ENV: Env = { ALLOWED_ORIGINS: `${APP}, http://localhost:4399`, CLIENT_ID: 'Iv1.test' };
const { deviceCode, accessToken, ways } = SIGN_IN_RELAY;

function github(answer: () => Response = () => Response.json({ device_code: 'd' })) {
	const spy = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(answer()));
	vi.stubGlobal('fetch', spy);
	return spy;
}
afterEach(() => vi.unstubAllGlobals());

const call = (
	path: string,
	body: unknown,
	o: { origin?: string; method?: string; env?: Env } = {},
) =>
	worker.fetch(
		new Request(`https://relay.test${path}`, {
			method: o.method ?? 'POST',
			headers: { origin: o.origin ?? APP, 'content-type': 'application/json' },
			...(o.method === undefined || o.method === 'POST'
				? { body: typeof body === 'string' ? body : JSON.stringify(body) }
				: {}),
		}),
		o.env ?? ENV,
	);

describe('sign-in relay', () => {
	it('passes both calls on with the fields GitHub needs and nothing else', async () => {
		const gh = github();
		const r = await call(deviceCode.path, { client_id: 'Iv1.test', scope: 'repo', extra: 1 });
		expect(r.status).toBe(200);
		expect(await r.json()).toEqual({ device_code: 'd' });
		expect(r.headers.get('access-control-allow-origin')).toBe(APP);
		expect(r.headers.get('cache-control')).toBe('no-store');
		await call(accessToken.path, {
			client_id: 'Iv1.test',
			grant_type: 'refresh_token',
			refresh_token: 'ghr_1',
			client_secret: 'no',
		});
		expect(gh.mock.calls.map(([url, init]) => [url, JSON.parse(init.body as string)])).toEqual([
			['https://github.com/login/device/code', { client_id: 'Iv1.test' }],
			[
				'https://github.com/login/oauth/access_token',
				{ client_id: 'Iv1.test', grant_type: 'refresh_token', refresh_token: 'ghr_1' },
			],
		]);
	});

	it('adds the client secret to a web code and a refresh, and never to a device code or an answer', async () => {
		const gh = github();
		const env = { ...ENV, CLIENT_SECRET: 'kept-here' };
		const id = { client_id: 'Iv1.test' };
		const web = { ...id, code: 'c', code_verifier: 'v', redirect_uri: `${APP}/mainspring/app/` };
		const refresh = { ...id, grant_type: 'refresh_token', refresh_token: 'r' };
		const device = { ...id, grant_type: 'device', device_code: 'd' };
		const answers: string[] = [];
		for (const b of [{ ...web, client_secret: 'no' }, refresh, device])
			answers.push(await (await call(accessToken.path, b, { env })).text());
		answers.push(await (await call(deviceCode.path, id, { env })).text());
		expect(gh.mock.calls.map(([, init]) => JSON.parse(init.body as string))).toEqual([
			{ ...web, client_secret: 'kept-here' },
			{ ...refresh, client_secret: 'kept-here' },
			device,
			id,
		]);
		expect(answers.join('')).not.toContain('kept-here');
	});

	it('says whether a web sign-in can be finished, without asking GitHub', async () => {
		const gh = github();
		const ask = async (env: Env) =>
			(await call(ways.path, { client_id: 'Iv1.test' }, { env })).json();
		expect(await ask(ENV)).toEqual({ web: false });
		expect(await ask({ ...ENV, CLIENT_SECRET: 'kept-here' })).toEqual({ web: true });
		expect((await call(ways.path, { client_id: 'other' })).status).toBe(400);
		expect((await call(ways.path, {}, { origin: 'https://evil.test' })).status).toBe(403);
		expect(gh).not.toHaveBeenCalled();
	});

	it('answers the browser’s preflight', async () => {
		const r = await call(deviceCode.path, null, { method: 'OPTIONS' });
		expect(r.status).toBe(204);
		expect(r.headers.get('access-control-allow-methods')).toBe('POST');
		expect(r.headers.get('access-control-allow-headers')).toBe('accept, content-type');
	});

	it('refuses another origin, path, method, client id or body without asking GitHub', async () => {
		const gh = github();
		const ok = { client_id: 'Iv1.test' };
		const status = async (r: Promise<Response>): Promise<number> => (await r).status;
		expect(await status(call(deviceCode.path, ok, { origin: 'https://evil.test' }))).toBe(403);
		expect(await status(call(deviceCode.path, ok, { origin: '' }))).toBe(403);
		expect(await status(call('/github/user', ok))).toBe(404);
		expect(await status(call('/constructor', ok))).toBe(404);
		expect(await status(call(deviceCode.path, ok, { method: 'GET' }))).toBe(405);
		expect(await status(call(deviceCode.path, { client_id: 'other' }))).toBe(400);
		expect(await status(call(deviceCode.path, '{'))).toBe(400);
		expect(await status(call(deviceCode.path, 'null'))).toBe(400);
		expect(await status(call(deviceCode.path, { ...ok, x: 'x'.repeat(5000) }))).toBe(413);
		expect(
			await status(call(deviceCode.path, { client_id: '' }, { env: { ...ENV, CLIENT_ID: '' } })),
		).toBe(400);
		expect(await status(call(deviceCode.path, ok, { env: {} }))).toBe(403);
		expect(gh).not.toHaveBeenCalled();
	});

	it('passes GitHub’s status on, and says 502 when GitHub does not answer', async () => {
		github(() => new Response('{"error":"Not Found"}', { status: 404 }));
		expect((await call(deviceCode.path, { client_id: 'Iv1.test' })).status).toBe(404);
		github(() => {
			throw new TypeError('network');
		});
		const r = await call(deviceCode.path, { client_id: 'Iv1.test' });
		expect(r.status).toBe(502);
		expect(r.headers.get('access-control-allow-origin')).toBe(APP);
	});
});
