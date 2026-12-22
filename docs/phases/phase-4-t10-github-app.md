# T10 checklist: the GitHub App and the sign-in relay

About 20 minutes, once. Only you can do these steps, because they happen in your GitHub and
Cloudflare accounts. Until they are done, the app offers only "Use a token instead", and that keeps
working afterwards too.

Decisions behind this: ADR-0019 #2, phase-4.md 7.3 (option B) and section 20. GitHub's own pages:
[registering an app](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app),
[the device flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app),
[refreshing tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)
(read 2026-12-22).

## 1. Register the app

On GitHub: your picture, Settings, Developer settings, GitHub Apps, **New GitHub App**.

| Field | Value |
| --- | --- |
| GitHub App name | `Mainspring`. Names are unique on GitHub: if it is taken, use `Mainspring Planner` or similar |
| Homepage URL | `https://jackhale98.github.io/mainspring/` |
| Callback URL, Setup URL | Leave empty |
| Expire user authorization tokens | **On** (tokens last 8 hours and are renewed) |
| Request user authorization (OAuth) during installation | Off |
| Enable Device Flow | **On** |
| Webhook, Active | **Off** |
| Repository permissions, Contents | **Read and write** |
| Repository permissions, Issues | **Read and write**. Not used yet: it is for small tasks (ADR-0021), and adding it later would make everyone who installed the app approve again |
| Repository permissions, Metadata | Read-only (GitHub sets it) |
| Every other permission | No access |
| Where can this GitHub App be installed? | **Only on this account** for now; **Any account** at the release |

- [ ] Create the app.
- [ ] Copy the **Client ID** (not the App ID). It is public.
- [ ] Do **not** create a client secret or a private key (see "No secret" below).
- [ ] On the app's page choose **Install App**, then "Only select repositories", and pick one test
      repository.

## 2. Put up the relay

GitHub's two sign-in addresses do not answer a web page directly, so a small worker passes those two
calls on. It never sees a plan: the app reads and writes repositories at `api.github.com` itself.

A worker of its own is simplest. In the Cloudflare dashboard: Workers & Pages, Create, Worker. Name it
`mainspring-sign-in`, and replace its code with this:

```js
// SPDX-License-Identifier: GPL-2.0-or-later
// Relays GitHub's device-flow sign-in for Mainspring. Two routes, no storage, no logging.
const ROUTES = {
	'/github/login/device/code': {
		to: 'https://github.com/login/device/code',
		fields: ['client_id'],
	},
	'/github/login/oauth/access_token': {
		to: 'https://github.com/login/oauth/access_token',
		fields: ['client_id', 'device_code', 'grant_type', 'refresh_token'],
	},
};

export default {
	async fetch(request, env) {
		const origin = request.headers.get('origin') ?? '';
		const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
		if (!allowed.includes(origin)) return new Response(null, { status: 403 });
		const headers = {
			'access-control-allow-origin': origin,
			'cache-control': 'no-store',
			vary: 'origin',
		};
		const route = ROUTES[new URL(request.url).pathname];
		if (!route) return new Response(null, { status: 404, headers });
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
		if (request.method !== 'POST') return new Response(null, { status: 405, headers });
		const text = await request.text();
		if (text.length > 4096) return new Response(null, { status: 413, headers });
		let sent;
		try {
			sent = JSON.parse(text);
		} catch {
			return new Response(null, { status: 400, headers });
		}
		if (sent?.client_id !== env.CLIENT_ID) return new Response(null, { status: 400, headers });
		const body = {};
		for (const f of route.fields) if (typeof sent[f] === 'string') body[f] = sent[f];
		const answer = await fetch(route.to, {
			method: 'POST',
			headers: { accept: 'application/json', 'content-type': 'application/json' },
			body: JSON.stringify(body),
			redirect: 'manual',
		});
		return new Response(await answer.text(), {
			status: answer.status,
			headers: { ...headers, 'content-type': 'application/json' },
		});
	},
};
```

In the worker's Settings, Variables and Secrets, add two plain-text variables:

| Name | Value |
| --- | --- |
| `ALLOWED_ORIGINS` | `https://jackhale98.github.io` (no path and no final slash; more origins are separated by commas) |
| `CLIENT_ID` | The app's Client ID |

- [ ] Deploy it, and copy its address, for example `https://mainspring-sign-in.<you>.workers.dev`.
- [ ] Check that it answers, with your address and Client ID filled in:

```sh
curl -s -X POST https://mainspring-sign-in.<you>.workers.dev/github/login/device/code \
  -H 'Origin: https://jackhale98.github.io' -H 'Content-Type: application/json' \
  -d '{"client_id":"<Client ID>"}'
```

It should print a `device_code` and a `user_code`. `device_flow_disabled` means the Device Flow box in
step 1 is off. An empty answer means the origin or the Client ID does not match the worker's variables.

## 3. Tell the build

In the Mainspring repository: Settings, Secrets and variables, Actions, the **Variables** tab (not
Secrets: both values are public).

- [ ] `PUBLIC_GITHUB_RELAY_ORIGIN`: the worker's address, `https://`, with no path and no final slash.
- [ ] `PUBLIC_GITHUB_APP_CLIENT_ID`: the Client ID.
- [ ] Run the "Pages preview" workflow again (Actions, Pages preview, Run workflow).

`pages.yml` hands both to the build, which also adds the relay to the page's security policy. If either
is missing or malformed, the build leaves the sign-in button out.

## 4. Try it

- [ ] On the Pages site, open a plan from GitHub and choose the GitHub sign-in. Enter the code at
      `github.com/login/device`.
- [ ] Only the test repository is listed. Open a plan from it, change something and commit.
- [ ] Come back after 8 hours, or the next day. The app should still be signed in: that is the token
      renewal working without a secret.
- [ ] Sign out, and check that the app asks again.
- [ ] Do the same on the iPhone home-screen app and Android Chrome (part of the 18.15 smoke).

## No secret

ADR-0019 #2 says the relay holds the client secret, for renewing tokens. GitHub's page on refreshing
says `client_secret` is required "unless the user access token was generated using the device flow",
and the device flow is the only one Mainspring uses. So this relay holds no secret, and there is
nothing in it to leak. This differs from the ADR, so it waits for the user's word
(`phase-4-gate.md`, decision 13). If the 8-hour check in step 4 fails, a secret and one line in the
worker put it back as the ADR has it.

## If the site moves to its own domain

The same app carries on: keep its Client ID, and nobody has to install or approve it again. The device
flow has no callback address, so GitHub does not tie the sign-in to the site's address.

- [ ] In the app's settings, change the Homepage URL.
- [ ] In the worker, add the new address to `ALLOWED_ORIGINS`, and keep the old one until everyone has moved.
- [ ] In the Mainspring repository, set the custom domain for Pages, and change `MAINSPRING_BASE` in
      `.github/workflows/pages.yml` from `/mainspring/` to `/`.
- [ ] The worker can stay at its `workers.dev` address. If it moves, change `PUBLIC_GITHUB_RELAY_ORIGIN`.

**A browser keeps its data per address.** On the new address everyone signs in again and installs the app
again, and work kept only in the browser stays behind at the old one. GitHub Pages is expected to send the
old address on to the new one (its documentation does not say so plainly), and then that work is hard to
reach: commit it, or export the plan files, **before** the domain is set.

## If something goes wrong

- **Turn sign-in off:** delete the two repository variables and run the Pages workflow again. "Use a
  token instead" stays.
- **Stop every sign-in:** suspend the app's installation, or delete the app, on GitHub.
