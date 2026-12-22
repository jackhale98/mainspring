// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The sign-in relay (ADR-0019 #2; docs/phases/phase-4-t10-github-app.md): a Cloudflare Worker that
 * passes GitHub's two sign-in calls on, because github.com does not let a web page read their answers
 * (no CORS). The routes are the app's own (src/lib/storage/github/endpoints.ts `SIGN_IN_RELAY`).
 *
 * It may hold one secret, the GitHub App's client secret (`CLIENT_SECRET`, saved in Cloudflare by the
 * app's owner), which GitHub asks for when a sign-in comes back from its web page. The relay adds it to
 * that exchange and to a refresh, sends it to github.com only, and tells the app no more than that it is
 * there (`ways`). Without it the app signs in with a code, which needs none.
 *
 * It stores nothing and logs nothing. It answers only the origins in
 * `ALLOWED_ORIGINS`, takes only our own app's client id, and sends GitHub only the fields it knows.
 * A plan never comes here: the app reads and writes repositories at api.github.com itself.
 */

export interface Env {
	/** The app's origins, separated by commas. */
	readonly ALLOWED_ORIGINS?: string;
	/** The GitHub App's client id (public). */
	readonly CLIENT_ID?: string;
	/** The GitHub App's client secret: a Cloudflare secret, never in wrangler.jsonc. */
	readonly CLIENT_SECRET?: string;
}

/** Says which ways to sign in work: nothing is sent to GitHub. */
const WAYS = '/github/login/ways';

const ROUTES: Readonly<
	Record<string, { readonly to: string; readonly fields: readonly string[] }>
> = {
	'/github/login/device/code': {
		to: 'https://github.com/login/device/code',
		fields: ['client_id'],
	},
	'/github/login/oauth/access_token': {
		to: 'https://github.com/login/oauth/access_token',
		fields: [
			'client_id',
			'device_code',
			'grant_type',
			'refresh_token',
			'code',
			'code_verifier',
			'redirect_uri',
		],
	},
};

/** Longer than any of the two calls: a device code or a refresh token, and a client id. */
const MAX_BODY = 4096;

export async function relay(request: Request, env: Env): Promise<Response> {
	const origin = request.headers.get('origin') ?? '';
	const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim());
	if (origin === '' || !allowed.includes(origin)) return new Response(null, { status: 403 });
	const headers = {
		'access-control-allow-origin': origin,
		'cache-control': 'no-store',
		vary: 'origin',
	};
	const only = (status: number): Response => new Response(null, { status, headers });

	const path = new URL(request.url).pathname;
	const route = Object.hasOwn(ROUTES, path) ? ROUTES[path] : undefined;
	if (!route && path !== WAYS) return only(404);
	if (request.method === 'OPTIONS') {
		return new Response(null, {
			status: 204,
			headers: {
				...headers,
				'access-control-allow-methods': 'POST',
				'access-control-allow-headers': 'accept, content-type',
				'access-control-max-age': '86400',
			},
		});
	}
	if (request.method !== 'POST') return only(405);

	const text = await request.text();
	if (text.length > MAX_BODY) return only(413);
	let sent: unknown;
	try {
		sent = JSON.parse(text);
	} catch {
		return only(400);
	}
	if (typeof sent !== 'object' || sent === null) return only(400);
	const given = sent as Readonly<Record<string, unknown>>;
	if (!env.CLIENT_ID || given['client_id'] !== env.CLIENT_ID) return only(400);
	if (!route) return Response.json({ web: Boolean(env.CLIENT_SECRET) }, { headers });
	const body: Record<string, string> = {};
	for (const f of route.fields) {
		const v = given[f];
		if (typeof v === 'string') body[f] = v;
	}

	// A code from the web page, or a refresh. A device code is exchanged without it.
	if (env.CLIENT_SECRET && ('code' in body || 'refresh_token' in body)) {
		body['client_secret'] = env.CLIENT_SECRET;
	}

	try {
		const answer = await fetch(route.to, {
			method: 'POST',
			headers: {
				accept: 'application/json',
				'content-type': 'application/json',
				'user-agent': 'mainspring-sign-in',
			},
			body: JSON.stringify(body),
			redirect: 'manual',
		});
		return new Response(await answer.text(), {
			status: answer.status,
			headers: { ...headers, 'content-type': 'application/json' },
		});
	} catch {
		return only(502);
	}
}

export default { fetch: relay };
